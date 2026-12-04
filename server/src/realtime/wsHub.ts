import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { WebSocket } from 'ws';
import type { WsEventEnvelope } from '@sfs-rms/shared';
import { env } from '../config/env.js';
import { resolveSessionFromToken } from '../middleware/auth.js';
import { prisma } from '../db/prisma.js';

export interface ConnectedTerminalClient {
  connectionId: string;
  socket: WebSocket;
  token: string;
  userId: string;
  employeeId: string;
  username: string;
  fullName: string;
  roleCode: string;
  terminalId: string | null;
  terminalCode: string | null;
  ipAddress: string;
  connectedAt: string;
  permissions: Set<string>;
}

export interface ConnectedQrClient {
  connectionId: string;
  socket: WebSocket;
  sessionId: string;
  participantId: string;
  displayName: string;
  isCreator: boolean;
  connectedAt: string;
}

export type QrSyncResolver = (
  sessionId: string,
  participantId: string
) => Promise<unknown | null>;

const EVENT_ALLOWED_PERMISSIONS: Partial<Record<WsEventEnvelope['event'], string[]>> = {
  'table:updated': ['tables:view', 'sessions:view', 'pos:access', 'orders:view'],
  'session:updated': ['sessions:view', 'tables:view', 'pos:access', 'orders:view', 'billing:view'],
  'session:closed': ['sessions:view', 'tables:view', 'pos:access', 'orders:view', 'billing:view'],
  'cart:updated': ['sessions:view', 'tables:view', 'pos:access', 'orders:view'],
  'qr:participant_joined': ['sessions:view', 'tables:view', 'pos:access', 'orders:view'],
  'order:created': ['orders:view', 'pos:access', 'kitchen:view', 'tables:view', 'billing:view'],
  'order:updated': ['orders:view', 'pos:access', 'kitchen:view', 'tables:view', 'billing:view'],
  'kot:created': ['kitchen:view', 'orders:view', 'pos:access', 'tables:view'],
  'kot:updated': ['kitchen:view', 'orders:view', 'pos:access', 'tables:view'],
  'bill:updated': ['billing:view', 'orders:view', 'sessions:view', 'tables:view', 'pos:access'],
  'settings:updated': ['settings:view', 'menu:view'],
  'menu:updated': ['menu:view', 'menu:manage', 'pos:access', 'orders:view', 'kitchen:view'],
  'employee:updated': ['employees:view', 'employees:manage_roles'],
  'backup:completed': ['backup:view', 'settings:view'],
};

const CUSTOMER_FORWARDED_EVENTS = new Set<WsEventEnvelope['event']>([
  'session:updated',
  'order:created',
  'order:updated',
  'bill:updated',
]);

export function hashQrParticipantToken(token: string): string {
  return crypto.createHmac('sha256', env.SESSION_PEPPER).update(token).digest('hex');
}

class WsHub {
  private clients = new Map<string, ConnectedTerminalClient>();
  private qrClients = new Map<string, ConnectedQrClient>();
  private qrClientsBySession = new Map<string, Set<string>>();
  private publicMenuSockets = new Set<WebSocket>();
  private qrSyncResolver: QrSyncResolver | null = null;
  private seq = 0;

  setQrSyncResolver(resolver: QrSyncResolver) {
    this.qrSyncResolver = resolver;
  }

  registerClient(client: Omit<ConnectedTerminalClient, 'connectionId'>): string {
    const connectionId = `ws-${++this.seq}`;
    this.clients.set(connectionId, { ...client, connectionId });
    this.broadcast('terminal:presence', {
      connectedCount: this.clients.size,
      clients: this.getPresenceSnapshot(),
    });
    return connectionId;
  }

  removeClient(connectionId: string) {
    if (this.clients.delete(connectionId)) {
      this.broadcast('terminal:presence', {
        connectedCount: this.clients.size,
        clients: this.getPresenceSnapshot(),
      });
    }
  }

  registerQrClient(client: Omit<ConnectedQrClient, 'connectionId'>): string {
    const connectionId = `qrws-${++this.seq}`;
    this.qrClients.set(connectionId, { ...client, connectionId });
    const set = this.qrClientsBySession.get(client.sessionId) ?? new Set<string>();
    set.add(connectionId);
    this.qrClientsBySession.set(client.sessionId, set);
    return connectionId;
  }

