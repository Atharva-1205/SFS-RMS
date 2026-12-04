import { Prisma } from '@prisma/client';
import { prisma } from '../../db/prisma.js';

export interface AuditLogInput {
  actorEmployeeId?: string | null;
  terminalId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  reason?: string | null;
  beforeJson?: unknown;
  afterJson?: unknown;
  ipAddress?: string | null;
}

type DbClient = Prisma.TransactionClient | typeof prisma;

export async function recordAuditLog(db: DbClient, input: AuditLogInput) {
  return db.auditLog.create({
    data: {
      actorEmployeeId: input.actorEmployeeId ?? null,
      terminalId: input.terminalId ?? null,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      reason: input.reason ?? null,
      beforeJson:
        input.beforeJson === undefined
          ? Prisma.JsonNull
          : (input.beforeJson as Prisma.InputJsonValue),
      afterJson:
        input.afterJson === undefined
          ? Prisma.JsonNull
          : (input.afterJson as Prisma.InputJsonValue),
      ipAddress: input.ipAddress ?? null,
    },
  });
}

