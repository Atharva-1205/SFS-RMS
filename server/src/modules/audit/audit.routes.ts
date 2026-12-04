import type { FastifyInstance } from 'fastify';
import { prisma } from '../../db/prisma.js';
import { authenticate, requirePermission } from '../../middleware/auth.js';

export async function auditRoutes(app: FastifyInstance) {
  app.get(
    '/api/v1/audit-logs',
    { preHandler: [authenticate, requirePermission('audit:view')] },
    async (request, reply) => {
      const q = request.query as {
        action?: string;
        entityType?: string;
        actorEmployeeId?: string;
        page?: string;
        limit?: string;
      };

      const page = Math.max(1, Number(q.page) || 1);
      const limit = Math.min(100, Math.max(10, Number(q.limit) || 25));
      const skip = (page - 1) * limit;

      const where = {
        ...(q.action ? { action: { contains: q.action, mode: 'insensitive' as const } } : {}),
        ...(q.entityType ? { entityType: q.entityType } : {}),
        ...(q.actorEmployeeId ? { actorEmployeeId: q.actorEmployeeId } : {}),
      };

      const [total, logs] = await Promise.all([
        prisma.auditLog.count({ where }),
        prisma.auditLog.findMany({
          where,
          include: {
            actorEmployee: { select: { id: true, employeeCode: true, fullName: true } },
            terminal: { select: { id: true, terminalCode: true, name: true } },
          },
          orderBy: { createdAt: 'desc' },
          skip,
          take: limit,
        }),
      ]);

      return reply.send({
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
        logs,
      });
    }
  );
}

