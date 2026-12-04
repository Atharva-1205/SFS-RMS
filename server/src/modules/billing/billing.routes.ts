import type { FastifyInstance } from 'fastify';
import { GenerateSessionBillSchema, SettleInvoiceSchema } from '@sfs-rms/shared';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import { BadRequestError } from '../../utils/AppError.js';
import {
  generateConsolidatedSessionBill,
  generateOrderBill,
  recordInvoicePayment,
} from './billing.service.js';

export async function billingRoutes(app: FastifyInstance) {
  app.post(
    '/api/v1/sessions/:id/bill',
    { preHandler: [authenticate, requirePermission('billing:generate_bill')] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const parsed = GenerateSessionBillSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new BadRequestError('Invalid bill payload', parsed.error.flatten());
      }
      const invoice = await generateConsolidatedSessionBill({
        sessionId: id,
        ...parsed.data,
        actorEmployeeId: request.auth!.employeeId,
        terminalId: request.auth!.terminalId,
        ipAddress: request.ip,
      });
      return reply.status(201).send({ invoice });
    }
  );

  app.post(
    '/api/v1/orders/:id/bill',
    { preHandler: [authenticate, requirePermission('billing:generate_bill')] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const parsed = GenerateSessionBillSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new BadRequestError('Invalid order bill payload', parsed.error.flatten());
      }
      const invoice = await generateOrderBill({
        orderId: id,
        ...parsed.data,
        actorEmployeeId: request.auth!.employeeId,
        terminalId: request.auth!.terminalId,
        ipAddress: request.ip,
      });
      return reply.status(201).send({ invoice });
    }
  );

  app.post(
    '/api/v1/invoices/:id/payments',
    { preHandler: [authenticate, requirePermission('billing:accept_payment')] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const parsed = SettleInvoiceSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new BadRequestError('Invalid payment payload', parsed.error.flatten());
      }
      const outcome = await recordInvoicePayment({
        invoiceId: id,
        idempotencyKey: parsed.data.idempotencyKey,
        method: parsed.data.method,
        amount: parsed.data.amount,
        referenceNo: parsed.data.referenceNo,
        actorEmployeeId: request.auth!.employeeId,
        terminalId: request.auth!.terminalId,
        ipAddress: request.ip,
      });
      return reply.status(outcome.idempotentReplay ? 200 : 201).send(outcome);
    }
  );
}

