import type { FastifyInstance } from 'fastify';
import {
  CreateFloorSchema,
  CreateTableSchema,
  MergeTablesSchema,
  OpenTableSessionSchema,
  ReopenSessionSchema,
  SplitTableSchema,
  TransferSessionSchema,
  UpdateSessionGuestsSchema,
  UpdateTableSchema,
  UpdateTableStatusSchema,
} from '@sfs-rms/shared';
import { authenticate, requireAnyPermission, requirePermission } from '../../middleware/auth.js';
import { BadRequestError } from '../../utils/AppError.js';
import {
  closeTableSession,
  createFloor,
  createTable,
  getFloorPlanSnapshot,
  getSessionDetail,
  listTableSessions,
  mergeTablesIntoSession,
  openTableSession,
  reopenTableSession,
  splitMergedTable,
  transferSession,
  updateSessionGuests,
  updateTable,
  updateTableStatus,
} from './tables.service.js';

export async function tablesRoutes(app: FastifyInstance) {
  app.get(
    '/api/v1/tables',
    { preHandler: [authenticate, requireAnyPermission('tables:view', 'sessions:view', 'pos:access')] },
    async (_request, reply) => {
      const data = await getFloorPlanSnapshot();
      return reply.send(data);
    }
  );

  app.post(
    '/api/v1/floors',
    { preHandler: [authenticate, requirePermission('tables:manage')] },
    async (request, reply) => {
      const parsed = CreateFloorSchema.safeParse(request.body);
      if (!parsed.success) throw new BadRequestError('Invalid floor payload', parsed.error.flatten());
      const floor = await createFloor({
        ...parsed.data,
        actorEmployeeId: request.auth!.employeeId,
        terminalId: request.auth!.terminalId,
        ipAddress: request.ip,
      });
      return reply.status(201).send({ floor });
    }
  );

  app.post(
    '/api/v1/tables',
    { preHandler: [authenticate, requirePermission('tables:manage')] },
    async (request, reply) => {
      const parsed = CreateTableSchema.safeParse(request.body);
      if (!parsed.success) throw new BadRequestError('Invalid table payload', parsed.error.flatten());
      const table = await createTable({
        ...parsed.data,
        actorEmployeeId: request.auth!.employeeId,
        terminalId: request.auth!.terminalId,
        ipAddress: request.ip,
      });
      return reply.status(201).send({ table });
    }
  );

  app.patch(
    '/api/v1/tables/:id',
    { preHandler: [authenticate, requirePermission('tables:manage')] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const parsed = UpdateTableSchema.safeParse(request.body);
      if (!parsed.success) throw new BadRequestError('Invalid table update', parsed.error.flatten());
      const table = await updateTable({
        tableId: id,
        ...parsed.data,
        actorEmployeeId: request.auth!.employeeId,
        terminalId: request.auth!.terminalId,
        ipAddress: request.ip,
      });
      return reply.send({ table });
    }
  );

  app.patch(
    '/api/v1/tables/:id/status',
    { preHandler: [authenticate, requireAnyPermission('tables:manage', 'sessions:open', 'sessions:close')] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const parsed = UpdateTableStatusSchema.safeParse(request.body);
      if (!parsed.success) throw new BadRequestError('Invalid status payload', parsed.error.flatten());
      const table = await updateTableStatus({
        tableId: id,
        status: parsed.data.status,
        reason: parsed.data.reason,
        actorEmployeeId: request.auth!.employeeId,
        terminalId: request.auth!.terminalId,
        ipAddress: request.ip,
      });
      return reply.send({ table });
    }
  );

  // Dining Session Lifecycle
  app.get(
    '/api/v1/sessions',
    { preHandler: [authenticate, requireAnyPermission('sessions:view', 'tables:view', 'orders:view', 'billing:view', 'pos:access')] },
    async (request, reply) => {
      const q = request.query as { status?: 'ACTIVE' | 'CLOSED' | 'ALL'; limit?: string };
      const sessions = await listTableSessions({
        status: q.status === 'ACTIVE' || q.status === 'CLOSED' || q.status === 'ALL' ? q.status : 'ALL',
        limit: q.limit ? Number(q.limit) : undefined,
      });
      return reply.send({ sessions });
    }
  );

  app.post(
    '/api/v1/sessions',
    { preHandler: [authenticate, requirePermission('sessions:open')] },
    async (request, reply) => {
      const parsed = OpenTableSessionSchema.safeParse(request.body);
      if (!parsed.success) throw new BadRequestError('Invalid session payload', parsed.error.flatten());
      const session = await openTableSession({
        ...parsed.data,
        actorEmployeeId: request.auth!.employeeId,
        source: 'STAFF_POS',
        terminalId: request.auth!.terminalId,
        ipAddress: request.ip,
      });
      return reply.status(201).send({ session });
    }
  );

  app.get(
    '/api/v1/sessions/:id',
    { preHandler: [authenticate, requireAnyPermission('sessions:view', 'orders:view', 'billing:view', 'pos:access')] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const session = await getSessionDetail(id);
      return reply.send({ session });
    }
  );

  app.patch(
    '/api/v1/sessions/:id/guests',
    { preHandler: [authenticate, requireAnyPermission('sessions:open', 'sessions:modify', 'orders:create')] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const parsed = UpdateSessionGuestsSchema.safeParse(request.body);
      if (!parsed.success) throw new BadRequestError('Invalid guest update payload', parsed.error.flatten());
      const session = await updateSessionGuests({
        sessionId: id,
        ...parsed.data,
        actorEmployeeId: request.auth!.employeeId,
        terminalId: request.auth!.terminalId,
        ipAddress: request.ip,
      });
      return reply.send({ session });
    }
  );

  app.post(
    '/api/v1/sessions/:id/transfer',
    { preHandler: [authenticate, requirePermission('sessions:modify')] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const parsed = TransferSessionSchema.safeParse(request.body);
      if (!parsed.success) throw new BadRequestError('Invalid transfer payload', parsed.error.flatten());
      const session = await transferSession({
        sessionId: id,
        ...parsed.data,
        actorEmployeeId: request.auth!.employeeId,
        terminalId: request.auth!.terminalId,
        ipAddress: request.ip,
      });
      return reply.send({ session });
    }
  );

  app.post(
    '/api/v1/sessions/:id/merge',
    { preHandler: [authenticate, requirePermission('sessions:modify')] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const parsed = MergeTablesSchema.safeParse(request.body);
      if (!parsed.success) throw new BadRequestError('Invalid merge payload', parsed.error.flatten());
      const session = await mergeTablesIntoSession({
        sessionId: id,
        secondaryTableIds: parsed.data.secondaryTableIds,
        actorEmployeeId: request.auth!.employeeId,
        terminalId: request.auth!.terminalId,
        ipAddress: request.ip,
      });
      return reply.send({ session });
    }
  );

  app.post(
    '/api/v1/sessions/:id/split-table',
    { preHandler: [authenticate, requirePermission('sessions:modify')] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const parsed = SplitTableSchema.safeParse(request.body);
      if (!parsed.success) throw new BadRequestError('Invalid split payload', parsed.error.flatten());
      const session = await splitMergedTable({
        sessionId: id,
        tableId: parsed.data.tableId,
        actorEmployeeId: request.auth!.employeeId,
        terminalId: request.auth!.terminalId,
        ipAddress: request.ip,
      });
      return reply.send({ session });
    }
  );

  app.post(
    '/api/v1/sessions/:id/close',
    { preHandler: [authenticate, requirePermission('sessions:close')] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const session = await closeTableSession({
        sessionId: id,
        actorEmployeeId: request.auth!.employeeId,
        terminalId: request.auth!.terminalId,
        ipAddress: request.ip,
      });
      return reply.send({ session });
    }
  );

  app.post(
    '/api/v1/sessions/:id/reopen',
    { preHandler: [authenticate, requirePermission('sessions:reopen')] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const parsed = ReopenSessionSchema.safeParse(request.body);
      if (!parsed.success) throw new BadRequestError('Reopen reason is required', parsed.error.flatten());
      const session = await reopenTableSession({
        sessionId: id,
        reason: parsed.data.reason,
        actorEmployeeId: request.auth!.employeeId,
        terminalId: request.auth!.terminalId,
        ipAddress: request.ip,
      });
      return reply.send({ session });
    }
  );
}

