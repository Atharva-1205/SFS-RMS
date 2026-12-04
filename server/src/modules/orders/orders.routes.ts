import type { FastifyInstance } from 'fastify';
import {
  AddOrderItemsSchema,
  ApplyDiscountSchema,
  CancelOrderItemSchema,
  CancelOrderSchema,
  CreateOrderSchema,
} from '@sfs-rms/shared';
import { authenticate, requireAnyPermission, requirePermission } from '../../middleware/auth.js';
import { BadRequestError } from '../../utils/AppError.js';
import {
  addItemsToExistingOrder,
  applyDiscountToOrder,
  cancelEntireOrder,
  cancelOrderItem,
  createOrderWorkflow,
  listOrders,
  sendOrderToKitchen,
} from './orders.service.js';

export async function ordersRoutes(app: FastifyInstance) {
  app.get(
    '/api/v1/orders',
    { preHandler: [authenticate, requireAnyPermission('orders:view', 'pos:access', 'kitchen:view')] },
    async (request, reply) => {
      const q = request.query as {
        status?: string;
        orderType?: string;
        source?: string;
        sessionId?: string;
        limit?: string;
      };
      const orders = await listOrders({
        status: q.status,
        orderType: q.orderType,
        source: q.source,
        sessionId: q.sessionId,
        limit: q.limit ? Number(q.limit) : undefined,
      });
      return reply.send({ orders });
    }
  );

  app.post(
    '/api/v1/orders',
    { preHandler: [authenticate, requirePermission('orders:create')] },
    async (request, reply) => {
      const parsed = CreateOrderSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new BadRequestError('Invalid order payload', parsed.error.flatten());
      }
      const outcome = await createOrderWorkflow({
        ...parsed.data,
        actorEmployeeId: request.auth!.employeeId,
        source: 'STAFF_POS',
        terminalId: request.auth!.terminalId,
        ipAddress: request.ip,
      });
      return reply.status(201).send(outcome);
    }
  );

  app.post(
    '/api/v1/orders/:id/items',
    { preHandler: [authenticate, requirePermission('orders:modify')] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const parsed = AddOrderItemsSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new BadRequestError('Invalid add-items payload', parsed.error.flatten());
      }
      const outcome = await addItemsToExistingOrder({
        orderId: id,
        items: parsed.data.items,
        priority: parsed.data.priority,
        submitToKitchen: parsed.data.submitToKitchen,
        actorEmployeeId: request.auth!.employeeId,
        terminalId: request.auth!.terminalId,
        ipAddress: request.ip,
      });
      return reply.send(outcome);
    }
  );

  app.post(
    '/api/v1/orders/:id/kot',
    { preHandler: [authenticate, requireAnyPermission('orders:create', 'orders:modify')] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = (request.body as { priority?: 'NORMAL' | 'RUSH' }) || {};
      const outcome = await sendOrderToKitchen({
        orderId: id,
        priority: body.priority === 'RUSH' ? 'RUSH' : 'NORMAL',
        actorEmployeeId: request.auth!.employeeId,
        terminalId: request.auth!.terminalId,
        ipAddress: request.ip,
      });
      return reply.send(outcome);
    }
  );

  app.post(
    '/api/v1/orders/:id/items/:itemId/cancel',
    { preHandler: [authenticate, requirePermission('orders:cancel_item')] },
    async (request, reply) => {
      const { id, itemId } = request.params as { id: string; itemId: string };
      const parsed = CancelOrderItemSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new BadRequestError('Cancellation reason required', parsed.error.flatten());
      }
      const order = await cancelOrderItem({
        orderId: id,
        orderItemId: itemId,
        cancelQuantity: parsed.data.cancelQuantity,
        reason: parsed.data.reason,
        actorEmployeeId: request.auth!.employeeId,
        terminalId: request.auth!.terminalId,
        ipAddress: request.ip,
      });
      return reply.send({ order });
    }
  );

  app.post(
    '/api/v1/orders/:id/cancel',
    { preHandler: [authenticate, requirePermission('orders:cancel_order')] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const parsed = CancelOrderSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new BadRequestError('Cancellation reason required', parsed.error.flatten());
      }
      const order = await cancelEntireOrder({
        orderId: id,
        reason: parsed.data.reason,
        actorEmployeeId: request.auth!.employeeId,
        terminalId: request.auth!.terminalId,
        ipAddress: request.ip,
      });
      return reply.send({ order });
    }
  );

  app.post(
    '/api/v1/orders/:id/discount',
    { preHandler: [authenticate, requirePermission('orders:apply_discount')] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const parsed = ApplyDiscountSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new BadRequestError('Invalid discount payload', parsed.error.flatten());
      }
      const order = await applyDiscountToOrder({
        orderId: id,
        ...parsed.data,
        maxDiscountPercent: request.auth!.maxDiscountPercent,
        actorEmployeeId: request.auth!.employeeId,
        terminalId: request.auth!.terminalId,
        ipAddress: request.ip,
      });
      return reply.send({ order });
    }
  );
}

