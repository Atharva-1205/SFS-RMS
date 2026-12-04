import { KotStatus, OrderItemStatus, OrderStatus, OrderType, Prisma } from '@prisma/client';
import { prisma } from '../../db/prisma.js';
import { wsHub } from '../../realtime/wsHub.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/AppError.js';
import { recordAuditLog } from '../audit/audit.service.js';

const KOT_TRANSITIONS: Record<KotStatus, KotStatus[]> = {
  NEW: ['ACCEPTED', 'PREPARING', 'READY'],
  ACCEPTED: ['PREPARING', 'READY'],
  PREPARING: ['READY'],
  PARTIALLY_READY: ['READY', 'SERVED'],
  READY: ['SERVED'],
  SERVED: [],
  CANCELLED: [],
};

async function syncOrderAggregateStatusInTx(
  tx: Prisma.TransactionClient,
  orderId: string,
  actorEmployeeId: string
) {
  const order = await tx.order.findUniqueOrThrow({
    where: { id: orderId },
    include: {
      items: { where: { status: { not: 'CANCELLED' } } },
      kotTickets: { where: { status: { not: 'CANCELLED' } } },
    },
  });

  if (order.status === 'CANCELLED' || order.status === 'COMPLETED' || order.items.length === 0) {
    return order.status;
  }

  const itemStatuses = order.items.map((i) => i.status);
  const kotStatuses = order.kotTickets.map((k) => k.status);

  let nextStatus: OrderStatus = order.status;

  if (itemStatuses.every((s) => s === 'SERVED')) {
    nextStatus = 'SERVED';
  } else if (itemStatuses.every((s) => s === 'READY' || s === 'SERVED')) {
    nextStatus = 'READY';
  } else if (itemStatuses.some((s) => s === 'READY' || s === 'SERVED')) {
    nextStatus = 'PARTIALLY_READY';
  } else if (
    itemStatuses.some((s) => s === 'PREPARING') ||
    kotStatuses.some((s) => s === 'PREPARING')
  ) {
    nextStatus = 'PREPARING';
  } else if (kotStatuses.some((s) => s === 'ACCEPTED')) {
    nextStatus = 'ACCEPTED';
  }

  if (nextStatus !== order.status) {
    await tx.order.update({
      where: { id: order.id },
      data: { status: nextStatus },
    });
    await tx.orderStatusHistory.create({
      data: {
        orderId: order.id,
        fromStatus: order.status,
        toStatus: nextStatus,
        changedByEmployeeId: actorEmployeeId,
        source: 'KDS',
      },
    });
  }

  return nextStatus;
}

export async function listKitchenTickets(filters: {
  stationId?: string;
  bucket?: string; // active | ready | served | all
  orderType?: string;
}) {
  const bucket = filters.bucket || 'active';

  let statusFilter: Prisma.EnumKotStatusFilter | undefined;
  if (bucket === 'active') {
    statusFilter = { in: ['NEW', 'ACCEPTED', 'PREPARING', 'PARTIALLY_READY'] };
  } else if (bucket === 'ready') {
    statusFilter = { in: ['READY', 'PARTIALLY_READY'] };
  } else if (bucket === 'served') {
    statusFilter = { in: ['SERVED', 'CANCELLED'] };
  }

  const tickets = await prisma.kotTicket.findMany({
    where: {
      ...(filters.stationId && filters.stationId !== 'ALL'
        ? { stationId: filters.stationId }
        : {}),
      ...(statusFilter ? { status: statusFilter } : {}),
      ...(filters.orderType && filters.orderType !== 'ALL'
        ? { order: { orderType: filters.orderType as OrderType } }
        : {}),
    },
    orderBy: [{ priority: 'desc' }, { createdAt: 'asc' }],
    take: 80,
    include: {
      station: { select: { id: true, code: true, name: true } },
      createdByEmployee: { select: { id: true, fullName: true, employeeCode: true } },
      order: {
        select: {
          id: true,
          orderNumber: true,
          orderType: true,
          source: true,
          guestLabel: true,
          notes: true,
          status: true,
          table: { select: { id: true, tableNumber: true, label: true } },
          session: { select: { id: true, sessionCode: true } },
        },
      },
      items: {
        orderBy: { id: 'asc' },
      },
    },
  });

  const stations = await prisma.preparationStation.findMany({
    where: { isActive: true },
    orderBy: { sortOrder: 'asc' },
  });

  const nowMs = Date.now();
  return {
    stations,
    tickets: tickets.map((t) => ({
      ...t,
      elapsedSeconds: Math.max(0, Math.floor((nowMs - t.createdAt.getTime()) / 1000)),
    })),
  };
}

