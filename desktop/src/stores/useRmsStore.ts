import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { DeploymentMode, TerminalType } from '@sfs-rms/shared';

export interface AuthEmployeeState {
  id: string;
  employeeCode: string;
  fullName: string;
  phone?: string | null;
  email?: string | null;
  role: {
    id: string;
    code: string;
    name: string;
    maxDiscountPercent: number;
  };
}

export type WsConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

function resolveDefaultServerUrl(): string {
  if (typeof window !== 'undefined' && window.location.protocol.startsWith('http')) {
    if (
      window.location.port === '4000' ||
      (window.location.hostname !== 'localhost' &&
        window.location.hostname !== '127.0.0.1' &&
        window.location.port !== '5173')
    ) {
      return window.location.origin;
    }
  }
  return 'http://127.0.0.1:4000';
}

interface RmsState {
  serverUrl: string;
  deploymentMode: DeploymentMode;
  terminalCode: string;
  terminalName: string;
  terminalType: TerminalType;

  token: string | null;
  expiresAt: string | null;
  user: { id: string; username: string } | null;
  employee: AuthEmployeeState | null;
  permissions: string[];

  wsStatus: WsConnectionStatus;
  wsConnectedCount: number;
  lastSyncAt: string | null;

  setConnectionConfig: (cfg: {
    serverUrl?: string;
    deploymentMode?: DeploymentMode;
    terminalCode?: string;
    terminalName?: string;
    terminalType?: TerminalType;
  }) => void;
  setSession: (payload: {
    token: string;
    expiresAt: string;
    user: { id: string; username: string };
    employee: AuthEmployeeState;
    permissions: string[];
  }) => void;
  updatePermissions: (permissions: string[], role?: AuthEmployeeState['role']) => void;
  clearSession: () => void;
  setWsState: (status: WsConnectionStatus, connectedCount?: number) => void;
  hasPermission: (code: string) => boolean;
}

export const useRmsStore = create<RmsState>()(
  persist(
    (set, get) => ({
      serverUrl: resolveDefaultServerUrl(),
      deploymentMode: 'MODE_A',
      terminalCode: 'HOST-MAIN-01',
      terminalName: 'Primary Host Terminal',
      terminalType: 'ALL_IN_ONE',

      token: null,
      expiresAt: null,
      user: null,
      employee: null,
      permissions: [],

      wsStatus: 'disconnected',
      wsConnectedCount: 0,
      lastSyncAt: null,

      setConnectionConfig: (cfg) =>
        set((state) => ({
          serverUrl: (cfg.serverUrl ?? state.serverUrl).trim().replace(/\/$/, ''),
          deploymentMode: cfg.deploymentMode ?? state.deploymentMode,
          terminalCode: cfg.terminalCode ?? state.terminalCode,
          terminalName: cfg.terminalName ?? state.terminalName,
          terminalType: cfg.terminalType ?? state.terminalType,
        })),

      setSession: (payload) =>
        set({
          token: payload.token,
          expiresAt: payload.expiresAt,
          user: payload.user,
          employee: payload.employee,
          permissions: payload.permissions,
        }),

      updatePermissions: (permissions, role) =>
        set((state) => ({
          permissions,
          employee: state.employee && role ? { ...state.employee, role } : state.employee,
          lastSyncAt: new Date().toISOString(),
        })),

      clearSession: () =>
        set({
          token: null,
          expiresAt: null,
          user: null,
          employee: null,
          permissions: [],
          wsStatus: 'disconnected',
        }),

      setWsState: (wsStatus, connectedCount) =>
        set((state) => ({
          wsStatus,
          wsConnectedCount: connectedCount ?? state.wsConnectedCount,
          lastSyncAt: new Date().toISOString(),
        })),

      hasPermission: (code) => get().permissions.includes(code),
    }),
    {
      name: 'sfs-rms-store',
      partialize: (state) => ({
        serverUrl: state.serverUrl,
        deploymentMode: state.deploymentMode,
        terminalCode: state.terminalCode,
        terminalName: state.terminalName,
        terminalType: state.terminalType,
        token: state.token,
        expiresAt: state.expiresAt,
        user: state.user,
        employee: state.employee,
        permissions: state.permissions,
      }),
    }
  )
);

