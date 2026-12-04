import type { FastifyInstance } from 'fastify';
import {
  LoginRequestSchema,
  PinLoginRequestSchema,
  RegisterTerminalSchema,
} from '@sfs-rms/shared';
import { prisma } from '../../db/prisma.js';
import { env } from '../../config/env.js';
import { authenticate, requireAnyPermission, requirePermission } from '../../middleware/auth.js';
import { recordAuditLog } from '../audit/audit.service.js';
import { wsHub } from '../../realtime/wsHub.js';
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
  UnauthorizedError,
} from '../../utils/AppError.js';
import { generateOpaqueToken, hashSecret, hashToken, verifySecret } from '../../utils/password.js';

async function issueUserSession(params: {
  userId: string;
  employeeId: string;
  terminalCode?: string;
  ipAddress: string;
  auditAction: string;
}) {
  let terminalId: string | null = null;
  if (params.terminalCode) {
    const term = await prisma.terminal.findUnique({
      where: { terminalCode: params.terminalCode },
    });
    if (term && term.isActive) {
      terminalId = term.id;
      await prisma.terminal.update({
        where: { id: term.id },
        data: { lastSeenAt: new Date(), ipAddress: params.ipAddress },
      });
    }
  }

  const rawToken = generateOpaqueToken(32);
  const tokenHash = hashToken(rawToken, env.SESSION_PEPPER);
  const expiresAt = new Date(Date.now() + env.SESSION_TTL_HOURS * 3600 * 1000);

  await prisma.$transaction(async (tx) => {
    await tx.userSession.create({
      data: {
        userId: params.userId,
        terminalId,
        tokenHash,
        ipAddress: params.ipAddress,
        expiresAt,
      },
    });
    await tx.user.update({
      where: { id: params.userId },
      data: { lastLoginAt: new Date() },
    });
    await recordAuditLog(tx, {
      actorEmployeeId: params.employeeId,
      terminalId,
      action: params.auditAction,
      entityType: 'UserSession',
      entityId: params.userId,
      ipAddress: params.ipAddress,
    });
  });

  const user = await prisma.user.findUniqueOrThrow({
    where: { id: params.userId },
    include: {
      employee: {
        include: {
          role: {
            include: {
              rolePermissions: { include: { permission: true } },
            },
          },
        },
      },
    },
  });

  const emp = user.employee!;
  return {
    token: rawToken,
    expiresAt: expiresAt.toISOString(),
    terminalId,
    user: {
      id: user.id,
      username: user.username,
    },
    employee: {
      id: emp.id,
      employeeCode: emp.employeeCode,
      fullName: emp.fullName,
      phone: emp.phone,
      email: emp.email,
      role: {
        id: emp.role.id,
        code: emp.role.code,
        name: emp.role.name,
        maxDiscountPercent: Number(emp.role.maxDiscountPercent),
      },
    },
    permissions: emp.role.rolePermissions.map((rp) => rp.permission.code),
  };
}

