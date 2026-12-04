import { contextBridge, ipcRenderer } from 'electron';
import type { TerminalLocalConfig } from './configStore';

contextBridge.exposeInMainWorld('rmsDesktop', {
  getAppInfo: () => ipcRenderer.invoke('app:info'),
  getTerminalConfig: () => ipcRenderer.invoke('config:get'),
  saveTerminalConfig: (partial: Partial<TerminalLocalConfig>) =>
    ipcRenderer.invoke('config:save', partial),
  getLocalServerStatus: () => ipcRenderer.invoke('server:status'),
  restartLocalServer: () => ipcRenderer.invoke('server:restart'),
  getLanIps: () => ipcRenderer.invoke('network:lan-ips'),
  testServerConnection: (serverUrl: string) =>
    ipcRenderer.invoke('network:test-server', serverUrl),
  printWindow: () => ipcRenderer.invoke('window:print'),
});

