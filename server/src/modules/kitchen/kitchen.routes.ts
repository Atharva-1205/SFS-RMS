import type { FastifyInstance } from 'fastify';
import { KotItemStatusActionSchema, KotStatusActionSchema } from '@sfs-rms/shared';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import { BadRequestError, ForbiddenError } from '../../utils/AppError.js';
import { listKitchenTickets, updateKotItemStatus, updateKotStatus } from './kitchen.service.js';

export async function kitchenRoutes(app: FastifyInstance) {
  app.get(
    '/api/v1/kitchen/kots',
    { preHandler: [authenticate, requirePermission('kitchen:view')] },
    async (request, reply) => {
      const q = request.query as {
        stationId?: string;
        bucket?: string;
        orderType?: string;
      };
      const data = await listKitchenTickets({
        stationId: q.stationId,
        bucket: q.bucket,
        orderType: q.orderType,
      });
      return reply.send(data);
    }
  );

  app.patch(
    '/api/v1/kitchen/kots/:id/status',
    { preHandler: [authenticate] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const parsed = KotStatusActionSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new BadRequestError('Invalid KOT status action', parsed.error.flatten());
      }

      const perms = request.auth!.permissions;
      const target = parsed.data.status;
      const reqPerm =
        target === 'SERVED'
          ? 'kitchen:serve'
          : target === 'READY'
          ? 'kitchen:mark_ready'
          : 'kitchen:update_status';
      if (!perms.has(reqPerm)) {
        throw new ForbiddenError(`Missing permission "${reqPerm}" for KOT status ${target}`);
      }

      const kot = await updateKotStatus({
        kotId: id,
        nextStatus: target,
        actorEmployeeId: request.auth!.employeeId,
        terminalId: request.auth!.terminalId,
        ipAddress: request.ip,
      });
      return reply.send({ kot });
    }
  );

  app.patch(
    '/api/v1/kitchen/kot-items/:id/status',
    { preHandler: [authenticate] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const parsed = KotItemStatusActionSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new BadRequestError('Invalid KOT item status action', parsed.error.flatten());
      }

      const perms = request.auth!.permissions;
      const target = parsed.data.status;
      const reqPerm =
        target === 'SERVED'
          ? 'kitchen:serve'
          : target === 'READY'
          ? 'kitchen:mark_ready'
          : 'kitchen:update_status';
      if (!perms.has(reqPerm)) {
        throw new ForbiddenError(`Missing permission "${reqPerm}" for item status ${target}`);
      }

      const result = await updateKotItemStatus({
        kotItemId: id,
        nextStatus: target,
        actorEmployeeId: request.auth!.employeeId,
        terminalId: request.auth!.terminalId,
        ipAddress: request.ip,
      });
      return reply.send(result);
    }
  );
}

