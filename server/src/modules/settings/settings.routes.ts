import type { FastifyInstance } from 'fastify';
import { Prisma } from '@prisma/client';
import {
  CreateTaxConfigSchema,
  UpdateRestaurantSettingsSchema,
  UpdateTaxConfigSchema,
} from '@sfs-rms/shared';
import { prisma } from '../../db/prisma.js';
import { env } from '../../config/env.js';
import { authenticate, requireAnyPermission, requirePermission } from '../../middleware/auth.js';
import { recordAuditLog } from '../audit/audit.service.js';
import { wsHub } from '../../realtime/wsHub.js';
import { getLanEndpoints } from '../../utils/network.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/AppError.js';

export async function settingsRoutes(app: FastifyInstance) {
  // Public connectivity + health probe for Mode A / Mode B terminal pairing & reconnect
  app.get('/api/v1/settings/health', async (_request, reply) => {
    let dbOk = false;
    let restaurantName = 'SEA.FIRE.SALT.';
    let deploymentMode: string = env.DEPLOYMENT_MODE;
    let allowLanTerminals = false;

    try {
      await prisma.$queryRaw`SELECT 1`;
      dbOk = true;
      const setting = await prisma.restaurantSetting.findUnique({
        where: { singletonKey: 'DEFAULT' },
      });
      if (setting) {
        restaurantName = setting.restaurantName;
        deploymentMode = setting.deploymentMode;
        allowLanTerminals = setting.allowLanTerminals;
      }
    } catch {
      dbOk = false;
    }

    return reply.status(dbOk ? 200 : 503).send({
      status: dbOk ? 'ok' : 'degraded',
      database: dbOk ? 'connected' : 'unreachable',
      restaurantName,
      deploymentMode,
      allowLanTerminals,
      port: env.SERVER_PORT,
      lanEndpoints: getLanEndpoints(env.SERVER_PORT),
      connectedWsClients: wsHub.getConnectedCount(),
      serverTime: new Date().toISOString(),
    });
  });

  app.get(
    '/api/v1/settings',
    { preHandler: [authenticate, requirePermission('settings:view')] },
    async (_request, reply) => {
      const settings = await prisma.restaurantSetting.findUnique({
        where: { singletonKey: 'DEFAULT' },
        include: { defaultTaxConfig: true },
      });
      if (!settings) throw new NotFoundError('Restaurant settings have not been initialized');

      return reply.send({
        settings,
        lanEndpoints: getLanEndpoints(env.SERVER_PORT),
        serverPort: env.SERVER_PORT,
      });
    }
  );

  app.put(
    '/api/v1/settings',
    { preHandler: [authenticate, requirePermission('settings:manage')] },
    async (request, reply) => {
      const parsed = UpdateRestaurantSettingsSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new BadRequestError('Invalid settings payload', parsed.error.flatten());
      }

      const existing = await prisma.restaurantSetting.findUnique({
        where: { singletonKey: 'DEFAULT' },
      });
      if (!existing) throw new NotFoundError('Restaurant settings not found');

      const data = parsed.data;
      if (data.defaultTaxConfigId) {
        const tax = await prisma.taxConfiguration.findUnique({
          where: { id: data.defaultTaxConfigId },
        });
        if (!tax) throw new NotFoundError('Selected default tax configuration does not exist');
      }

      const updated = await prisma.$transaction(async (tx) => {
        const next = await tx.restaurantSetting.update({
          where: { singletonKey: 'DEFAULT' },
          data: {
            restaurantName: data.restaurantName,
            subtitle: data.subtitle,
            address: data.address,
            phone: data.phone,
            gstin: data.gstin || null,
            invoicePrefix: data.invoicePrefix,
            receiptFooter: data.receiptFooter,
            deploymentMode: data.deploymentMode,
            allowLanTerminals: data.allowLanTerminals,
            defaultTaxConfigId: data.defaultTaxConfigId ?? null,
          },
          include: { defaultTaxConfig: true },
        });

        await recordAuditLog(tx, {
          actorEmployeeId: request.auth!.employeeId,
          terminalId: request.auth!.terminalId,
          action: 'SETTINGS_UPDATED',
          entityType: 'RestaurantSetting',
          entityId: next.id,
          beforeJson: existing,
          afterJson: next,
          ipAddress: request.ip,
        });

        return next;
      });

      wsHub.broadcast('settings:updated', { deploymentMode: updated.deploymentMode });
      return reply.send({ settings: updated });
    }
  );

  app.get(
    '/api/v1/settings/taxes',
    { preHandler: [authenticate, requireAnyPermission('settings:view', 'settings:manage_taxes', 'billing:view', 'menu:view')] },
    async (_request, reply) => {
      const taxes = await prisma.taxConfiguration.findMany({
        orderBy: [{ isDefault: 'desc' }, { code: 'asc' }],
      });
      return reply.send({
        taxes: taxes.map((t) => ({
          id: t.id,
          code: t.code,
          name: t.name,
          cgstRate: Number(t.cgstRate),
          sgstRate: Number(t.sgstRate),
          otherTaxRate: Number(t.otherTaxRate),
          isInclusive: t.isInclusive,
          isDefault: t.isDefault,
          isActive: t.isActive,
        })),
      });
    }
  );

  app.post(
    '/api/v1/settings/taxes',
    { preHandler: [authenticate, requirePermission('settings:manage_taxes')] },
    async (request, reply) => {
      const parsed = CreateTaxConfigSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new BadRequestError('Invalid tax config payload', parsed.error.flatten());
      }

      const d = parsed.data;
      const dup = await prisma.taxConfiguration.findUnique({ where: { code: d.code } });
      if (dup) throw new ConflictError(`Tax code "${d.code}" already exists`);

      const created = await prisma.$transaction(async (tx) => {
        if (d.isDefault) {
          await tx.taxConfiguration.updateMany({ data: { isDefault: false } });
        }
        const row = await tx.taxConfiguration.create({
          data: {
            code: d.code,
            name: d.name,
            cgstRate: new Prisma.Decimal(d.cgstRate.toFixed(3)),
            sgstRate: new Prisma.Decimal(d.sgstRate.toFixed(3)),
            otherTaxRate: new Prisma.Decimal(d.otherTaxRate.toFixed(3)),
            isInclusive: d.isInclusive,
            isDefault: d.isDefault,
            isActive: true,
          },
        });
        if (d.isDefault) {
          await tx.restaurantSetting.updateMany({
            where: { singletonKey: 'DEFAULT' },
            data: { defaultTaxConfigId: row.id },
          });
        }
        await recordAuditLog(tx, {
          actorEmployeeId: request.auth!.employeeId,
          terminalId: request.auth!.terminalId,
          action: 'TAX_CONFIG_CREATED',
          entityType: 'TaxConfiguration',
          entityId: row.id,
          afterJson: d,
          ipAddress: request.ip,
        });
        return row;
      });

      wsHub.broadcast('settings:updated', { taxConfigId: created.id });
      return reply.status(201).send({ tax: created });
    }
  );

  app.put(
    '/api/v1/settings/taxes/:id',
    { preHandler: [authenticate, requirePermission('settings:manage_taxes')] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const parsed = UpdateTaxConfigSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new BadRequestError('Invalid tax update payload', parsed.error.flatten());
      }

      const existing = await prisma.taxConfiguration.findUnique({ where: { id } });
      if (!existing) throw new NotFoundError('Tax configuration not found');

      const d = parsed.data;
      const updated = await prisma.$transaction(async (tx) => {
        if (d.isDefault) {
          await tx.taxConfiguration.updateMany({ data: { isDefault: false } });
        }
        const row = await tx.taxConfiguration.update({
          where: { id },
          data: {
            ...(d.name !== undefined ? { name: d.name } : {}),
            ...(d.cgstRate !== undefined ? { cgstRate: new Prisma.Decimal(d.cgstRate.toFixed(3)) } : {}),
            ...(d.sgstRate !== undefined ? { sgstRate: new Prisma.Decimal(d.sgstRate.toFixed(3)) } : {}),
            ...(d.otherTaxRate !== undefined
              ? { otherTaxRate: new Prisma.Decimal(d.otherTaxRate.toFixed(3)) }
              : {}),
            ...(d.isInclusive !== undefined ? { isInclusive: d.isInclusive } : {}),
            ...(d.isDefault !== undefined ? { isDefault: d.isDefault } : {}),
            ...(d.isActive !== undefined ? { isActive: d.isActive } : {}),
          },
        });
        await recordAuditLog(tx, {
          actorEmployeeId: request.auth!.employeeId,
          terminalId: request.auth!.terminalId,
          action: 'TAX_CONFIG_UPDATED',
          entityType: 'TaxConfiguration',
          entityId: id,
          beforeJson: existing,
          afterJson: row,
          ipAddress: request.ip,
        });
        return row;
      });

      wsHub.broadcast('settings:updated', { taxConfigId: updated.id });
      return reply.send({ tax: updated });
    }
  );
}

