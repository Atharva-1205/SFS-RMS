import type { FastifyInstance } from 'fastify';
import { Prisma } from '@prisma/client';
import {
  CreateEmployeeSchema,
  UpdateEmployeeSchema,
  UpdateRolePermissionsSchema,
} from '@sfs-rms/shared';
import { prisma } from '../../db/prisma.js';
import { authenticate, requireAnyPermission, requirePermission } from '../../middleware/auth.js';
import { recordAuditLog } from '../audit/audit.service.js';
import { wsHub } from '../../realtime/wsHub.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../../utils/AppError.js';
import { hashSecret } from '../../utils/password.js';

export async function employeesRoutes(app: FastifyInstance) {
  app.get(
    '/api/v1/permissions',
    { preHandler: [authenticate, requireAnyPermission('employees:manage_roles', 'employees:view')] },
    async (_request, reply) => {
      const permissions = await prisma.permission.findMany({
        orderBy: [{ module: 'asc' }, { code: 'asc' }],
      });
      return reply.send({ permissions });
    }
  );

  app.get(
    '/api/v1/roles',
    { preHandler: [authenticate, requireAnyPermission('employees:view', 'employees:manage_roles')] },
    async (_request, reply) => {
      const roles = await prisma.role.findMany({
        include: {
          rolePermissions: { include: { permission: true } },
          _count: { select: { employees: { where: { deletedAt: null } } } },
        },
        orderBy: { name: 'asc' },
      });

      return reply.send({
        roles: roles.map((r) => ({
          id: r.id,
          code: r.code,
          name: r.name,
          description: r.description,
          maxDiscountPercent: Number(r.maxDiscountPercent),
          isSystem: r.isSystem,
          employeeCount: r._count.employees,
          permissions: r.rolePermissions.map((rp) => rp.permission.code),
        })),
      });
    }
  );

  app.put(
    '/api/v1/roles/:id/permissions',
    { preHandler: [authenticate, requirePermission('employees:manage_roles')] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const parsed = UpdateRolePermissionsSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new BadRequestError('Invalid role permissions payload', parsed.error.flatten());
      }

      const role = await prisma.role.findUnique({
        where: { id },
        include: { rolePermissions: { include: { permission: true } } },
      });
      if (!role) throw new NotFoundError('Role not found');

      const requestedCodes = Array.from(new Set(parsed.data.permissionCodes));
      if (role.code === 'ADMIN' && !requestedCodes.includes('employees:manage_roles')) {
        throw new BadRequestError(
          'Administrator role must retain employees:manage_roles to prevent lockouts'
        );
      }

      const validPermissions = await prisma.permission.findMany({
        where: { code: { in: requestedCodes } },
      });
      if (validPermissions.length !== requestedCodes.length) {
        const found = new Set(validPermissions.map((p) => p.code));
        const unknown = requestedCodes.filter((c) => !found.has(c));
        throw new BadRequestError(`Unknown permission codes: ${unknown.join(', ')}`);
      }

      const beforePerms = role.rolePermissions.map((rp) => rp.permission.code);
      const beforeDiscount = Number(role.maxDiscountPercent);

      await prisma.$transaction(async (tx) => {
        if (parsed.data.maxDiscountPercent !== undefined) {
          await tx.role.update({
            where: { id },
            data: {
              maxDiscountPercent: new Prisma.Decimal(parsed.data.maxDiscountPercent.toFixed(2)),
            },
          });
        }

        await tx.rolePermission.deleteMany({ where: { roleId: id } });
        await tx.rolePermission.createMany({
          data: validPermissions.map((p) => ({ roleId: id, permissionId: p.id })),
        });

        await recordAuditLog(tx, {
          actorEmployeeId: request.auth!.employeeId,
          terminalId: request.auth!.terminalId,
          action: 'ROLE_PERMISSIONS_UPDATED',
          entityType: 'Role',
          entityId: id,
          beforeJson: { maxDiscountPercent: beforeDiscount, permissions: beforePerms },
          afterJson: {
            maxDiscountPercent: parsed.data.maxDiscountPercent ?? beforeDiscount,
            permissions: requestedCodes,
          },
          ipAddress: request.ip,
        });
      });

      wsHub.broadcast('role:updated', { roleId: id, roleCode: role.code });

      return reply.send({ ok: true, roleId: id, permissions: requestedCodes });
    }
  );

  app.get(
    '/api/v1/employees',
    { preHandler: [authenticate, requirePermission('employees:view')] },
    async (request, reply) => {
      const q = request.query as { search?: string; includeInactive?: string };
      const includeInactive = q.includeInactive === 'true';

      const employees = await prisma.employee.findMany({
        where: {
          deletedAt: null,
          ...(includeInactive ? {} : { isActive: true }),
          ...(q.search
            ? {
                OR: [
                  { fullName: { contains: q.search, mode: 'insensitive' } },
                  { employeeCode: { contains: q.search, mode: 'insensitive' } },
                  { user: { username: { contains: q.search, mode: 'insensitive' } } },
                ],
              }
            : {}),
        },
        include: {
          user: { select: { id: true, username: true, isActive: true, lastLoginAt: true } },
          role: { select: { id: true, code: true, name: true, maxDiscountPercent: true } },
        },
        orderBy: [{ createdAt: 'asc' }],
      });

      return reply.send({
        employees: employees.map((e) => ({
          id: e.id,
          employeeCode: e.employeeCode,
          fullName: e.fullName,
          phone: e.phone,
          email: e.email,
          isActive: e.isActive,
          joinedAt: e.joinedAt,
          username: e.user.username,
          lastLoginAt: e.user.lastLoginAt,
          role: {
            id: e.role.id,
            code: e.role.code,
            name: e.role.name,
            maxDiscountPercent: Number(e.role.maxDiscountPercent),
          },
        })),
      });
    }
  );

  app.post(
    '/api/v1/employees',
    { preHandler: [authenticate, requirePermission('employees:manage')] },
    async (request, reply) => {
      const parsed = CreateEmployeeSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new BadRequestError('Invalid employee payload', parsed.error.flatten());
      }

      const data = parsed.data;
      const [dupUser, dupCode, role] = await Promise.all([
        prisma.user.findUnique({ where: { username: data.username } }),
        prisma.employee.findUnique({ where: { employeeCode: data.employeeCode } }),
        prisma.role.findUnique({ where: { id: data.roleId } }),
      ]);

      if (dupUser) throw new ConflictError(`Username "${data.username}" already exists`);
      if (dupCode) throw new ConflictError(`Employee code "${data.employeeCode}" already exists`);
      if (!role) throw new NotFoundError('Assigned role does not exist');

      const passwordHash = await hashSecret(data.password);
      const pinHash = data.pin ? await hashSecret(data.pin) : null;

      const created = await prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            username: data.username,
            passwordHash,
            pinHash,
            isActive: true,
          },
        });
        const employee = await tx.employee.create({
          data: {
            userId: user.id,
            roleId: data.roleId,
            employeeCode: data.employeeCode,
            fullName: data.fullName,
            phone: data.phone || null,
            email: data.email || null,
            isActive: true,
          },
          include: {
            user: { select: { username: true, lastLoginAt: true } },
            role: { select: { id: true, code: true, name: true } },
          },
        });

        await recordAuditLog(tx, {
          actorEmployeeId: request.auth!.employeeId,
          terminalId: request.auth!.terminalId,
          action: 'EMPLOYEE_CREATED',
          entityType: 'Employee',
          entityId: employee.id,
          afterJson: {
            employeeCode: employee.employeeCode,
            fullName: employee.fullName,
            username: data.username,
            roleCode: role.code,
          },
          ipAddress: request.ip,
        });

        return employee;
      });

      wsHub.broadcast('employee:updated', { employeeId: created.id, action: 'created' });
      return reply.status(201).send({ employee: created });
    }
  );

  app.patch(
    '/api/v1/employees/:id',
    { preHandler: [authenticate, requirePermission('employees:manage')] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const parsed = UpdateEmployeeSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new BadRequestError('Invalid update payload', parsed.error.flatten());
      }

      const existing = await prisma.employee.findFirst({
        where: { id, deletedAt: null },
        include: { user: true, role: true },
      });
      if (!existing) throw new NotFoundError('Employee not found');

      if (parsed.data.isActive === false && existing.id === request.auth!.employeeId) {
        throw new ForbiddenError('You cannot deactivate your own active account');
      }

      const updates = parsed.data;
      if (updates.roleId) {
        const targetRole = await prisma.role.findUnique({ where: { id: updates.roleId } });
        if (!targetRole) throw new NotFoundError('Target role not found');
      }

      const passwordHash = updates.newPassword ? await hashSecret(updates.newPassword) : undefined;
      const pinHash =
        updates.newPin === undefined
          ? undefined
          : updates.newPin === '' || updates.newPin === null
          ? null
          : await hashSecret(updates.newPin);

      const updated = await prisma.$transaction(async (tx) => {
        if (
          updates.isActive !== undefined ||
          passwordHash !== undefined ||
          pinHash !== undefined
        ) {
          await tx.user.update({
            where: { id: existing.userId },
            data: {
              ...(updates.isActive !== undefined ? { isActive: updates.isActive } : {}),
              ...(passwordHash !== undefined ? { passwordHash } : {}),
              ...(pinHash !== undefined ? { pinHash } : {}),
            },
          });
        }

        if (updates.isActive === false) {
          await tx.userSession.updateMany({
            where: { userId: existing.userId, revokedAt: null },
            data: { revokedAt: new Date() },
          });
        }

        const emp = await tx.employee.update({
          where: { id },
          data: {
            ...(updates.fullName !== undefined ? { fullName: updates.fullName } : {}),
            ...(updates.roleId !== undefined ? { roleId: updates.roleId } : {}),
            ...(updates.phone !== undefined ? { phone: updates.phone || null } : {}),
            ...(updates.email !== undefined ? { email: updates.email || null } : {}),
            ...(updates.isActive !== undefined ? { isActive: updates.isActive } : {}),
          },
          include: {
            user: { select: { username: true, isActive: true } },
            role: { select: { id: true, code: true, name: true } },
          },
        });

        await recordAuditLog(tx, {
          actorEmployeeId: request.auth!.employeeId,
          terminalId: request.auth!.terminalId,
          action: 'EMPLOYEE_UPDATED',
          entityType: 'Employee',
          entityId: id,
          beforeJson: {
            fullName: existing.fullName,
            roleId: existing.roleId,
            isActive: existing.isActive,
          },
          afterJson: {
            fullName: emp.fullName,
            roleId: emp.roleId,
            isActive: emp.isActive,
            passwordChanged: Boolean(passwordHash),
          },
          ipAddress: request.ip,
        });

        return emp;
      });

      wsHub.broadcast('employee:updated', { employeeId: id, action: 'updated' });
      return reply.send({ employee: updated });
    }
  );

  app.delete(
    '/api/v1/employees/:id',
    { preHandler: [authenticate, requirePermission('employees:manage')] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      if (id === request.auth!.employeeId) {
        throw new ForbiddenError('Cannot delete the currently logged-in employee');
      }

      const existing = await prisma.employee.findFirst({ where: { id, deletedAt: null } });
      if (!existing) throw new NotFoundError('Employee not found');

      await prisma.$transaction(async (tx) => {
        await tx.employee.update({
          where: { id },
          data: { isActive: false, deletedAt: new Date() },
        });
        await tx.user.update({
          where: { id: existing.userId },
          data: { isActive: false },
        });
        await tx.userSession.updateMany({
          where: { userId: existing.userId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        await recordAuditLog(tx, {
          actorEmployeeId: request.auth!.employeeId,
          terminalId: request.auth!.terminalId,
          action: 'EMPLOYEE_SOFT_DELETED',
          entityType: 'Employee',
          entityId: id,
          beforeJson: { employeeCode: existing.employeeCode, fullName: existing.fullName },
          ipAddress: request.ip,
        });
      });

      wsHub.broadcast('employee:updated', { employeeId: id, action: 'deleted' });
      return reply.send({ ok: true });
    }
  );
}