export async function authRoutes(app: FastifyInstance) {
  app.post('/api/v1/auth/login', async (request, reply) => {
    const parsed = LoginRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new BadRequestError('Invalid login payload', parsed.error.flatten());
    }

    const { username, password, terminalCode } = parsed.data;
    const user = await prisma.user.findUnique({
      where: { username },
      include: { employee: true },
    });

    if (
      !user ||
      !user.isActive ||
      !user.employee ||
      !user.employee.isActive ||
      user.employee.deletedAt !== null
    ) {
      await recordAuditLog(prisma, {
        action: 'AUTH_LOGIN_FAILED',
        entityType: 'User',
        afterJson: { username, reason: 'UNKNOWN_OR_INACTIVE' },
        ipAddress: request.ip,
      });
      throw new UnauthorizedError('Invalid username or password');
    }

    const ok = await verifySecret(password, user.passwordHash);
    if (!ok) {
      await recordAuditLog(prisma, {
        actorEmployeeId: user.employee.id,
        action: 'AUTH_LOGIN_FAILED',
        entityType: 'User',
        entityId: user.id,
        afterJson: { username, reason: 'BAD_PASSWORD' },
        ipAddress: request.ip,
      });
      throw new UnauthorizedError('Invalid username or password');
    }

    const sessionPayload = await issueUserSession({
      userId: user.id,
      employeeId: user.employee.id,
      terminalCode,
      ipAddress: request.ip,
      auditAction: 'AUTH_LOGIN',
    });

    return reply.send(sessionPayload);
  });

  app.post('/api/v1/auth/pin-login', async (request, reply) => {
    const parsed = PinLoginRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new BadRequestError('Invalid PIN payload', parsed.error.flatten());
    }

    const { pin, terminalCode } = parsed.data;
    const candidates = await prisma.user.findMany({
      where: {
        isActive: true,
        pinHash: { not: null },
        employee: { isActive: true, deletedAt: null },
      },
      include: { employee: true },
    });

    let matchedUser: (typeof candidates)[number] | null = null;
    for (const c of candidates) {
      if (await verifySecret(pin, c.pinHash)) {
        matchedUser = c;
        break;
      }
    }

    if (!matchedUser || !matchedUser.employee) {
      await recordAuditLog(prisma, {
        action: 'AUTH_PIN_FAILED',
        entityType: 'User',
        ipAddress: request.ip,
      });
      throw new UnauthorizedError('Invalid staff PIN');
    }

    const sessionPayload = await issueUserSession({
      userId: matchedUser.id,
      employeeId: matchedUser.employee.id,
      terminalCode,
      ipAddress: request.ip,
      auditAction: 'AUTH_PIN_LOGIN',
    });

    return reply.send(sessionPayload);
  });

  app.post('/api/v1/auth/logout', { preHandler: [authenticate] }, async (request, reply) => {
    const auth = request.auth!;
    await prisma.$transaction(async (tx) => {
      await tx.userSession.update({
        where: { id: auth.sessionId },
        data: { revokedAt: new Date() },
      });
      await recordAuditLog(tx, {
        actorEmployeeId: auth.employeeId,
        terminalId: auth.terminalId,
        action: 'AUTH_LOGOUT',
        entityType: 'UserSession',
        entityId: auth.sessionId,
        ipAddress: request.ip,
      });
    });

    return reply.send({ ok: true });
  });

  app.get('/api/v1/auth/me', { preHandler: [authenticate] }, async (request, reply) => {
    const auth = request.auth!;
    return reply.send({
      user: { id: auth.userId, username: auth.username },
      employee: {
        id: auth.employeeId,
        employeeCode: auth.employeeCode,
        fullName: auth.fullName,
        role: {
          id: auth.roleId,
          code: auth.roleCode,
          name: auth.roleName,
          maxDiscountPercent: auth.maxDiscountPercent,
        },
      },
      terminalId: auth.terminalId,
      terminalCode: auth.terminalCode,
      permissions: Array.from(auth.permissions),
    });
  });

  app.get(
    '/api/v1/auth/terminals',
    { preHandler: [authenticate, requireAnyPermission('settings:view', 'settings:manage_terminals')] },
    async (_request, reply) => {
      const terminals = await prisma.terminal.findMany({
        orderBy: [{ isActive: 'desc' }, { createdAt: 'asc' }],
      });
      const online = wsHub.getPresenceSnapshot();
      const onlineByCode = new Set(online.map((o) => o.terminalCode).filter(Boolean));

      return reply.send({
        terminals: terminals.map((t) => ({
          id: t.id,
          terminalCode: t.terminalCode,
          name: t.name,
          terminalType: t.terminalType,
          mode: t.mode,
          ipAddress: t.ipAddress,
          lastSeenAt: t.lastSeenAt,
          isActive: t.isActive,
          isOnline: onlineByCode.has(t.terminalCode),
          createdAt: t.createdAt,
        })),
        liveConnections: online,
      });
    }
  );

  app.post(
    '/api/v1/auth/terminals/register',
    { preHandler: [authenticate, requirePermission('settings:manage_terminals')] },
    async (request, reply) => {
      const parsed = RegisterTerminalSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new BadRequestError('Invalid terminal registration payload', parsed.error.flatten());
      }

      const { terminalCode, name, terminalType, mode } = parsed.data;
      const existing = await prisma.terminal.findUnique({ where: { terminalCode } });
      if (existing) {
        throw new ConflictError(`Terminal code "${terminalCode}" is already registered`);
      }

      const terminalSecret = generateOpaqueToken(24);
      const tokenHash = await hashSecret(terminalSecret);

      const terminal = await prisma.$transaction(async (tx) => {
        const created = await tx.terminal.create({
          data: {
            terminalCode,
            name,
            terminalType,
            mode,
            tokenHash,
            ipAddress: request.ip,
          },
        });
        await recordAuditLog(tx, {
          actorEmployeeId: request.auth!.employeeId,
          terminalId: request.auth!.terminalId,
          action: 'TERMINAL_REGISTERED',
          entityType: 'Terminal',
          entityId: created.id,
          afterJson: { terminalCode, name, terminalType, mode },
          ipAddress: request.ip,
        });
        return created;
      });

      return reply.status(201).send({
        terminal: {
          id: terminal.id,
          terminalCode: terminal.terminalCode,
          name: terminal.name,
          terminalType: terminal.terminalType,
          mode: terminal.mode,
          isActive: terminal.isActive,
        },
        terminalSecret,
      });
    }
  );

  app.delete(
    '/api/v1/auth/terminals/:id',
    { preHandler: [authenticate, requirePermission('settings:manage_terminals')] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const existing = await prisma.terminal.findUnique({ where: { id } });
      if (!existing) throw new NotFoundError('Terminal not found');

      await prisma.$transaction(async (tx) => {
        await tx.terminal.update({ where: { id }, data: { isActive: false } });
        await tx.userSession.updateMany({
          where: { terminalId: id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        await recordAuditLog(tx, {
          actorEmployeeId: request.auth!.employeeId,
          terminalId: request.auth!.terminalId,
          action: 'TERMINAL_DEACTIVATED',
          entityType: 'Terminal',
          entityId: id,
          afterJson: { terminalCode: existing.terminalCode },
          ipAddress: request.ip,
        });
      });

      return reply.send({ ok: true });
    }
  );
}