export async function updateKotStatus(params: {
  kotId: string;
  nextStatus: 'ACCEPTED' | 'PREPARING' | 'READY' | 'SERVED';
  actorEmployeeId: string;
  terminalId: string | null;
  ipAddress: string;
}) {
  const result = await prisma.$transaction(async (tx) => {
    const kot = await tx.kotTicket.findUnique({
      where: { id: params.kotId },
      include: { items: true, station: true, order: true },
    });
    if (!kot) throw new NotFoundError('Kitchen ticket not found');

    const allowed = KOT_TRANSITIONS[kot.status] ?? [];
    if (!allowed.includes(params.nextStatus)) {
      throw new BadRequestError(
        `Invalid KOT transition from ${kot.status} to ${params.nextStatus}`
      );
    }

    const now = new Date();
    const updatedKot = await tx.kotTicket.update({
      where: { id: kot.id },
      data: {
        status: params.nextStatus,
        ...(params.nextStatus === 'ACCEPTED' && !kot.acceptedAt ? { acceptedAt: now } : {}),
        ...(params.nextStatus === 'PREPARING' && !kot.acceptedAt ? { acceptedAt: now } : {}),
        ...(params.nextStatus === 'READY' ? { readyAt: now } : {}),
        ...(params.nextStatus === 'SERVED' ? { servedAt: now } : {}),
      },
    });

    const targetItemStatus: OrderItemStatus | null =
      params.nextStatus === 'PREPARING'
        ? 'PREPARING'
        : params.nextStatus === 'READY'
        ? 'READY'
        : params.nextStatus === 'SERVED'
        ? 'SERVED'
        : null;

    if (targetItemStatus) {
      for (const kItem of kot.items) {
        if (kItem.status === 'CANCELLED') continue;
        await tx.kotTicketItem.update({
          where: { id: kItem.id },
          data: {
            status: targetItemStatus,
            ...(targetItemStatus === 'READY' ? { readyAt: now } : {}),
            ...(targetItemStatus === 'SERVED' ? { servedAt: now } : {}),
          },
        });
        await tx.orderItem.update({
          where: { id: kItem.orderItemId },
          data: { status: targetItemStatus },
        });
      }
    }

    const nextOrderStatus = await syncOrderAggregateStatusInTx(
      tx,
      kot.orderId,
      params.actorEmployeeId
    );

    await recordAuditLog(tx, {
      actorEmployeeId: params.actorEmployeeId,
      terminalId: params.terminalId,
      action: 'KOT_STATUS_UPDATED',
      entityType: 'KotTicket',
      entityId: kot.id,
      beforeJson: { status: kot.status },
      afterJson: { status: params.nextStatus, orderStatus: nextOrderStatus },
      ipAddress: params.ipAddress,
    });

    return { updatedKot, orderId: kot.orderId, sessionId: kot.sessionId, nextOrderStatus };
  });

  wsHub.broadcast('kot:updated', {
    kotId: result.updatedKot.id,
    status: result.updatedKot.status,
    orderId: result.orderId,
    sessionId: result.sessionId,
  });
  wsHub.broadcast('order:updated', {
    orderId: result.orderId,
    status: result.nextOrderStatus,
    sessionId: result.sessionId,
  });
  if (result.sessionId) {
    wsHub.broadcast('session:updated', { sessionId: result.sessionId });
  }
  return result.updatedKot;
}

