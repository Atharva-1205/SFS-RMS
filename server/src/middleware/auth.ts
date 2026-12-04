import type { FastifyReply, FastifyRequest } from 'fastify';
import type { PermissionCode } from '@sfs-rms/shared';
import { prisma } from '../db/prisma.js';
import { env } from '../config/env.js';
import { hashToken } from '../utils/password.js';
import { ForbiddenError, UnauthorizedError } from '../utils/AppError.js';

export interface AuthContext {
  sessionId: string;
  userId: string;
  employeeId: string;
  employeeCode: string;
  username: string;
  fullName: string;
  roleId: string;
  roleCode: string;
  roleName: string;
  maxDiscountPercent: number;
  terminalId: string | null;
  terminalCode: string | null;
  permissions: Set<string>;
}

declare module 'fastify' {
  interface FastifyRequest {
    auth?: AuthContext;
  }
}

export async function resolveSessionFromToken(rawToken: string): Promise<AuthContext | null> {
  const tokenHash = hashToken(rawToken, env.SESSION_PEPPER);
  const now = new Date();

  const session = await prisma.userSession.findUnique({
    where: { tokenHash },
    include: {
      terminal: true,
      user: {
        include: {
          employee: {
            include: {
              role: {
                include: {
                  rolePermissions: {
                    include: { permission: true },
                  },
                },
              },
            },
          },
        },
      },
    },
  });

  if (!session) return null;
  if (session.revokedAt !== null || session.expiresAt <= now) return null;
  if (!session.user.isActive) return null;

  const employee = session.user.employee;
  if (!employee || !employee.isActive || employee.deletedAt !== null) return null;

  const permissionSet = new Set<string>(
    employee.role.rolePermissions.map((rp) => rp.permission.code)
  );

  return {
    sessionId: session.id,
    userId: session.userId,
    employeeId: employee.id,
    employeeCode: employee.employeeCode,
    username: session.user.username,
    fullName: employee.fullName,
    roleId: employee.role.id,
    roleCode: employee.role.code,
    roleName: employee.role.name,
    maxDiscountPercent: Number(employee.role.maxDiscountPercent),
    terminalId: session.terminalId ?? null,
    terminalCode: session.terminal?.terminalCode ?? null,
    permissions: permissionSet,
  };
}

export async function authenticate(request: FastifyRequest, _reply: FastifyReply) {
  const header = request.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    throw new UnauthorizedError('Missing or malformed authorization bearer token');
  }

  const rawToken = header.slice('Bearer '.length).trim();
  if (!rawToken) {
    throw new UnauthorizedError('Empty bearer token');
  }

  const auth = await resolveSessionFromToken(rawToken);
  if (!auth) {
    throw new UnauthorizedError('Session is invalid or has expired');
  }

  request.auth = auth;
}

export function requirePermission(...requiredCodes: PermissionCode[]) {
  return async (request: FastifyRequest, _reply: FastifyReply) => {
    if (!request.auth) {
      throw new UnauthorizedError('Authentication required');
    }
    const missing = requiredCodes.filter((code) => !request.auth!.permissions.has(code));
    if (missing.length > 0) {
      throw new ForbiddenError(`Missing required permission: ${missing.join(', ')}`);
    }
  };
}

export function requireAnyPermission(...allowedCodes: PermissionCode[]) {
  return async (request: FastifyRequest, _reply: FastifyReply) => {
    if (!request.auth) {
      throw new UnauthorizedError('Authentication required');
    }
    const granted = allowedCodes.some((code) => request.auth!.permissions.has(code));
    if (!granted) {
      throw new ForbiddenError(
        `Requires one of permissions: ${allowedCodes.join(', ')}`
      );
    }
  };
}

