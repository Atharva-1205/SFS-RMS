"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const electron_1 = require("electron");
const node_os_1 = __importDefault(require("node:os"));
const node_path_1 = __importDefault(require("node:path"));
const configStore_1 = require("./configStore");
const serverManager_1 = require("./serverManager");
let mainWindow = null;
const serverManager = new serverManager_1.LocalServerManager();
function listPrivateLanIps() {
    const nets = node_os_1.default.networkInterfaces();
    const out = [];
    for (const [name, list] of Object.entries(nets)) {
        if (!list)
            continue;
        for (const item of list) {
            if (item.family === 'IPv4' && !item.internal) {
                out.push({ interfaceName: name, ip: item.address });
            }
        }
    }
    return out;
}
async function createMainWindow() {
    mainWindow = new electron_1.BrowserWindow({
        width: 1440,
        height: 900,
        minWidth: 1100,
        minHeight: 720,
        title: 'SEA.FIRE.SALT. – Restaurant Management System',
        backgroundColor: '#202A32',
        webPreferences: {
            preload: node_path_1.default.join(__dirname, 'preload.js'),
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
    }
    else {
        await mainWindow.loadFile(node_path_1.default.resolve(__dirname, '../dist/index.html'));
    }
}
function registerIpcHandlers() {
    electron_1.ipcMain.handle('app:info', () => ({
        version: electron_1.app.getVersion(),
        platform: process.platform,
        isElectron: true,
    }));
    electron_1.ipcMain.handle('config:get', () => (0, configStore_1.readTerminalConfig)());
    electron_1.ipcMain.handle('config:save', async (_evt, partial) => {
        const updated = await (0, configStore_1.writeTerminalConfig)(partial);
        if (updated.deploymentMode === 'MODE_A' && updated.autoStartLocalServer) {
            await serverManager.ensureStarted();
        }
        return updated;
    });
    electron_1.ipcMain.handle('server:status', async () => {
        const cfg = await (0, configStore_1.readTerminalConfig)();
        const reachable = await serverManager.isHealthReachable(`${cfg.serverUrl.replace(/\/$/, '')}/api/v1/settings/health`);
        return serverManager.getStatus(reachable);
    });
    electron_1.ipcMain.handle('server:restart', async () => {
        await serverManager.stop();
        return serverManager.ensureStarted();
    });
    electron_1.ipcMain.handle('network:lan-ips', () => listPrivateLanIps());
    electron_1.ipcMain.handle('network:test-server', async (_evt, rawUrl) => {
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
        }
        catch (err) {
            return {
                ok: false,
                status: 0,
                error: err instanceof Error ? err.message : 'Unable to reach RMS server',
            };
        }
    });
    electron_1.ipcMain.handle('window:print', () => {
        if (!mainWindow)
            return false;
        mainWindow.webContents.print({ silent: false, printBackground: true });
        return true;
    });
}
electron_1.app.whenReady().then(async () => {
    registerIpcHandlers();
    const cfg = await (0, configStore_1.readTerminalConfig)();
    if (cfg.deploymentMode === 'MODE_A' && cfg.autoStartLocalServer) {
        await serverManager.ensureStarted();
    }
    await createMainWindow();
    electron_1.app.on('activate', () => {
        if (electron_1.BrowserWindow.getAllWindows().length === 0) {
            void createMainWindow();
        }
    });
});
electron_1.app.on('window-all-closed', () => {
    // Keep detached RMS backend server running continuously across UI closes
    if (process.platform !== 'darwin') {
        electron_1.app.quit();
    }
});