  removeQrClient(connectionId: string) {
    const existing = this.qrClients.get(connectionId);
    if (!existing) return;
    this.qrClients.delete(connectionId);
    const set = this.qrClientsBySession.get(existing.sessionId);
    if (set) {
      set.delete(connectionId);
      if (set.size === 0) {
        this.qrClientsBySession.delete(existing.sessionId);
      }
    }
  }

  registerPublicMenuClient(socket: WebSocket) {
    this.publicMenuSockets.add(socket);
  }

  removePublicMenuClient(socket: WebSocket) {
    this.publicMenuSockets.delete(socket);
  }

  getQrSessionConnectionCount(sessionId: string): number {
    return this.qrClientsBySession.get(sessionId)?.size ?? 0;
  }

  getConnectedCount(): number {
    return this.clients.size;
  }

  getPresenceSnapshot() {
    return Array.from(this.clients.values()).map((c) => ({
      connectionId: c.connectionId,
      employeeId: c.employeeId,
      username: c.username,
      fullName: c.fullName,
      roleCode: c.roleCode,
      terminalId: c.terminalId,
      terminalCode: c.terminalCode,
      ipAddress: c.ipAddress,
      connectedAt: c.connectedAt,
    }));
  }

  private isAuthorizedForEvent(client: ConnectedTerminalClient, event: WsEventEnvelope['event']): boolean {
    const allowed = EVENT_ALLOWED_PERMISSIONS[event];
    if (!allowed || allowed.length === 0) return true;
    return allowed.some((perm) => client.permissions.has(perm));
  }

  async refreshClientPermissions(roleCode?: string) {
    for (const client of this.clients.values()) {
      if (roleCode && client.roleCode !== roleCode) continue;
      const fresh = await resolveSessionFromToken(client.token).catch(() => null);
      if (fresh) {
        client.permissions = fresh.permissions;
      } else {
        try {
          client.socket.close(1008, 'Session expired or revoked');
        } catch {
          // Ignore teardown
        }
      }
    }
  }

  broadcast<T>(event: WsEventEnvelope['event'], payload: T) {
    if (event === 'role:updated') {
      const targetRole =
        typeof payload === 'object' && payload !== null && 'roleCode' in payload
          ? String((payload as { roleCode?: unknown }).roleCode)
          : undefined;
      void this.refreshClientPermissions(targetRole);
    }

    const envelope: WsEventEnvelope<T> = {
      event,
      timestamp: new Date().toISOString(),
      payload,
    };
    const serialized = JSON.stringify(envelope);
    for (const client of this.clients.values()) {
      if (client.socket.readyState === 1 /* OPEN */ && this.isAuthorizedForEvent(client, event)) {
        client.socket.send(serialized);
      }
    }

    // Forward menu:updated to public website clients + all active QR session sockets
    if (event === 'menu:updated') {
      for (const sock of Array.from(this.publicMenuSockets)) {
        if (sock.readyState === 1 /* OPEN */) {
          sock.send(serialized);
        }
      }
      for (const client of this.qrClients.values()) {
        if (client.socket.readyState === 1 /* OPEN */) {
          client.socket.send(serialized);
        }
      }
      for (const sessionId of Array.from(this.qrClientsBySession.keys())) {
        void this.pushQrSessionSync(sessionId, 'menu:updated');
      }
    }

    // Also wake any customer QR WebSocket clients connected to this session when an order/bill/session changes
    if (
      CUSTOMER_FORWARDED_EVENTS.has(event) &&
      typeof payload === 'object' &&
      payload !== null &&
      'sessionId' in payload &&
      typeof (payload as { sessionId?: unknown }).sessionId === 'string'
    ) {
      const targetSessionId = (payload as { sessionId: string }).sessionId;
      void this.pushQrSessionSync(targetSessionId, event);
    }
  }

  broadcastToQrSession<T>(sessionId: string, event: WsEventEnvelope['event'], payload: T) {
    const ids = this.qrClientsBySession.get(sessionId);
    if (!ids || ids.size === 0) return;

    const envelope: WsEventEnvelope<T> = {
      event,
      timestamp: new Date().toISOString(),
      payload,
    };
    const serialized = JSON.stringify(envelope);
    for (const id of ids) {
      const client = this.qrClients.get(id);
      if (client && client.socket.readyState === 1 /* OPEN */) {
        client.socket.send(serialized);
      }
    }
  }

