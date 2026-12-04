import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import '../src/config/env';
import { buildApp } from '../src/app';
import { prisma } from '../src/db/prisma';

const dbConfigured =
  Boolean(process.env.DATABASE_URL) &&
  !String(process.env.DATABASE_URL).includes('YOUR_POSTGRES_PASSWORD');

describe.skipIf(!dbConfigured)('Phase 1 PostgreSQL + Fastify + WebSocket Integration', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let baseUrl = '';
  let adminToken = '';
  let waiterToken = '';

  beforeAll(async () => {
    app = await buildApp();
    await app.listen({ host: '127.0.0.1', port: 0 });
    const addr = app.server.address();
    if (!addr || typeof addr === 'string') {
      throw new Error('Failed to resolve ephemeral test port');
    }
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await app?.close();
    await prisma.$disconnect();
  });

  it('reports healthy PostgreSQL connectivity on /api/v1/settings/health', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/settings/health' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.status).toBe('ok');
    expect(body.database).toBe('connected');
    expect(body.restaurantName).toBe('SEA.FIRE.SALT.');
  });

  it('authenticates seeded Admin & Waiter accounts and rejects bad passwords', async () => {
    const bad = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { username: 'admin', password: 'WrongPassword!' },
    });
    expect(bad.statusCode).toBe(401);

    const adminRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { username: 'admin', password: 'Admin@Sfs2026' },
    });
    expect(adminRes.statusCode).toBe(200);
    const adminBody = adminRes.json();
    adminToken = adminBody.token;
    expect(adminBody.employee.role.code).toBe('ADMIN');
    expect(adminBody.permissions).toContain('employees:manage_roles');

    const waiterRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/pin-login',
      payload: { pin: '4444' },
    });
    expect(waiterRes.statusCode).toBe(200);
    const waiterBody = waiterRes.json();
    waiterToken = waiterBody.token;
    expect(waiterBody.employee.role.code).toBe('WAITER');
  });

  it('enforces backend RBAC against unauthorized role access and supports dynamic permission updates', async () => {
    const blocked = await app.inject({
      method: 'GET',
      url: '/api/v1/settings',
      headers: { authorization: `Bearer ${waiterToken}` },
    });
    expect(blocked.statusCode).toBe(403);

    const rolesRes = await app.inject({
      method: 'GET',
      url: '/api/v1/roles',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(rolesRes.statusCode).toBe(200);
    const roles = rolesRes.json().roles as { id: string; code: string; permissions: string[] }[];
    const waiterRole = roles.find((r) => r.code === 'WAITER')!;
    const originalPerms = waiterRole.permissions;

    try {
      const grantRes = await app.inject({
        method: 'PUT',
        url: `/api/v1/roles/${waiterRole.id}/permissions`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { permissionCodes: [...originalPerms, 'settings:view'] },
      });
      expect(grantRes.statusCode).toBe(200);

      const allowedNow = await app.inject({
        method: 'GET',
        url: '/api/v1/settings',
        headers: { authorization: `Bearer ${waiterToken}` },
      });
      expect(allowedNow.statusCode).toBe(200);
    } finally {
      await app.inject({
        method: 'PUT',
        url: `/api/v1/roles/${waiterRole.id}/permissions`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { permissionCodes: originalPerms },
      });
    }
  });

  it('connects authenticated WebSocket terminals and revokes session tokens on logout', async () => {
    const wsUrl = baseUrl.replace('http', 'ws') + `/ws?token=${encodeURIComponent(adminToken)}`;
    const received = await new Promise<string>((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      ws.on('message', (data) => {
        const parsed = JSON.parse(data.toString()) as { event: string };
        if (parsed.event === 'connected') {
          ws.close();
          resolve(parsed.event);
        }
      });
      ws.on('error', reject);
    });
    expect(received).toBe('connected');

    const logoutRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      headers: { authorization: `Bearer ${waiterToken}` },
    });
    expect(logoutRes.statusCode).toBe(200);

    const afterLogout = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${waiterToken}` },
    });
    expect(afterLogout.statusCode).toBe(401);
  });
});
