import type { WsEventEnvelope } from '@sfs-rms/shared';
import type { QueryClient } from '@tanstack/react-query';
import { apiRequest } from './api';
import { useRmsStore, type AuthEmployeeState } from '@/stores/useRmsStore';

class RealtimeClient {
  private socket: WebSocket | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private attempt = 0;
  private active = false;
  private queryClient: QueryClient | null = null;

  start(queryClient: QueryClient) {
    this.queryClient = queryClient;
    this.active = true;
    this.connect();
  }

  stop() {
    this.active = false;
    this.clearTimers();
    if (this.socket) {
      try {
        this.socket.close(1000, 'Client logout');
      } catch {
        // Ignore close error
      }
      this.socket = null;
    }
    useRmsStore.getState().setWsState('disconnected', 0);
  }

  private clearTimers() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private connect() {
    const { serverUrl, token, terminalCode, setWsState } = useRmsStore.getState();
    if (!this.active || !token) return;

    this.clearTimers();
    setWsState(this.attempt === 0 ? 'connecting' : 'reconnecting');

    const wsBase = serverUrl.replace(/^http/i, 'ws').replace(/\/$/, '');
    const qs = new URLSearchParams({ token, terminalCode });
    const ws = new WebSocket(`${wsBase}/ws?${qs.toString()}`);
    this.socket = ws;

    ws.onopen = () => {
      this.attempt = 0;
      setWsState('connected');
      // Refresh operational caches automatically on (re)connect so stale clients recover cleanly
      void this.queryClient?.invalidateQueries({ queryKey: ['tables'] });
      void this.queryClient?.invalidateQueries({ queryKey: ['session'] });
      void this.queryClient?.invalidateQueries({ queryKey: ['orders'] });
      void this.queryClient?.invalidateQueries({ queryKey: ['kots'] });
      void this.queryClient?.invalidateQueries({ queryKey: ['operations-summary'] });

      this.heartbeatTimer = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'ping' }));
        }
      }, 15000);
    };

    ws.onmessage = async (event) => {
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

    ws.onclose = () => {
      this.clearTimers();
      this.socket = null;
      if (!this.active) {
        setWsState('disconnected', 0);
        return;
      }
      setWsState('reconnecting');
      const delay = Math.min(10000, 1000 * Math.pow(2, Math.min(this.attempt, 3)));
      this.attempt += 1;
      this.reconnectTimer = setTimeout(() => this.connect(), delay);
    };
  }
}

export const realtimeClient = new RealtimeClient();