export async function updateKotItemStatus(params: {
  kotItemId: string;
  nextStatus: 'PREPARING' | 'READY' | 'SERVED';
  actorEmployeeId: string;
  terminalId: string | null;
  ipAddress: string;
}) {
  const result = await prisma.$transaction(async (tx) => {
    const kItem = await tx.kotTicketItem.findUnique({
      where: { id: params.kotItemId },
      include: { kotTicket: true },
    });
    if (!kItem) throw new NotFoundError('Kitchen ticket item not found');
    if (kItem.status === 'CANCELLED') {
      throw new ConflictError('Cannot update a cancelled KOT item');
    }

    const now = new Date();
    const updatedItem = await tx.kotTicketItem.update({
      where: { id: kItem.id },
      data: {
        status: params.nextStatus,
        ...(params.nextStatus === 'READY' ? { readyAt: now } : {}),
        ...(params.nextStatus === 'SERVED' ? { servedAt: now } : {}),
      },
    });

    await tx.orderItem.update({
      where: { id: kItem.orderItemId },
      data: { status: params.nextStatus },
    });

    // Recompute parent KOT status based on sibling non-cancelled items
    const allItems = await tx.kotTicketItem.findMany({
      where: { kotTicketId: kItem.kotTicketId, status: { not: 'CANCELLED' } },
    });

    let nextKotStatus: KotStatus = kItem.kotTicket.status;
    if (allItems.every((i) => i.status === 'SERVED')) {
      nextKotStatus = 'SERVED';
    } else if (allItems.every((i) => i.status === 'READY' || i.status === 'SERVED')) {
      nextKotStatus = 'READY';
    } else if (allItems.some((i) => i.status === 'READY' || i.status === 'SERVED')) {
      nextKotStatus = 'PARTIALLY_READY';
    } else if (allItems.some((i) => i.status === 'PREPARING')) {
      nextKotStatus = 'PREPARING';
    }

    await tx.kotTicket.update({
      where: { id: kItem.kotTicketId },
      data: {
        status: nextKotStatus,
        ...(nextKotStatus === 'PREPARING' && !kItem.kotTicket.acceptedAt
          ? { acceptedAt: now }
          : {}),
        ...(nextKotStatus === 'READY' ? { readyAt: now } : {}),
        ...(nextKotStatus === 'SERVED' ? { servedAt: now } : {}),
      },
    });

    const nextOrderStatus = await syncOrderAggregateStatusInTx(
      tx,
      kItem.kotTicket.orderId,
      params.actorEmployeeId
    );

    await recordAuditLog(tx, {
      actorEmployeeId: params.actorEmployeeId,
      terminalId: params.terminalId,
      action: 'KOT_ITEM_STATUS_UPDATED',
      entityType: 'KotTicketItem',
      entityId: kItem.id,
      beforeJson: { status: kItem.status },
      afterJson: { status: params.nextStatus, kotStatus: nextKotStatus, orderStatus: nextOrderStatus },
      ipAddress: params.ipAddress,
    });

    return {
      updatedItem,
      kotId: kItem.kotTicketId,
      nextKotStatus,
      orderId: kItem.kotTicket.orderId,
      sessionId: kItem.kotTicket.sessionId,
      nextOrderStatus,
    };
  });

  wsHub.broadcast('kot:updated', {
    kotId: result.kotId,
    status: result.nextKotStatus,
    orderId: result.orderId,
    sessionId: result.sessionId,
  });
  wsHub.broadcast('order:updated', {
    orderId: result.orderId,
    status: result.nextOrderStatus,
    sessionId: result.sessionId,
  });
  if (result.sessionId) {
    wsHub.broadcast('session:updated', { sessionId: result.sessionId });
  }
  return result;
}