  async pushQrSessionSync(sessionId: string, reason?: string) {
    const ids = this.qrClientsBySession.get(sessionId);
    if (!ids || ids.size === 0) return;

    if (!this.qrSyncResolver) {
      this.broadcastToQrSession(sessionId, 'session:updated', { sessionId, reason });
      return;
    }

    for (const id of Array.from(ids)) {
      const client = this.qrClients.get(id);
      if (!client || client.socket.readyState !== 1 /* OPEN */) continue;
      try {
        const snapshot = await this.qrSyncResolver(sessionId, client.participantId);
        if (snapshot) {
          client.socket.send(
            JSON.stringify({
              event: 'session:sync',
              timestamp: new Date().toISOString(),
              payload: snapshot,
            } satisfies WsEventEnvelope<unknown>)
          );
        }
      } catch {
        // Ignore single-client transient sync error
      }
    }
  }

  closeQrSession(sessionId: string, reason = 'Dining session has been closed by staff') {
    const ids = this.qrClientsBySession.get(sessionId);
    if (!ids || ids.size === 0) return;

    const envelope: WsEventEnvelope<{ sessionId: string; reason: string }> = {
      event: 'session:closed',
      timestamp: new Date().toISOString(),
      payload: { sessionId, reason },
    };
    const serialized = JSON.stringify(envelope);

    for (const id of Array.from(ids)) {
      const client = this.qrClients.get(id);
      if (!client) continue;
      try {
        if (client.socket.readyState === 1 /* OPEN */) {
          client.socket.send(serialized);
        }
        client.socket.close(1008, reason);
      } catch {
        // Ignore teardown error
      }
      this.qrClients.delete(id);
    }
    this.qrClientsBySession.delete(sessionId);
  }

  closeAll() {
    for (const client of this.clients.values()) {
      try {
        client.socket.close(1001, 'Server shutting down');
      } catch {
        // Ignore socket teardown error
      }
    }
    this.clients.clear();

    for (const client of this.qrClients.values()) {
      try {
        client.socket.close(1001, 'Server shutting down');
      } catch {
        // Ignore socket teardown error
      }
    }
    this.qrClients.clear();
    this.qrClientsBySession.clear();

    for (const sock of this.publicMenuSockets) {
      try {
        sock.close(1001, 'Server shutting down');
      } catch {
        // Ignore socket teardown error
      }
    }
    this.publicMenuSockets.clear();
  }
}

export const wsHub = new WsHub();

