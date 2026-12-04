import { app, BrowserWindow, ipcMain } from 'electron';
import os from 'node:os';
import path from 'node:path';
import { readTerminalConfig, writeTerminalConfig, type TerminalLocalConfig } from './configStore';
import { LocalServerManager } from './serverManager';

let mainWindow: BrowserWindow | null = null;
const serverManager = new LocalServerManager();

function listPrivateLanIps() {
  const nets = os.networkInterfaces();
  const out: { interfaceName: string; ip: string }[] = [];
  for (const [name, list] of Object.entries(nets)) {
    if (!list) continue;
    for (const item of list) {
      if (item.family === 'IPv4' && !item.internal) {
        out.push({ interfaceName: name, ip: item.address });
      }
    }
  }
  return out;
}

async function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 720,
    title: 'SEA.FIRE.SALT. – Restaurant Management System',
    backgroundColor: '#202A32',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (e, url) => {
    const devUrl = process.env.VITE_DEV_SERVER_URL || 'http://localhost:5173';
    if (!url.startsWith(devUrl) && !url.startsWith('file://')) {
      e.preventDefault();
    }
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    await mainWindow.loadURL(devUrl);
  } else {
    await mainWindow.loadFile(path.resolve(__dirname, '../dist/index.html'));
  }
}

function registerIpcHandlers() {
  ipcMain.handle('app:info', () => ({
    version: app.getVersion(),
    platform: process.platform,
    isElectron: true,
  }));

  ipcMain.handle('config:get', () => readTerminalConfig());

  ipcMain.handle('config:save', async (_evt, partial: Partial<TerminalLocalConfig>) => {
    const updated = await writeTerminalConfig(partial);
    if (updated.deploymentMode === 'MODE_A' && updated.autoStartLocalServer) {
      await serverManager.ensureStarted();
    }
    return updated;
  });

  ipcMain.handle('server:status', async () => {
    const cfg = await readTerminalConfig();
    const reachable = await serverManager.isHealthReachable(
      `${cfg.serverUrl.replace(/\/$/, '')}/api/v1/settings/health`
    );
    return serverManager.getStatus(reachable);
  });

  ipcMain.handle('server:restart', async () => {
    await serverManager.stop();
    return serverManager.ensureStarted();
  });

  ipcMain.handle('network:lan-ips', () => listPrivateLanIps());

  ipcMain.handle('network:test-server', async (_evt, rawUrl: string) => {
    const normalized = rawUrl.trim().replace(/\/$/, '');
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3000);
      const res = await fetch(`${normalized}/api/v1/settings/health`, {
        signal: controller.signal,
      });
      clearTimeout(timer);
      const body = await res.json();
      return { ok: res.ok, status: res.status, data: body };
    } catch (err) {
      return {
        ok: false,
        status: 0,
        error: err instanceof Error ? err.message : 'Unable to reach RMS server',
      };
    }
  });

  ipcMain.handle('window:print', () => {
    if (!mainWindow) return false;
    mainWindow.webContents.print({ silent: false, printBackground: true });
    return true;
  });
}

app.whenReady().then(async () => {
  registerIpcHandlers();
  const cfg = await readTerminalConfig();
  if (cfg.deploymentMode === 'MODE_A' && cfg.autoStartLocalServer) {
    await serverManager.ensureStarted();
  }
  await createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  // Keep detached RMS backend server running continuously across UI closes
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

