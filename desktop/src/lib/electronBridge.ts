import type { TerminalLocalConfig } from '../../electron/configStore';

export interface DesktopBridge {
  getAppInfo: () => Promise<{ version: string; platform: string; isElectron: boolean }>;
  getTerminalConfig: () => Promise<TerminalLocalConfig>;
  saveTerminalConfig: (partial: Partial<TerminalLocalConfig>) => Promise<TerminalLocalConfig>;
  getLocalServerStatus: () => Promise<{
    managedByElectron: boolean;
    running: boolean;
    port: number;
    lastError: string | null;
    logs: string[];
  }>;
  restartLocalServer: () => Promise<unknown>;
  getLanIps: () => Promise<{ interfaceName: string; ip: string }[]>;
  testServerConnection: (serverUrl: string) => Promise<{
    ok: boolean;
    status: number;
    data?: Record<string, unknown>;
    error?: string;
  }>;
  printWindow: () => Promise<boolean>;
}

declare global {
  interface Window {
    rmsDesktop?: DesktopBridge;
  }
}

export {};

