"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const electron_1 = require("electron");
electron_1.contextBridge.exposeInMainWorld('rmsDesktop', {
    getAppInfo: () => electron_1.ipcRenderer.invoke('app:info'),
    getTerminalConfig: () => electron_1.ipcRenderer.invoke('config:get'),
    saveTerminalConfig: (partial) => electron_1.ipcRenderer.invoke('config:save', partial),
    getLocalServerStatus: () => electron_1.ipcRenderer.invoke('server:status'),
    restartLocalServer: () => electron_1.ipcRenderer.invoke('server:restart'),
    getLanIps: () => electron_1.ipcRenderer.invoke('network:lan-ips'),
    testServerConnection: (serverUrl) => electron_1.ipcRenderer.invoke('network:test-server', serverUrl),
    printWindow: () => electron_1.ipcRenderer.invoke('window:print'),
});
