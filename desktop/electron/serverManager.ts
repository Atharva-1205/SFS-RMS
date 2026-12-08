import { app } from 'electron';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export interface LocalServerStatus {
  managedByElectron: boolean;
  running: boolean;
  port: number;
  lastError: string | null;
  logs: string[];
}

export class LocalServerManager {
  private child: ChildProcess | null = null;
  private lastError: string | null = null;
  private logs: string[] = [];
  private readonly port = 4000;

  private getServerRoot(): string {
    return app.isPackaged
      ? path.join(process.resourcesPath, 'server')
      : path.resolve(__dirname, '../../server');
  }

  private getRuntimeDataDir(): string {
    return app.isPackaged
      ? app.getPath('userData')
      : path.resolve(__dirname, '../../server');
  }

  private getPidFilePath(): string {
    return path.join(this.getRuntimeDataDir(), 'logs', 'server.pid');
  }

  private getLogFilePath(): string {
    return path.join(this.getRuntimeDataDir(), 'logs', 'server.log');
  }

  private findEnvFilePath(serverRoot: string): string | undefined {
    const candidates = app.isPackaged
      ? [
          path.join(path.dirname(process.execPath), '.env'),
          path.join(app.getPath('userData'), '.env'),
          path.join(serverRoot, '.env'),
        ]
      : [
          path.resolve(serverRoot, '.env'),
          path.resolve(serverRoot, '../.env'),
        ];
    return candidates.find((p) => fs.existsSync(p));
  }

  private pushLog(line: string) {
    const cleaned = line.trim();
    if (!cleaned) return;
    this.logs.push(cleaned);
    if (this.logs.length > 80) {
      this.logs = this.logs.slice(-80);
    }
  }

  async isHealthReachable(url = `http://127.0.0.1:${this.port}/api/v1/settings/health`): Promise<boolean> {
    try {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 1500);
      const res = await fetch(url, { signal: controller.signal });
      clearTimeout(t);
      return res.ok || res.status === 503;
    } catch {
      return false;
    }
  }

  async ensureStarted(): Promise<LocalServerStatus> {
    if (await this.isHealthReachable()) {
      return this.getStatus(true);
    }

    const serverRoot = this.getServerRoot();
    const distEntry = path.join(serverRoot, 'dist/index.js');

    if (!fs.existsSync(distEntry)) {
      this.lastError =
        'Local server build (server/dist/index.js) not found. Run npm run build first.';
      return this.getStatus(false);
    }

    if (this.child && !this.child.killed) {
      const ok = await this.isHealthReachable();
      return this.getStatus(ok);
    }

    this.lastError = null;
    const logPath = this.getLogFilePath();
    const logDir = path.dirname(logPath);
    fs.mkdirSync(logDir, { recursive: true });
    const outFd = fs.openSync(logPath, 'a');

    const envFilePath = this.findEnvFilePath(serverRoot);
    const childEnv: NodeJS.ProcessEnv = {
      ...process.env,
      NODE_ENV: 'production',
      ELECTRON_RUN_AS_NODE: '1',
      ...(envFilePath ? { SFS_ENV_PATH: envFilePath } : {}),
      ...(app.isPackaged
        ? {
            SFS_FRONTEND_DIST_DIR: path.join(process.resourcesPath, 'frontend'),
            SFS_UPLOAD_DIR: path.join(this.getRuntimeDataDir(), 'uploads', 'menu'),
            BACKUP_DIR: path.join(this.getRuntimeDataDir(), 'backups'),
          }
        : {}),
    };

    this.child = spawn(process.execPath, [distEntry], {
      cwd: serverRoot,
      env: childEnv,
      detached: true,
      windowsHide: true,
      stdio: ['ignore', outFd, outFd],
    });

    if (this.child.pid) {
      try {
        fs.writeFileSync(this.getPidFilePath(), String(this.child.pid), 'utf8');
      } catch {
        // Ignore PID write errors
      }
      this.pushLog(`Started persistent background RMS server (PID ${this.child.pid})`);
    }

    this.child.unref();
    try {
      fs.closeSync(outFd);
    } catch {
      // Ignore fd close errors
    }

    for (let i = 0; i < 10; i++) {
      await new Promise((r) => setTimeout(r, 250));
      if (await this.isHealthReachable()) {
        return this.getStatus(true);
      }
    }

    return this.getStatus(await this.isHealthReachable());
  }

  async stop(): Promise<void> {
    let targetPid = this.child?.pid ?? null;
    if (!targetPid) {
      try {
        const raw = fs.readFileSync(this.getPidFilePath(), 'utf8').trim();
        const parsed = Number(raw);
        if (Number.isInteger(parsed) && parsed > 0) targetPid = parsed;
      } catch {
        // No managed PID file
      }
    }

    this.child = null;
    if (!targetPid) return;

    try {
      process.kill(targetPid, 'SIGTERM');
    } catch {
      // Process may already have exited
    }

    for (let i = 0; i < 10; i++) {
      await new Promise((r) => setTimeout(r, 200));
      if (!(await this.isHealthReachable())) {
        break;
      }
    }

    try {
      fs.unlinkSync(this.getPidFilePath());
    } catch {
      // Ignore cleanup errors
    }
  }

  getStatus(reachableOverride?: boolean): LocalServerStatus {
    return {
      managedByElectron: Boolean(this.child),
      running: reachableOverride ?? Boolean(this.child),
      port: this.port,
      lastError: this.lastError,
      logs: [...this.logs],
    };
  }
}
