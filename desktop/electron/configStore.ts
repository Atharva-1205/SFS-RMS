import { app } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';

export interface TerminalLocalConfig {
  deploymentMode: 'MODE_A' | 'MODE_B';
  serverUrl: string;
  terminalCode: string;
  terminalName: string;
  terminalType: 'CASHIER' | 'MANAGER' | 'KITCHEN' | 'WAITER' | 'ALL_IN_ONE';
  autoStartLocalServer: boolean;
}

const DEFAULT_CONFIG: TerminalLocalConfig = {
  deploymentMode: 'MODE_A',
  serverUrl: 'http://127.0.0.1:4000',
  terminalCode: 'HOST-MAIN-01',
  terminalName: 'Primary Host Terminal',
  terminalType: 'ALL_IN_ONE',
  autoStartLocalServer: true,
};

function getConfigPath(): string {
  return path.join(app.getPath('userData'), 'sfs-rms-terminal-config.json');
}

export async function readTerminalConfig(): Promise<TerminalLocalConfig> {
  try {
    const raw = await fs.readFile(getConfigPath(), 'utf8');
    const parsed = JSON.parse(raw) as Partial<TerminalLocalConfig>;
    return {
      ...DEFAULT_CONFIG,
      ...parsed,
    };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export async function writeTerminalConfig(
  next: Partial<TerminalLocalConfig>
): Promise<TerminalLocalConfig> {
  const current = await readTerminalConfig();
  const merged: TerminalLocalConfig = {
    ...current,
    ...next,
  };
  await fs.mkdir(path.dirname(getConfigPath()), { recursive: true });
  await fs.writeFile(getConfigPath(), JSON.stringify(merged, null, 2), 'utf8');
  return merged;
}

