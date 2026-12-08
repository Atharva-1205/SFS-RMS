import type { WsEventEnvelope } from '@sfs-rms/shared';
import type { QueryClient } from '@tanstack/react-query';
import { apiRequest } from './api';
import { useRmsStore, type AuthEmployeeState } from '@/stores/useRmsStore';

class RealtimeClient {
  private socket: WebSocket | null = null;
  private connectDelayTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private attempt = 0;
  private active = false;
  private queryClient: QueryClient | null = null;
  private onlineBound = false;

  private handleOnline = () => {
    if (!this.active) return;
    if (!this.socket || (this.socket.readyState !== WebSocket.OPEN && this.socket.readyState !== WebSocket.CONNECTING)) {
      this.attempt = 0;
      this.scheduleConnect(50);
    }
  };

  start(queryClient: QueryClient) {
    this.queryClient = queryClient;
    this.active = true;
    this.attempt = 0;
    if (!this.onlineBound && typeof window !== 'undefined') {
      window.addEventListener('online', this.handleOnline);
      this.onlineBound = true;
    }
    this.scheduleConnect(35);
  }

  stop() {
    this.active = false;
    this.clearTimers();
    if (this.socket) {
      const old = this.socket;
      this.socket = null;
      if (old.readyState === WebSocket.OPEN) {
        try {
          old.close(1000, 'Client logout');
        } catch {
          // Ignore close error
        }
      }
    }
    useRmsStore.getState().setWsState('disconnected', 0);
  }

  private clearTimers() {
    if (this.connectDelayTimer) {
      clearTimeout(this.connectDelayTimer);
      this.connectDelayTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private scheduleConnect(delayMs: number) {
    this.clearTimers();
    if (!this.active) return;
    this.connectDelayTimer = setTimeout(() => {
      this.connectDelayTimer = null;
      this.connect();
    }, delayMs);
  }

  private connect() {
    const { serverUrl, token, terminalCode, setWsState } = useRmsStore.getState();
    if (!this.active || !token) return;

    const wsBase = serverUrl.replace(/^http/i, 'ws').replace(/\/$/, '');
    const qs = new URLSearchParams({ token, terminalCode });
    const targetUrl = `${wsBase}/ws?${qs.toString()}`;

    if (this.socket) {
      if (
        (this.socket.readyState === WebSocket.OPEN || this.socket.readyState === WebSocket.CONNECTING) &&
        this.socket.url === targetUrl
      ) {
        return;
      }
      const previous = this.socket;
      this.socket = null;
      if (previous.readyState === WebSocket.OPEN) {
        try {
          previous.close(1000, 'Switching connection');
        } catch {
          // Ignore close error
        }
      }
    }

    this.clearTimers();
    setWsState(this.attempt === 0 ? 'connecting' : 'reconnecting');

    const ws = new WebSocket(targetUrl);
    this.socket = ws;

    ws.onopen = () => {
      if (!this.active || this.socket !== ws) {
        try {
          ws.close(1000, 'Stale socket cleanup');
        } catch {
          // Ignore close error
        }
        return;
      }
      this.attempt = 0;
      setWsState('connected');
      // Refresh operational caches automatically on (re)connect so stale clients recover cleanly
      void this.queryClient?.invalidateQueries({ queryKey: ['tables'] });
      void this.queryClient?.invalidateQueries({ queryKey: ['session'] });
      void this.queryClient?.invalidateQueries({ queryKey: ['orders'] });
      void this.queryClient?.invalidateQueries({ queryKey: ['kots'] });
      void this.queryClient?.invalidateQueries({ queryKey: ['operations-summary'] });

      this.heartbeatTimer = setInterval(() => {
        if (this.socket === ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'ping' }));
        }
      }, 15000);
    };

