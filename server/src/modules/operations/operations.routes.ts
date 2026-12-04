import type { FastifyInstance } from 'fastify';
import { prisma } from '../../db/prisma.js';
import { authenticate } from '../../middleware/auth.js';
import { wsHub } from '../../realtime/wsHub.js';

export async function operationsRoutes(app: FastifyInstance) {
  app.get('/api/v1/operations/summary', { preHandler: [authenticate] }, async (request, reply) => {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const [
      floorsCount,
      tablesTotal,
      tablesAvailable,
      tablesOccupied,
      activeSessionsCount,
      menuCategoriesCount,
      menuItemsCount,
      stationsCount,
      employeesCount,
      rolesCount,
      terminalsCount,
      openOrdersCount,
      pendingKotsCount,
      todayOrdersAgg,
      todayPaymentsAgg,
      recentOrders,
      pendingKots,
    ] = await Promise.all([
      prisma.floor.count({ where: { deletedAt: null, isActive: true } }),
      prisma.diningTable.count({ where: { deletedAt: null, isActive: true } }),
      prisma.diningTable.count({ where: { deletedAt: null, isActive: true, status: 'AVAILABLE' } }),
      prisma.diningTable.count({
        where: {
          deletedAt: null,
          isActive: true,
          status: { in: ['OCCUPIED', 'BILL_REQUESTED'] },
        },
      }),
      prisma.tableSession.count({
        where: { status: { in: ['OPEN', 'ORDERING', 'BILLING', 'BILL_REQUESTED', 'PAID', 'REOPENED'] } },
      }),
      prisma.menuCategory.count({ where: { deletedAt: null, isActive: true } }),
      prisma.menuItem.count({ where: { deletedAt: null, isActive: true } }),
      prisma.preparationStation.count({ where: { isActive: true } }),
      prisma.employee.count({ where: { deletedAt: null, isActive: true } }),
      prisma.role.count(),
      prisma.terminal.count({ where: { isActive: true } }),
      prisma.order.count({
        where: { status: { notIn: ['COMPLETED', 'CANCELLED'] } },
      }),
      prisma.kotTicket.count({
        where: { status: { in: ['NEW', 'ACCEPTED', 'PREPARING', 'PARTIALLY_READY'] } },
      }),
      prisma.order.aggregate({
        where: { createdAt: { gte: startOfToday }, status: { not: 'CANCELLED' } },
        _sum: { totalAmount: true },
        _count: { id: true },
      }),
      prisma.payment.aggregate({
        where: { paidAt: { gte: startOfToday }, status: 'COMPLETED' },
        _sum: { amount: true },
      }),
      prisma.order.findMany({
        orderBy: { createdAt: 'desc' },
        take: 6,
        select: {
          id: true,
          orderNumber: true,
          orderType: true,
          status: true,
          totalAmount: true,
          createdAt: true,
          table: { select: { tableNumber: true } },
        },
      }),
      prisma.kotTicket.findMany({
        where: { status: { in: ['NEW', 'ACCEPTED', 'PREPARING', 'PARTIALLY_READY'] } },
        orderBy: { createdAt: 'asc' },
        take: 6,
        select: {
          id: true,
          kotNumber: true,
          status: true,
          priority: true,
          createdAt: true,
          station: { select: { name: true } },
          order: {
            select: {
              orderNumber: true,
              table: { select: { tableNumber: true } },
            },
          },
        },
      }),
    ]);

    const recentAudit = request.auth!.permissions.has('audit:view')
      ? await prisma.auditLog.findMany({
          include: {
            actorEmployee: { select: { fullName: true, employeeCode: true } },
          },
          orderBy: { createdAt: 'desc' },
          take: 8,
        })
      : [];

    return reply.send({
      counts: {
        floorsCount,
        tablesTotal,
        tablesAvailable,
        tablesOccupied,
        activeSessionsCount,
        menuCategoriesCount,
        menuItemsCount,
        stationsCount,
        employeesCount,
        rolesCount,
        terminalsCount,
        openOrdersCount,
        pendingKotsCount,
        connectedWsClients: wsHub.getConnectedCount(),
        todayOrderCount: todayOrdersAgg._count.id,
        todayOrderTotal: Number(todayOrdersAgg._sum.totalAmount ?? 0),
        todayCollectedTotal: Number(todayPaymentsAgg._sum.amount ?? 0),
      },
      recentOrders: recentOrders.map((o) => ({
        ...o,
        totalAmount: Number(o.totalAmount),
      })),
      pendingKots,
      recentAudit,
      connectedTerminals: wsHub.getPresenceSnapshot(),
    });
  });
}