export async function registerWsRoutes(app: FastifyInstance) {
  app.get('/ws', { websocket: true }, async (socket, request) => {
    const query = request.query as { token?: string; terminalCode?: string };
    const token = query?.token;

    if (!token) {
      socket.close(1008, 'Authentication token required');
      return;
    }

    const auth = await resolveSessionFromToken(token);
    if (!auth) {
      socket.close(1008, 'Invalid or expired session token');
      return;
    }

    const effectiveTerminalCode = query.terminalCode || auth.terminalCode || null;
    if (auth.terminalId) {
      await prisma.terminal
        .update({
          where: { id: auth.terminalId },
          data: { lastSeenAt: new Date(), ipAddress: request.ip },
        })
        .catch(() => undefined);
    }

    const connectionId = wsHub.registerClient({
      socket,
      token,
      userId: auth.userId,
      employeeId: auth.employeeId,
      username: auth.username,
      fullName: auth.fullName,
      roleCode: auth.roleCode,
      terminalId: auth.terminalId,
      terminalCode: effectiveTerminalCode,
      ipAddress: request.ip,
      connectedAt: new Date().toISOString(),
      permissions: auth.permissions,
    });

    const welcome: WsEventEnvelope = {
      event: 'connected',
      timestamp: new Date().toISOString(),
      payload: {
        connectionId,
        employeeId: auth.employeeId,
        roleCode: auth.roleCode,
        connectedCount: wsHub.getConnectedCount(),
      },
    };
    socket.send(JSON.stringify(welcome));

    socket.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as { type?: string };
        if (msg.type === 'ping') {
          const pong: WsEventEnvelope = {
            event: 'pong',
            timestamp: new Date().toISOString(),
            payload: { connectedCount: wsHub.getConnectedCount() },
          };
          socket.send(JSON.stringify(pong));
        }
      } catch {
        // Ignore malformed non-JSON frames
      }
    });

    socket.on('close', () => {
      wsHub.removeClient(connectionId);
    });
  });

  app.get('/ws/qr', { websocket: true }, async (socket, request) => {
    const query = request.query as { participantToken?: string; token?: string };
    const rawToken = (query?.participantToken || query?.token || '').trim();

    if (!rawToken) {
      socket.close(1008, 'Participant token is required');
      return;
    }

    const tokenHash = hashQrParticipantToken(rawToken);
    const participant = await prisma.tableSessionParticipant.findUnique({
      where: { tokenHash },
      include: {
        session: {
          select: { id: true, status: true },
        },
      },
    });

    if (!participant || participant.revokedAt) {
      socket.close(1008, 'Participant session token has expired or been revoked');
      return;
    }

    if (participant.session.status === 'CLOSED') {
      socket.send(
        JSON.stringify({
          event: 'session:closed',
          timestamp: new Date().toISOString(),
          payload: {
            sessionId: participant.sessionId,
            reason: 'Dining session has already been closed',
          },
        } satisfies WsEventEnvelope<unknown>)
      );
      socket.close(1008, 'Dining session has been closed');
      return;
    }

    await prisma.tableSessionParticipant
      .update({
        where: { id: participant.id },
        data: { lastSeenAt: new Date() },
      })
      .catch(() => undefined);

    const connectionId = wsHub.registerQrClient({
      socket,
      sessionId: participant.sessionId,
      participantId: participant.id,
      displayName: participant.displayName,
      isCreator: participant.isCreator,
      connectedAt: new Date().toISOString(),
    });

    socket.send(
      JSON.stringify({
        event: 'connected',
        timestamp: new Date().toISOString(),
        payload: {
          connectionId,
          sessionId: participant.sessionId,
          participantId: participant.id,
          connectedCount: wsHub.getQrSessionConnectionCount(participant.sessionId),
        },
      } satisfies WsEventEnvelope<unknown>)
    );

    if (wsHub['qrSyncResolver']) {
      try {
        const snapshot = await wsHub['qrSyncResolver'](participant.sessionId, participant.id);
        if (snapshot && socket.readyState === 1) {
          socket.send(
            JSON.stringify({
              event: 'session:sync',
              timestamp: new Date().toISOString(),
              payload: snapshot,
            } satisfies WsEventEnvelope<unknown>)
          );
        }
      } catch {
        // Ignore initial sync failure; client still has REST fallback
      }
    }

    socket.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as { type?: string };
        if (msg.type === 'ping') {
          socket.send(
            JSON.stringify({
              event: 'pong',
              timestamp: new Date().toISOString(),
              payload: {
                sessionId: participant.sessionId,
                connectedCount: wsHub.getQrSessionConnectionCount(participant.sessionId),
              },
            } satisfies WsEventEnvelope<unknown>)
          );
        } else if (msg.type === 'sync') {
          void wsHub.pushQrSessionSync(participant.sessionId, 'client-requested-resync');
        }
      } catch {
        // Ignore malformed non-JSON frames
      }
    });

    socket.on('close', () => {
      wsHub.removeQrClient(connectionId);
    });
  });

  // Read-only public menu synchronization channel (no authentication or customer PII exposed)
  app.get('/ws/public', { websocket: true }, (socket) => {
    wsHub.registerPublicMenuClient(socket);
    socket.send(
      JSON.stringify({
        event: 'connected',
        timestamp: new Date().toISOString(),
        payload: { channel: 'public-menu' },
      } satisfies WsEventEnvelope<unknown>)
    );

    socket.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as { type?: string };
        if (msg.type === 'ping') {
          socket.send(
            JSON.stringify({
              event: 'pong',
              timestamp: new Date().toISOString(),
              payload: { channel: 'public-menu' },
            } satisfies WsEventEnvelope<unknown>)
          );
        }
      } catch {
        // Ignore non-JSON frames
      }
    });

    socket.on('close', () => {
      wsHub.removePublicMenuClient(socket);
    });
  });
}