    ws.onmessage = async (event) => {
      if (!this.active || this.socket !== ws) return;
      try {
        const msg = JSON.parse(String(event.data)) as WsEventEnvelope<Record<string, unknown>>;
        if (msg.event === 'connected' || msg.event === 'pong' || msg.event === 'terminal:presence') {
          const count =
            typeof msg.payload?.connectedCount === 'number'
              ? msg.payload.connectedCount
              : undefined;
          setWsState('connected', count);
          if (msg.event === 'terminal:presence') {
            void this.queryClient?.invalidateQueries({ queryKey: ['terminals'] });
            void this.queryClient?.invalidateQueries({ queryKey: ['operations-summary'] });
          }
          return;
        }

        if (msg.event === 'role:updated') {
          void this.queryClient?.invalidateQueries({ queryKey: ['roles'] });
          const me = await apiRequest<{
            employee: AuthEmployeeState;
            permissions: string[];
          }>('/api/v1/auth/me');
          useRmsStore.getState().updatePermissions(me.permissions, me.employee.role);
        } else if (msg.event === 'employee:updated') {
          void this.queryClient?.invalidateQueries({ queryKey: ['employees'] });
          void this.queryClient?.invalidateQueries({ queryKey: ['operations-summary'] });
        } else if (msg.event === 'settings:updated' || msg.event === 'menu:updated') {
          void this.queryClient?.invalidateQueries({ queryKey: ['settings'] });
          void this.queryClient?.invalidateQueries({ queryKey: ['taxes'] });
          void this.queryClient?.invalidateQueries({ queryKey: ['menu-catalog'] });
          void this.queryClient?.invalidateQueries({ queryKey: ['pos-menu'] });
          void this.queryClient?.invalidateQueries({ queryKey: ['operations-summary'] });
        } else if (msg.event === 'backup:completed') {
          void this.queryClient?.invalidateQueries({ queryKey: ['backups'] });
        } else if (msg.event === 'table:updated') {
          void this.queryClient?.invalidateQueries({ queryKey: ['tables'] });
          void this.queryClient?.invalidateQueries({ queryKey: ['operations-summary'] });
        } else if (
          msg.event === 'session:updated' ||
          msg.event === 'cart:updated' ||
          msg.event === 'qr:participant_joined' ||
          msg.event === 'session:closed'
        ) {
          void this.queryClient?.invalidateQueries({ queryKey: ['tables'] });
          void this.queryClient?.invalidateQueries({ queryKey: ['session'] });
          void this.queryClient?.invalidateQueries({ queryKey: ['sessions'] });
          void this.queryClient?.invalidateQueries({ queryKey: ['operations-summary'] });
        } else if (msg.event === 'order:created' || msg.event === 'order:updated') {
          void this.queryClient?.invalidateQueries({ queryKey: ['orders'] });
          void this.queryClient?.invalidateQueries({ queryKey: ['session'] });
          void this.queryClient?.invalidateQueries({ queryKey: ['tables'] });
          void this.queryClient?.invalidateQueries({ queryKey: ['operations-summary'] });
        } else if (msg.event === 'kot:created' || msg.event === 'kot:updated') {
          void this.queryClient?.invalidateQueries({ queryKey: ['kots'] });
          void this.queryClient?.invalidateQueries({ queryKey: ['orders'] });
          void this.queryClient?.invalidateQueries({ queryKey: ['session'] });
          void this.queryClient?.invalidateQueries({ queryKey: ['tables'] });
          void this.queryClient?.invalidateQueries({ queryKey: ['operations-summary'] });
          if (msg.event === 'kot:created') {
            window.dispatchEvent(new CustomEvent('sfs:kot-created', { detail: msg.payload }));
          }
        } else if (msg.event === 'bill:updated') {
          void this.queryClient?.invalidateQueries({ queryKey: ['session'] });
          void this.queryClient?.invalidateQueries({ queryKey: ['tables'] });
          void this.queryClient?.invalidateQueries({ queryKey: ['orders'] });
          void this.queryClient?.invalidateQueries({ queryKey: ['operations-summary'] });
        }
      } catch {
        // Ignore unparseable WS frame
      }
    };

    ws.onclose = (event) => {
      if (this.socket !== ws) return;
      this.clearTimers();
      this.socket = null;
      if (!this.active) {
        setWsState('disconnected', 0);
        return;
      }
      if (event.code === 1008) {
        // Validate whether session expired; apiRequest clears session automatically on 401
        void apiRequest('/api/v1/auth/me').catch(() => undefined);
      }
      setWsState('reconnecting');
      const delay = Math.min(10000, 1000 * Math.pow(2, Math.min(this.attempt, 3)));
      this.attempt += 1;
      this.reconnectTimer = setTimeout(() => {
        this.reconnectTimer = null;
        this.connect();
      }, delay);
    };
  }
}

export const realtimeClient = new RealtimeClient();
