import type { FastifyInstance } from 'fastify';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { prisma } from '../../db/prisma.js';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import { wsHub } from '../../realtime/wsHub.js';
import { BadRequestError, NotFoundError } from '../../utils/AppError.js';
import { recordAuditLog } from '../audit/audit.service.js';

const execFileAsync = promisify(execFile);

const RestoreSchema = z.object({
  fileName: z.string().min(4).max(160),
  confirmPhrase: z.literal('RESTORE DATABASE'),
});

function resolveBackupDir(): string {
  return path.resolve(process.cwd(), env.BACKUP_DIR);
}

function resolvePgBinary(tool: 'pg_dump' | 'pg_restore'): string {
  const exe = process.platform === 'win32' ? `${tool}.exe` : tool;
  return path.join(env.PG_BIN_DIR, exe);
}

export async function backupRoutes(app: FastifyInstance) {
  app.get(
    '/api/v1/backups',
    { preHandler: [authenticate, requirePermission('backup:view')] },
    async (_request, reply) => {
      const backupDir = resolveBackupDir();
      await fs.mkdir(backupDir, { recursive: true });

      const logs = await prisma.databaseBackupLog.findMany({
        include: {
          triggeredByEmployee: { select: { id: true, employeeCode: true, fullName: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 50,
      });

      const dirEntries = await fs.readdir(backupDir, { withFileTypes: true });
      const files = await Promise.all(
        dirEntries
          .filter((e) => e.isFile() && e.name.endsWith('.dump'))
          .map(async (e) => {
            const fullPath = path.join(backupDir, e.name);
            const stat = await fs.stat(fullPath);
            return {
              fileName: e.name,
              sizeBytes: stat.size,
              modifiedAt: stat.mtime.toISOString(),
            };
          })
      );

      files.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));

      return reply.send({
        backupDir,
        files,
        logs: logs.map((l) => ({
          ...l,
          sizeBytes: Number(l.sizeBytes),
        })),
      });
    }
  );

  app.post(
    '/api/v1/backups',
    { preHandler: [authenticate, requirePermission('backup:create')] },
    async (request, reply) => {
      const backupDir = resolveBackupDir();
      await fs.mkdir(backupDir, { recursive: true });

      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const fileName = `sfs-rms-${stamp}.dump`;
      const targetPath = path.join(backupDir, fileName);
      const pgDump = resolvePgBinary('pg_dump');

      try {
        await execFileAsync(pgDump, [
          '--format=custom',
          '--no-owner',
          '--no-privileges',
          '-f',
          targetPath,
          env.DATABASE_URL,
        ]);

        const stat = await fs.stat(targetPath);
        const logRow = await prisma.$transaction(async (tx) => {
          const row = await tx.databaseBackupLog.create({
            data: {
              fileName,
              filePath: targetPath,
              sizeBytes: BigInt(stat.size),
              actionType: 'BACKUP',
              status: 'SUCCESS',
              triggeredByEmployeeId: request.auth!.employeeId,
            },
          });
          await recordAuditLog(tx, {
            actorEmployeeId: request.auth!.employeeId,
            terminalId: request.auth!.terminalId,
            action: 'DATABASE_BACKUP_CREATED',
            entityType: 'DatabaseBackupLog',
            entityId: row.id,
            afterJson: { fileName, sizeBytes: stat.size },
            ipAddress: request.ip,
          });
          return row;
        });

        wsHub.broadcast('backup:completed', { fileName, sizeBytes: stat.size });
        return reply.status(201).send({
          backup: { ...logRow, sizeBytes: Number(logRow.sizeBytes) },
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'pg_dump execution failed';
        await prisma.databaseBackupLog.create({
          data: {
            fileName,
            filePath: targetPath,
            sizeBytes: BigInt(0),
            actionType: 'BACKUP',
            status: 'FAILED',
            notes: message.slice(0, 290),
            triggeredByEmployeeId: request.auth!.employeeId,
          },
        });
        throw new BadRequestError(`Database backup failed: ${message}`);
      }
    }
  );

  app.post(
    '/api/v1/backups/restore',
    { preHandler: [authenticate, requirePermission('backup:restore')] },
    async (request, reply) => {
      const parsed = RestoreSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new BadRequestError(
          'Provide a valid backup filename and confirmPhrase="RESTORE DATABASE"',
          parsed.error.flatten()
        );
      }

      const backupDir = resolveBackupDir();
      const safeName = path.basename(parsed.data.fileName);
      if (safeName !== parsed.data.fileName || !safeName.endsWith('.dump')) {
        throw new BadRequestError('Invalid backup filename');
      }

      const targetPath = path.join(backupDir, safeName);
      try {
        await fs.access(targetPath);
      } catch {
        throw new NotFoundError(`Backup file "${safeName}" not found`);
      }

      const pgRestore = resolvePgBinary('pg_restore');
      try {
        await execFileAsync(pgRestore, [
          '--clean',
          '--if-exists',
          '--no-owner',
          '--no-privileges',
          '-d',
          env.DATABASE_URL,
          targetPath,
        ]);

        const stat = await fs.stat(targetPath);
        await prisma.$transaction(async (tx) => {
          await tx.databaseBackupLog.create({
            data: {
              fileName: safeName,
              filePath: targetPath,
              sizeBytes: BigInt(stat.size),
              actionType: 'RESTORE',
              status: 'SUCCESS',
              triggeredByEmployeeId: request.auth!.employeeId,
            },
          });
          await recordAuditLog(tx, {
            actorEmployeeId: request.auth!.employeeId,
            terminalId: request.auth!.terminalId,
            action: 'DATABASE_RESTORED',
            entityType: 'DatabaseBackupLog',
            afterJson: { fileName: safeName },
            ipAddress: request.ip,
          });
        });

        return reply.send({ ok: true, restoredFile: safeName });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'pg_restore execution failed';
        throw new BadRequestError(`Database restore failed: ${message}`);
      }
    }
  );
}

