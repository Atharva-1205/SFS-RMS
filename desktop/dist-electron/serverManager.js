"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.LocalServerManager = void 0;
const electron_1 = require("electron");
const node_child_process_1 = require("node:child_process");
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
class LocalServerManager {
    child = null;
    lastError = null;
    logs = [];
    port = 4000;
    getServerRoot() {
        return electron_1.app.isPackaged
            ? node_path_1.default.join(process.resourcesPath, 'server')
            : node_path_1.default.resolve(__dirname, '../../server');
    }
    getRuntimeDataDir() {
        return electron_1.app.isPackaged
            ? electron_1.app.getPath('userData')
            : node_path_1.default.resolve(__dirname, '../../server');
    }
    getPidFilePath() {
        return node_path_1.default.join(this.getRuntimeDataDir(), 'logs', 'server.pid');
    }
    getLogFilePath() {
        return node_path_1.default.join(this.getRuntimeDataDir(), 'logs', 'server.log');
    }
    findEnvFilePath(serverRoot) {
        const candidates = electron_1.app.isPackaged
            ? [
                node_path_1.default.join(node_path_1.default.dirname(process.execPath), '.env'),
                node_path_1.default.join(electron_1.app.getPath('userData'), '.env'),
                node_path_1.default.join(serverRoot, '.env'),
            ]
            : [
                node_path_1.default.resolve(serverRoot, '.env'),
                node_path_1.default.resolve(serverRoot, '../.env'),
            ];
        return candidates.find((p) => node_fs_1.default.existsSync(p));
    }
    pushLog(line) {
        const cleaned = line.trim();
        if (!cleaned)
            return;
        this.logs.push(cleaned);
        if (this.logs.length > 80) {
            this.logs = this.logs.slice(-80);
        }
    }
    async isHealthReachable(url = `http://127.0.0.1:${this.port}/api/v1/settings/health`) {
        try {
            const controller = new AbortController();
            const t = setTimeout(() => controller.abort(), 1500);
            const res = await fetch(url, { signal: controller.signal });
            clearTimeout(t);
            return res.ok || res.status === 503;
        }
        catch {
            return false;
        }
    }
    async ensureStarted() {
        if (await this.isHealthReachable()) {
            return this.getStatus(true);
        }
        const serverRoot = this.getServerRoot();
        const distEntry = node_path_1.default.join(serverRoot, 'dist/index.js');
        if (!node_fs_1.default.existsSync(distEntry)) {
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
        const logDir = node_path_1.default.dirname(logPath);
        node_fs_1.default.mkdirSync(logDir, { recursive: true });
        const outFd = node_fs_1.default.openSync(logPath, 'a');
        const envFilePath = this.findEnvFilePath(serverRoot);
        const childEnv = {
            ...process.env,
            NODE_ENV: 'production',
            ELECTRON_RUN_AS_NODE: '1',
            ...(envFilePath ? { SFS_ENV_PATH: envFilePath } : {}),
            ...(electron_1.app.isPackaged
                ? {
                    SFS_FRONTEND_DIST_DIR: node_path_1.default.join(process.resourcesPath, 'frontend'),
                    SFS_UPLOAD_DIR: node_path_1.default.join(this.getRuntimeDataDir(), 'uploads', 'menu'),
                    BACKUP_DIR: node_path_1.default.join(this.getRuntimeDataDir(), 'backups'),
                }
                : {}),
        };
        this.child = (0, node_child_process_1.spawn)(process.execPath, [distEntry], {
            cwd: serverRoot,
            env: childEnv,
            detached: true,
            windowsHide: true,
            stdio: ['ignore', outFd, outFd],
        });
        if (this.child.pid) {
            try {
                node_fs_1.default.writeFileSync(this.getPidFilePath(), String(this.child.pid), 'utf8');
            }
            catch {
                // Ignore PID write errors
            }
            this.pushLog(`Started persistent background RMS server (PID ${this.child.pid})`);
        }
        this.child.unref();
        try {
            node_fs_1.default.closeSync(outFd);
        }
        catch {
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
    async stop() {
        let targetPid = this.child?.pid ?? null;
        if (!targetPid) {
            try {
                const raw = node_fs_1.default.readFileSync(this.getPidFilePath(), 'utf8').trim();
                const parsed = Number(raw);
                if (Number.isInteger(parsed) && parsed > 0)
                    targetPid = parsed;
            }
            catch {
                // No managed PID file
            }
        }
        this.child = null;
        if (!targetPid)
            return;
        try {
            process.kill(targetPid, 'SIGTERM');
        }
        catch {
            // Process may already have exited
        }
        for (let i = 0; i < 10; i++) {
            await new Promise((r) => setTimeout(r, 200));
            if (!(await this.isHealthReachable())) {
                break;
            }
        }
        try {
            node_fs_1.default.unlinkSync(this.getPidFilePath());
        }
        catch {
            // Ignore cleanup errors
        }
    }
    getStatus(reachableOverride) {
        return {
            managedByElectron: Boolean(this.child),
            running: reachableOverride ?? Boolean(this.child),
            port: this.port,
            lastError: this.lastError,
            logs: [...this.logs],
        };
    }
}
exports.LocalServerManager = LocalServerManager;
