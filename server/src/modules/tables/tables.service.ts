import crypto from 'node:crypto';
import { Prisma, TableStatus } from '@prisma/client';
import { ACTIVE_SESSION_STATUSES_LIST } from '@sfs-rms/shared';
import { prisma } from '../../db/prisma.js';
import { wsHub } from '../../realtime/wsHub.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/AppError.js';
import { nextSequenceNumber } from '../../utils/sequences.js';
import { recordAuditLog } from '../audit/audit.service.js';

const ACTIVE_SESSION_STATUSES = ACTIVE_SESSION_STATUSES_LIST;

const MANUAL_TABLE_TRANSITIONS: Record<TableStatus, TableStatus[]> = {
  AVAILABLE: ['RESERVED', 'OUT_OF_SERVICE'],
  RESERVED: ['AVAILABLE', 'OUT_OF_SERVICE'],
  CLEANING: ['AVAILABLE', 'OUT_OF_SERVICE'],
  OUT_OF_SERVICE: ['AVAILABLE', 'CLEANING'],
  OCCUPIED: [],
  BILL_REQUESTED: [],
};

export function isPrismaUniqueError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: string }).code === 'P2002'
  );
}

export async function getFloorPlanSnapshot() {
  const floors = await prisma.floor.findMany({
    where: { deletedAt: null, isActive: true },
    orderBy: { sortOrder: 'asc' },
    include: {
      tables: {
        where: { deletedAt: null, isActive: true },
        orderBy: [{ posY: 'asc' }, { posX: 'asc' }, { tableNumber: 'asc' }],
        include: {
          sessionTables: {
            where: { isActive: true },
            include: {
              session: {
                include: {
                  guest: true,
                  openedByEmployee: { select: { id: true, fullName: true, employeeCode: true } },
                  participants: {
                    where: { revokedAt: null },
                    select: { id: true, displayName: true, isCreator: true },
                  },
                  sharedCartItems: {
                    select: { quantity: true, unitPrice: true },
                  },
                  sessionTables: {
                    where: { isActive: true },
                    include: { table: { select: { id: true, tableNumber: true, label: true } } },
                  },
                  orders: {
                    where: { status: { not: 'CANCELLED' } },
                    select: {
                      id: true,
                      totalAmount: true,
                      status: true,
                    },
                  },
                  kotTickets: {
                    where: { status: { in: ['NEW', 'ACCEPTED', 'PREPARING', 'PARTIALLY_READY'] } },
                    select: { id: true },
                  },
                  invoices: {
                    where: { status: { not: 'VOID' } },
                    orderBy: { issuedAt: 'desc' },
                    take: 1,
                    select: {
                      id: true,
                      invoiceNumber: true,
                      grandTotal: true,
                      paidAmount: true,
                      status: true,
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  });

  const nowMs = Date.now();

  return {
    floors: floors.map((f) => ({
      id: f.id,
      name: f.name,
      sortOrder: f.sortOrder,
      tables: f.tables.map((t) => {
        const activeLink = t.sessionTables.find((st) =>
          (ACTIVE_SESSION_STATUSES as readonly string[]).includes(st.session.status)
        );
        const sess = activeLink?.session ?? null;

        let activeSessionSummary = null;
        if (sess) {
          const ordersTotal = sess.orders.reduce((acc, o) => acc + Number(o.totalAmount), 0);
          const sharedCartCount = sess.sharedCartItems.reduce((acc, c) => acc + c.quantity, 0);
          const sharedCartSubtotal = sess.sharedCartItems.reduce(
            (acc, c) => acc + Number(c.unitPrice) * c.quantity,
            0
          );
          const latestInvoice = sess.invoices[0] ?? null;
          const unpaidAmount = latestInvoice
            ? Math.max(0, Number(latestInvoice.grandTotal) - Number(latestInvoice.paidAmount))
            : ordersTotal;
          activeSessionSummary = {
            id: sess.id,
            sessionCode: sess.sessionCode,
            status: sess.status,
            source: sess.source,
            guestLabel: sess.guestLabel,
            guestCount: sess.guestCount,
            guestName: sess.creatorName ?? sess.guest?.fullName ?? null,
            guestPhone: sess.creatorPhone ?? sess.guest?.phone ?? null,
            guestEmail: sess.creatorEmail ?? sess.guest?.email ?? null,
            creatorName: sess.creatorName ?? sess.guest?.fullName ?? null,
            creatorEmail: sess.creatorEmail ?? sess.guest?.email ?? null,
            creatorPhone: sess.creatorPhone ?? sess.guest?.phone ?? null,
            hasCustomerContact: Boolean(
              (sess.creatorName || sess.guest?.fullName) &&
                (sess.creatorEmail || sess.guest?.email) &&
                (sess.creatorPhone || sess.guest?.phone)
            ),
            participantCount: sess.participants.length,
            sharedCartCount,
            sharedCartSubtotal: Number(sharedCartSubtotal.toFixed(2)),
            cartVersion: sess.cartVersion,
            openedAt: sess.openedAt.toISOString(),
            durationMinutes: Math.max(0, Math.floor((nowMs - sess.openedAt.getTime()) / 60000)),
            openedByName:
              sess.openedByEmployee?.fullName ??
              (sess.source === 'CUSTOMER_QR' || sess.source === 'QR' ? 'Customer QR' : 'Staff'),
            orderCount: sess.orders.length,
            pendingKotsCount: sess.kotTickets.length,
            ordersTotal: Number(ordersTotal.toFixed(2)),
            unpaidAmount: Number(unpaidAmount.toFixed(2)),
            latestInvoice: latestInvoice
              ? {
                  id: latestInvoice.id,
                  invoiceNumber: latestInvoice.invoiceNumber,
                  grandTotal: Number(latestInvoice.grandTotal),
                  paidAmount: Number(latestInvoice.paidAmount),
                  status: latestInvoice.status,
                }
              : null,
            isPrimaryTable: activeLink?.isPrimary ?? false,
            primaryTableId: sess.tableId,
            linkedTables: sess.sessionTables.map((l) => l.table),
          };
        }

        return {
          id: t.id,
          floorId: t.floorId,
          tableNumber: t.tableNumber,
          label: t.label,
          capacity: t.capacity,
          status: t.status,
          qrToken: t.qrToken,
          posX: t.posX,
          posY: t.posY,
          mergedIntoTableId: t.mergedIntoTableId,
          activeSession: activeSessionSummary,
        };
      }),
    })),
  };
}

export async function createFloor(params: {
  name: string;
  sortOrder: number;
  actorEmployeeId: string;
  terminalId: string | null;
  ipAddress: string;
}) {
  const existing = await prisma.floor.findUnique({ where: { name: params.name } });
  if (existing && !existing.deletedAt) {
    throw new ConflictError(`Floor "${params.name}" already exists`);
  }

  const floor = await prisma.$transaction(async (tx) => {
    const row = await tx.floor.create({
      data: { name: params.name, sortOrder: params.sortOrder },
    });
    await recordAuditLog(tx, {
      actorEmployeeId: params.actorEmployeeId,
      terminalId: params.terminalId,
      action: 'FLOOR_CREATED',
      entityType: 'Floor',
      entityId: row.id,
      afterJson: { name: row.name },
      ipAddress: params.ipAddress,
    });
    return row;
  });

  wsHub.broadcast('table:updated', { floorId: floor.id });
  return floor;
}

export async function createTable(params: {
  floorId: string;
  tableNumber: string;
  label: string;
  capacity: number;
  posX: number;
  posY: number;
  actorEmployeeId: string;
  terminalId: string | null;
  ipAddress: string;
}) {
  const [floor, dup] = await Promise.all([
    prisma.floor.findFirst({ where: { id: params.floorId, deletedAt: null } }),
    prisma.diningTable.findUnique({ where: { tableNumber: params.tableNumber } }),
  ]);
  if (!floor) throw new NotFoundError('Floor not found');
  if (dup) throw new ConflictError(`Table number "${params.tableNumber}" already exists`);

  const qrToken = `sfs_${crypto.randomBytes(14).toString('base64url')}`;

  const table = await prisma.$transaction(async (tx) => {
    const row = await tx.diningTable.create({
      data: {
        floorId: params.floorId,
        tableNumber: params.tableNumber,
        label: params.label,
        capacity: params.capacity,
        posX: params.posX,
        posY: params.posY,
        qrToken,
      },
    });
    await recordAuditLog(tx, {
      actorEmployeeId: params.actorEmployeeId,
      terminalId: params.terminalId,
      action: 'TABLE_CREATED',
      entityType: 'DiningTable',
      entityId: row.id,
      afterJson: { tableNumber: row.tableNumber, capacity: row.capacity },
      ipAddress: params.ipAddress,
    });
    return row;
  });

  wsHub.broadcast('table:updated', { tableId: table.id });
  return table;
}

export async function updateTable(params: {
  tableId: string;
  floorId?: string;
  label?: string;
  capacity?: number;
  posX?: number;
  posY?: number;
  isActive?: boolean;
  actorEmployeeId: string;
  terminalId: string | null;
  ipAddress: string;
}) {
  const existing = await prisma.diningTable.findFirst({
    where: { id: params.tableId, deletedAt: null },
  });
  if (!existing) throw new NotFoundError('Table not found');

  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.diningTable.update({
      where: { id: params.tableId },
      data: {
        ...(params.floorId !== undefined ? { floorId: params.floorId } : {}),
        ...(params.label !== undefined ? { label: params.label } : {}),
        ...(params.capacity !== undefined ? { capacity: params.capacity } : {}),
        ...(params.posX !== undefined ? { posX: params.posX } : {}),
        ...(params.posY !== undefined ? { posY: params.posY } : {}),
        ...(params.isActive !== undefined ? { isActive: params.isActive } : {}),
      },
    });
    await recordAuditLog(tx, {
      actorEmployeeId: params.actorEmployeeId,
      terminalId: params.terminalId,
      action: 'TABLE_UPDATED',
      entityType: 'DiningTable',
      entityId: row.id,
      beforeJson: existing,
      afterJson: row,
      ipAddress: params.ipAddress,
    });
    return row;
  });

  wsHub.broadcast('table:updated', { tableId: updated.id });
  return updated;
}

export async function updateTableStatus(params: {
  tableId: string;
  status: TableStatus;
  reason?: string;
  actorEmployeeId: string;
  terminalId: string | null;
  ipAddress: string;
}) {
  const updated = await prisma.$transaction(async (tx) => {
    const lockedRows = await tx.$queryRaw<
      { id: string; status: TableStatus; table_number: string }[]
    >`
      SELECT id, status, table_number FROM "tables"
      WHERE id = ${params.tableId}::uuid AND deleted_at IS NULL
      FOR UPDATE;
    `;
    const table = lockedRows[0];
    if (!table) throw new NotFoundError('Table not found');

    if (table.status === params.status) {
      return tx.diningTable.findUniqueOrThrow({ where: { id: table.id } });
    }

    const activeLink = await tx.sessionTable.findFirst({
      where: {
        tableId: table.id,
        isActive: true,
        session: { status: { in: [...ACTIVE_SESSION_STATUSES] } },
      },
    });
    if (activeLink) {
      throw new ConflictError(
        `Table ${table.table_number} has an active dining session and cannot be manually changed`
      );
    }

    const allowed = MANUAL_TABLE_TRANSITIONS[table.status] ?? [];
    if (!allowed.includes(params.status)) {
      throw new BadRequestError(
        `Invalid table state transition from ${table.status} to ${params.status}`
      );
    }

    const row = await tx.diningTable.update({
      where: { id: table.id },
      data: { status: params.status },
    });
    await recordAuditLog(tx, {
      actorEmployeeId: params.actorEmployeeId,
      terminalId: params.terminalId,
      action: 'TABLE_STATUS_CHANGED',
      entityType: 'DiningTable',
      entityId: table.id,
      reason: params.reason ?? null,
      beforeJson: { status: table.status },
      afterJson: { status: params.status },
      ipAddress: params.ipAddress,
    });
    return row;
  });

  wsHub.broadcast('table:updated', { tableId: updated.id, status: updated.status });
  return updated;
}

export async function openTableSession(params: {
  tableId: string;
  guestCount: number;
  guestName?: string;
  guestPhone?: string;
  guestEmail?: string;
  notes?: string;
  actorEmployeeId: string | null;
  source?: 'STAFF_POS' | 'CUSTOMER_QR';
  guestLabel?: string;
  terminalId: string | null;
  ipAddress: string;
}) {
  try {
    const session = await prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        { id: string; status: TableStatus; table_number: string; is_active: boolean }[]
      >`
        SELECT id, status, table_number, is_active FROM "tables"
        WHERE id = ${params.tableId}::uuid AND deleted_at IS NULL
        FOR UPDATE;
      `;
      const table = locked[0];
      if (!table || !table.is_active) throw new NotFoundError('Table not found or inactive');

      const existingLink = await tx.sessionTable.findFirst({
        where: {
          tableId: table.id,
          isActive: true,
          session: { status: { in: [...ACTIVE_SESSION_STATUSES] } },
        },
        include: { session: true },
      });

      if (existingLink) {
        throw new ConflictError(
          `Table ${table.table_number} already has active session ${existingLink.session.sessionCode}`
        );
      }

      if (table.status !== 'AVAILABLE' && table.status !== 'RESERVED') {
        throw new BadRequestError(
          `Cannot start session on Table ${table.table_number} while status is ${table.status}`
        );
      }

      let guestId: string | null = null;
      const cleanPhone = params.guestPhone?.trim().replace(/[\s\-().]/g, '');
      const cleanEmail = params.guestEmail?.trim().toLowerCase();
      if (cleanPhone) {
        const guest = await tx.guest.upsert({
          where: { phone: cleanPhone },
          create: {
            fullName: params.guestName?.trim() || 'Guest',
            phone: cleanPhone,
            ...(cleanEmail ? { email: cleanEmail } : {}),
          },
          update: {
            ...(params.guestName?.trim() ? { fullName: params.guestName.trim() } : {}),
            ...(cleanEmail ? { email: cleanEmail } : {}),
          },
        });
        guestId = guest.id;
      } else if (params.guestName?.trim()) {
        const guest = await tx.guest.create({
          data: {
            fullName: params.guestName.trim(),
            ...(cleanEmail ? { email: cleanEmail } : {}),
          },
        });
        guestId = guest.id;
      }

      const sessionCode = await nextSequenceNumber(tx, 'SES');
      const created = await tx.tableSession.create({
        data: {
          sessionCode,
          tableId: table.id,
          guestId,
          openedByEmployeeId: params.actorEmployeeId,
          guestCount: params.guestCount,
          status: 'OPEN',
          source: params.source ?? 'STAFF_POS',
          guestLabel: params.guestLabel ?? null,
          notes: params.notes ?? null,
          sessionTables: {
            create: {
              tableId: table.id,
              isPrimary: true,
              isActive: true,
            },
          },
        },
        include: {
          table: true,
          guest: true,
          sessionTables: { where: { isActive: true }, include: { table: true } },
        },
      });

      await tx.diningTable.update({
        where: { id: table.id },
        data: { status: 'OCCUPIED' },
      });

      await recordAuditLog(tx, {
        actorEmployeeId: params.actorEmployeeId,
        terminalId: params.terminalId,
        action: 'SESSION_OPENED',
        entityType: 'TableSession',
        entityId: created.id,
        afterJson: {
          sessionCode: created.sessionCode,
          tableNumber: table.table_number,
          guestCount: created.guestCount,
          source: created.source,
        },
        ipAddress: params.ipAddress,
      });

      return created;
    });

    wsHub.broadcast('table:updated', { tableId: params.tableId });
    wsHub.broadcast('session:updated', { sessionId: session.id });
    return session;
  } catch (err) {
    if (isPrismaUniqueError(err)) {
      throw new ConflictError('An active dining session was already opened concurrently for this table');
    }
    throw err;
  }
}

export async function getSessionDetail(sessionId: string) {
  const session = await prisma.tableSession.findUnique({
    where: { id: sessionId },
    include: {
      table: { select: { id: true, tableNumber: true, label: true, capacity: true, status: true, qrToken: true } },
      guest: true,
      openedByEmployee: { select: { id: true, fullName: true, employeeCode: true } },
      closedByEmployee: { select: { id: true, fullName: true, employeeCode: true } },
      participants: {
        orderBy: [{ isCreator: 'desc' }, { joinedAt: 'asc' }],
        select: {
          id: true,
          displayName: true,
          isCreator: true,
          joinedAt: true,
          lastSeenAt: true,
          revokedAt: true,
        },
      },
      sharedCartItems: {
        orderBy: { createdAt: 'asc' },
        include: {
          addedByParticipant: {
            select: { id: true, displayName: true, isCreator: true },
          },
        },
      },
      sessionTables: {
        where: { isActive: true },
        include: {
          table: { select: { id: true, tableNumber: true, label: true, capacity: true, status: true } },
        },
      },
      orders: {
        orderBy: { createdAt: 'asc' },
        include: {
          createdByEmployee: { select: { id: true, fullName: true, employeeCode: true } },
          items: {
            orderBy: { createdAt: 'asc' },
            include: {
              modifiers: true,
              menuItem: {
                select: {
                  id: true,
                  name: true,
                  dietType: true,
                  station: { select: { id: true, code: true, name: true } },
                },
              },
            },
          },
          kotTickets: {
            orderBy: { createdAt: 'asc' },
            include: {
              station: { select: { id: true, code: true, name: true } },
              items: true,
            },
          },
          discounts: true,
          statusHistory: {
            orderBy: { createdAt: 'asc' },
            include: {
              changedByEmployee: { select: { fullName: true, employeeCode: true } },
            },
          },
        },
      },
      discounts: true,
      invoices: {
        where: { status: { not: 'VOID' } },
        orderBy: { issuedAt: 'desc' },
        include: {
          items: true,
          payments: true,
        },
      },
    },
  });

  if (!session) throw new NotFoundError('Dining session not found');

  const activeOrders = session.orders.filter((o) => o.status !== 'CANCELLED');
  const subtotal = activeOrders.reduce((s, o) => s + Number(o.subtotal), 0);
  const taxAmount = activeOrders.reduce((s, o) => s + Number(o.taxAmount), 0);
  const discountAmount = activeOrders.reduce((s, o) => s + Number(o.discountAmount), 0);
  const totalAmount = activeOrders.reduce((s, o) => s + Number(o.totalAmount), 0);

  let sharedCartCount = 0;
  let sharedCartSubtotal = 0;
  let sharedCartTax = 0;
  const serializedSharedCart = session.sharedCartItems.map((ci) => {
    const lineSub = Number(ci.unitPrice) * ci.quantity;
    const lineTax = lineSub * (Number(ci.taxRate) / 100);
    sharedCartCount += ci.quantity;
    sharedCartSubtotal += lineSub;
    sharedCartTax += lineTax;
    return {
      id: ci.id,
      menuItemId: ci.menuItemId,
      variantId: ci.variantId,
      itemName: ci.itemNameSnapshot,
      variantName: ci.variantNameSnapshot,
      addonNames: ci.addonNamesSnapshot,
      unitPrice: Number(ci.unitPrice),
      taxRate: Number(ci.taxRate),
      quantity: ci.quantity,
      subtotal: Number(lineSub.toFixed(2)),
      notes: ci.notes,
      addedByParticipantId: ci.addedByParticipantId,
      addedByName: ci.addedByParticipant?.displayName || ci.addedByNameSnapshot,
      addedAt: ci.createdAt.toISOString(),
    };
  });

  const activeParticipantsCount = session.participants.filter((p) => !p.revokedAt).length;

  return {
    ...session,
    creatorName: session.creatorName ?? session.guest?.fullName ?? null,
    creatorEmail: session.creatorEmail ?? session.guest?.email ?? null,
    creatorPhone: session.creatorPhone ?? session.guest?.phone ?? null,
    participantCount: session.participants.length,
    activeParticipantsCount,
    sharedCartItems: serializedSharedCart,
    summary: {
      subtotal: Number(subtotal.toFixed(2)),
      taxAmount: Number(taxAmount.toFixed(2)),
      discountAmount: Number(discountAmount.toFixed(2)),
      totalAmount: Number(totalAmount.toFixed(2)),
      sharedCartCount,
      sharedCartSubtotal: Number(sharedCartSubtotal.toFixed(2)),
      sharedCartTax: Number(sharedCartTax.toFixed(2)),
      sharedCartTotal: Number((sharedCartSubtotal + sharedCartTax).toFixed(2)),
    },
  };
}

export async function listTableSessions(filters: {
  status?: 'ACTIVE' | 'CLOSED' | 'ALL';
  limit?: number;
}) {
  const limit = Math.min(100, Math.max(10, filters.limit || 50));
  const where: Prisma.TableSessionWhereInput =
    filters.status === 'ACTIVE'
      ? { status: { in: [...ACTIVE_SESSION_STATUSES] } }
      : filters.status === 'CLOSED'
      ? { status: 'CLOSED' }
      : {};

  const rows = await prisma.tableSession.findMany({
    where,
    orderBy: { openedAt: 'desc' },
    take: limit,
    include: {
      table: { select: { id: true, tableNumber: true, label: true } },
      guest: { select: { id: true, fullName: true, email: true, phone: true } },
      participants: {
        select: { id: true, isCreator: true, revokedAt: true },
      },
      sharedCartItems: {
        select: { quantity: true, unitPrice: true },
      },
      orders: {
        where: { status: { not: 'CANCELLED' } },
        select: { id: true, totalAmount: true, status: true },
      },
    },
  });

  return rows.map((s) => {
    const ordersTotal = s.orders.reduce((sum, o) => sum + Number(o.totalAmount), 0);
    const sharedCartCount = s.sharedCartItems.reduce((sum, c) => sum + c.quantity, 0);
    const sharedCartTotal = s.sharedCartItems.reduce(
      (sum, c) => sum + Number(c.unitPrice) * c.quantity,
      0
    );
    return {
      id: s.id,
      sessionCode: s.sessionCode,
      tableId: s.tableId,
      tableNumber: s.table.tableNumber,
      tableLabel: s.table.label,
      guestCount: s.guestCount,
      status: s.status,
      source: s.source,
      creatorName: s.creatorName ?? s.guest?.fullName ?? null,
      creatorEmail: s.creatorEmail ?? s.guest?.email ?? null,
      creatorPhone: s.creatorPhone ?? s.guest?.phone ?? null,
      participantCount: s.participants.length,
      activeParticipantsCount: s.participants.filter((p) => !p.revokedAt).length,
      sharedCartCount,
      sharedCartTotal: Number(sharedCartTotal.toFixed(2)),
      orderCount: s.orders.length,
      ordersTotal: Number(ordersTotal.toFixed(2)),
      openedAt: s.openedAt.toISOString(),
      closedAt: s.closedAt ? s.closedAt.toISOString() : null,
    };
  });
}

export async function updateSessionGuests(params: {
  sessionId: string;
  guestCount: number;
  guestName?: string;
  guestPhone?: string;
  notes?: string;
  actorEmployeeId: string;
  terminalId: string | null;
  ipAddress: string;
}) {
  const existing = await prisma.tableSession.findUnique({ where: { id: params.sessionId } });
  if (!existing) throw new NotFoundError('Dining session not found');
  if (existing.status === 'CLOSED') {
    throw new BadRequestError('Cannot edit guests on a closed dining session');
  }

  const updated = await prisma.$transaction(async (tx) => {
    let guestId = existing.guestId;
    if (params.guestPhone?.trim()) {
      const g = await tx.guest.upsert({
        where: { phone: params.guestPhone.trim() },
        create: { fullName: params.guestName?.trim() || 'Guest', phone: params.guestPhone.trim() },
        update: { ...(params.guestName?.trim() ? { fullName: params.guestName.trim() } : {}) },
      });
      guestId = g.id;
    } else if (params.guestName?.trim()) {
      if (guestId) {
        await tx.guest.update({
          where: { id: guestId },
          data: { fullName: params.guestName.trim() },
        });
      } else {
        const g = await tx.guest.create({ data: { fullName: params.guestName.trim() } });
        guestId = g.id;
      }
    }

    const row = await tx.tableSession.update({
      where: { id: existing.id },
      data: {
        guestCount: params.guestCount,
        guestId,
        ...(params.notes !== undefined ? { notes: params.notes } : {}),
      },
    });

    await recordAuditLog(tx, {
      actorEmployeeId: params.actorEmployeeId,
      terminalId: params.terminalId,
      action: 'SESSION_GUESTS_UPDATED',
      entityType: 'TableSession',
      entityId: existing.id,
      beforeJson: { guestCount: existing.guestCount },
      afterJson: { guestCount: params.guestCount },
      ipAddress: params.ipAddress,
    });

    return row;
  });

  wsHub.broadcast('session:updated', { sessionId: updated.id });
  wsHub.broadcast('table:updated', { tableId: updated.tableId });
  return updated;
}

export async function transferSession(params: {
  sessionId: string;
  targetTableId: string;
  reason?: string;
  actorEmployeeId: string;
  terminalId: string | null;
  ipAddress: string;
}) {
  const result = await prisma.$transaction(async (tx) => {
    const session = await tx.tableSession.findUnique({
      where: { id: params.sessionId },
      include: {
        sessionTables: { where: { isActive: true } },
        orders: { where: { status: { not: 'CANCELLED' } }, select: { id: true } },
      },
    });
    if (!session) throw new NotFoundError('Dining session not found');
    if (!(ACTIVE_SESSION_STATUSES as readonly string[]).includes(session.status)) {
      throw new BadRequestError(`Cannot transfer session with status ${session.status}`);
    }
    if (session.tableId === params.targetTableId) {
      throw new BadRequestError('Target table is already the primary table of this session');
    }

    const targetRows = await tx.$queryRaw<
      { id: string; status: TableStatus; table_number: string; is_active: boolean }[]
    >`
      SELECT id, status, table_number, is_active FROM "tables"
      WHERE id = ${params.targetTableId}::uuid AND deleted_at IS NULL
      FOR UPDATE;
    `;
    const target = targetRows[0];
    if (!target || !target.is_active) throw new NotFoundError('Target table not found');
    if (target.status !== 'AVAILABLE' && target.status !== 'RESERVED') {
      throw new ConflictError(`Target table ${target.table_number} is not available (${target.status})`);
    }

    const targetLink = await tx.sessionTable.findFirst({
      where: { tableId: target.id, isActive: true },
    });
    if (targetLink) {
      throw new ConflictError(`Target table ${target.table_number} already holds an active session`);
    }

    const oldTableIds = session.sessionTables.map((st) => st.tableId);
    await tx.sessionTable.updateMany({
      where: { sessionId: session.id, isActive: true },
      data: { isActive: false, releasedAt: new Date() },
    });

    const releaseStatus: TableStatus = session.orders.length > 0 ? 'CLEANING' : 'AVAILABLE';
    await tx.diningTable.updateMany({
      where: { id: { in: oldTableIds } },
      data: { status: releaseStatus, mergedIntoTableId: null },
    });

    await tx.sessionTable.upsert({
      where: { sessionId_tableId: { sessionId: session.id, tableId: target.id } },
      create: { sessionId: session.id, tableId: target.id, isPrimary: true, isActive: true },
      update: { isPrimary: true, isActive: true, releasedAt: null },
    });

    await tx.diningTable.update({
      where: { id: target.id },
      data: {
        status:
          session.status === 'BILLING' || session.status === 'BILL_REQUESTED'
            ? 'BILL_REQUESTED'
            : 'OCCUPIED',
        mergedIntoTableId: null,
      },
    });

    const updated = await tx.tableSession.update({
      where: { id: session.id },
      data: { tableId: target.id },
    });

    await tx.order.updateMany({
      where: { sessionId: session.id },
      data: { tableId: target.id },
    });

    await recordAuditLog(tx, {
      actorEmployeeId: params.actorEmployeeId,
      terminalId: params.terminalId,
      action: 'SESSION_TRANSFERRED',
      entityType: 'TableSession',
      entityId: session.id,
      reason: params.reason ?? null,
      beforeJson: { fromTableIds: oldTableIds },
      afterJson: { toTableId: target.id, toTableNumber: target.table_number },
      ipAddress: params.ipAddress,
    });

    return updated;
  });

  wsHub.broadcast('table:updated', { sessionId: result.id });
  wsHub.broadcast('session:updated', { sessionId: result.id });
  return result;
}

export async function mergeTablesIntoSession(params: {
  sessionId: string;
  secondaryTableIds: string[];
  actorEmployeeId: string;
  terminalId: string | null;
  ipAddress: string;
}) {
  const uniqueIds = Array.from(new Set(params.secondaryTableIds));
  const result = await prisma.$transaction(async (tx) => {
    const session = await tx.tableSession.findUnique({ where: { id: params.sessionId } });
    if (!session) throw new NotFoundError('Dining session not found');
    if (session.status !== 'OPEN' && session.status !== 'ORDERING' && session.status !== 'REOPENED') {
      throw new BadRequestError('Tables can only be merged into an OPEN, ORDERING, or REOPENED session');
    }

    for (const secId of uniqueIds) {
      if (secId === session.tableId) {
        throw new BadRequestError('Cannot merge primary table with itself');
      }
      const locked = await tx.$queryRaw<
        { id: string; status: TableStatus; table_number: string; is_active: boolean }[]
      >`
        SELECT id, status, table_number, is_active FROM "tables"
        WHERE id = ${secId}::uuid AND deleted_at IS NULL
        FOR UPDATE;
      `;
      const sec = locked[0];
      if (!sec || !sec.is_active) throw new NotFoundError(`Table ${secId} not found`);
      if (sec.status !== 'AVAILABLE' && sec.status !== 'RESERVED') {
        throw new ConflictError(`Table ${sec.table_number} is currently ${sec.status}`);
      }

      const activeLink = await tx.sessionTable.findFirst({
        where: { tableId: sec.id, isActive: true },
      });
      if (activeLink) {
        throw new ConflictError(`Table ${sec.table_number} already has an active session`);
      }

      await tx.sessionTable.upsert({
        where: { sessionId_tableId: { sessionId: session.id, tableId: sec.id } },
        create: { sessionId: session.id, tableId: sec.id, isPrimary: false, isActive: true },
        update: { isPrimary: false, isActive: true, releasedAt: null },
      });

      await tx.diningTable.update({
        where: { id: sec.id },
        data: { status: 'OCCUPIED', mergedIntoTableId: session.tableId },
      });
    }

    await recordAuditLog(tx, {
      actorEmployeeId: params.actorEmployeeId,
      terminalId: params.terminalId,
      action: 'TABLES_MERGED',
      entityType: 'TableSession',
      entityId: session.id,
      afterJson: { primaryTableId: session.tableId, mergedTableIds: uniqueIds },
      ipAddress: params.ipAddress,
    });

    return getSessionDetailInTx(tx, session.id);
  });

  wsHub.broadcast('table:updated', { sessionId: params.sessionId });
  wsHub.broadcast('session:updated', { sessionId: params.sessionId });
  return result;
}

async function getSessionDetailInTx(tx: Prisma.TransactionClient, sessionId: string) {
  return tx.tableSession.findUniqueOrThrow({
    where: { id: sessionId },
    include: {
      sessionTables: { where: { isActive: true }, include: { table: true } },
    },
  });
}

export async function splitMergedTable(params: {
  sessionId: string;
  tableId: string;
  actorEmployeeId: string;
  terminalId: string | null;
  ipAddress: string;
}) {
  const res = await prisma.$transaction(async (tx) => {
    const session = await tx.tableSession.findUnique({ where: { id: params.sessionId } });
    if (!session) throw new NotFoundError('Dining session not found');
    if (session.tableId === params.tableId) {
      throw new BadRequestError('Cannot split the primary table from its active session');
    }

    const link = await tx.sessionTable.findUnique({
      where: { sessionId_tableId: { sessionId: session.id, tableId: params.tableId } },
    });
    if (!link || !link.isActive) {
      throw new NotFoundError('Table is not actively merged into this session');
    }

    await tx.sessionTable.update({
      where: { sessionId_tableId: { sessionId: session.id, tableId: params.tableId } },
      data: { isActive: false, releasedAt: new Date() },
    });

    await tx.diningTable.update({
      where: { id: params.tableId },
      data: { status: 'AVAILABLE', mergedIntoTableId: null },
    });

    await recordAuditLog(tx, {
      actorEmployeeId: params.actorEmployeeId,
      terminalId: params.terminalId,
      action: 'TABLE_SPLIT_FROM_SESSION',
      entityType: 'TableSession',
      entityId: session.id,
      afterJson: { splitTableId: params.tableId },
      ipAddress: params.ipAddress,
    });

    return getSessionDetailInTx(tx, session.id);
  });

  wsHub.broadcast('table:updated', { sessionId: params.sessionId, tableId: params.tableId });
  wsHub.broadcast('session:updated', { sessionId: params.sessionId });
  return res;
}

export async function closeTableSession(params: {
  sessionId: string;
  actorEmployeeId: string;
  terminalId: string | null;
  ipAddress: string;
}) {
  const closed = await prisma.$transaction(async (tx) => {
    const session = await tx.tableSession.findUnique({
      where: { id: params.sessionId },
      include: {
        sessionTables: { where: { isActive: true } },
        orders: { where: { status: { not: 'CANCELLED' } } },
        invoices: { where: { status: { not: 'VOID' } } },
      },
    });
    if (!session) throw new NotFoundError('Dining session not found');
    if (session.status === 'CLOSED') {
      throw new BadRequestError('Dining session is already closed');
    }

    const hasActiveOrders = session.orders.length > 0;
    if (hasActiveOrders) {
      if (session.invoices.length === 0) {
        throw new ConflictError(
          'Cannot close session with active orders until a consolidated bill is generated and settled'
        );
      }
      const totalBilled = session.invoices.reduce((acc, inv) => acc + Number(inv.grandTotal), 0);
      const totalPaid = session.invoices.reduce((acc, inv) => acc + Number(inv.paidAmount), 0);
      if (totalBilled - totalPaid > 0.01 || session.invoices.some((inv) => inv.status !== 'PAID')) {
        throw new ConflictError(
          `Outstanding balance of ₹${(totalBilled - totalPaid).toFixed(2)} must be settled before closing`
        );
      }
    }

    const nextTableStatus: TableStatus = hasActiveOrders ? 'CLEANING' : 'AVAILABLE';
    const linkedIds = session.sessionTables.map((st) => st.tableId);
    if (!linkedIds.includes(session.tableId)) linkedIds.push(session.tableId);

    const updatedSession = await tx.tableSession.update({
      where: { id: session.id },
      data: {
        status: 'CLOSED',
        closedAt: new Date(),
        closedByEmployeeId: params.actorEmployeeId,
        cartVersion: { increment: 1 },
      },
    });

    await tx.tableSessionParticipant.updateMany({
      where: { sessionId: session.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });

    await tx.sharedCartItem.deleteMany({
      where: { sessionId: session.id },
    });

    await tx.sessionTable.updateMany({
      where: { sessionId: session.id, isActive: true },
      data: { isActive: false, releasedAt: new Date() },
    });

    await tx.diningTable.updateMany({
      where: { id: { in: linkedIds } },
      data: { status: nextTableStatus, mergedIntoTableId: null },
    });

    await recordAuditLog(tx, {
      actorEmployeeId: params.actorEmployeeId,
      terminalId: params.terminalId,
      action: 'SESSION_CLOSED',
      entityType: 'TableSession',
      entityId: session.id,
      afterJson: {
        sessionCode: session.sessionCode,
        releasedTablesCount: linkedIds.length,
        resultingTableStatus: nextTableStatus,
      },
      ipAddress: params.ipAddress,
    });

    return updatedSession;
  });

  wsHub.closeQrSession(closed.id, 'Dining session has been closed by staff');
  wsHub.broadcast('session:closed', { sessionId: closed.id });
  wsHub.broadcast('table:updated', { sessionId: closed.id });
  wsHub.broadcast('session:updated', { sessionId: closed.id, status: 'CLOSED' });
  return closed;
}

export async function reopenTableSession(params: {
  sessionId: string;
  reason: string;
  actorEmployeeId: string;
  terminalId: string | null;
  ipAddress: string;
}) {
  try {
    const reopened = await prisma.$transaction(async (tx) => {
      const session = await tx.tableSession.findUnique({ where: { id: params.sessionId } });
      if (!session) throw new NotFoundError('Dining session not found');
      if (session.status !== 'CLOSED' && session.status !== 'PAID') {
        throw new BadRequestError('Only CLOSED or PAID sessions can be reopened');
      }

      const activeOnTable = await tx.sessionTable.findFirst({
        where: { tableId: session.tableId, isActive: true },
      });
      if (activeOnTable) {
        throw new ConflictError('Cannot reopen session: the table is already occupied by another session');
      }

      await tx.sessionTable.upsert({
        where: { sessionId_tableId: { sessionId: session.id, tableId: session.tableId } },
        create: { sessionId: session.id, tableId: session.tableId, isPrimary: true, isActive: true },
        update: { isPrimary: true, isActive: true, releasedAt: null },
      });

      await tx.diningTable.update({
        where: { id: session.tableId },
        data: { status: 'OCCUPIED' },
      });

      const updated = await tx.tableSession.update({
        where: { id: session.id },
        data: {
          status: 'REOPENED',
          reopenedAt: new Date(),
          reopenedByEmployeeId: params.actorEmployeeId,
        },
      });

      await recordAuditLog(tx, {
        actorEmployeeId: params.actorEmployeeId,
        terminalId: params.terminalId,
        action: 'SESSION_REOPENED',
        entityType: 'TableSession',
        entityId: session.id,
        reason: params.reason,
        afterJson: { sessionCode: session.sessionCode },
        ipAddress: params.ipAddress,
      });

      return updated;
    });

    wsHub.broadcast('table:updated', { tableId: reopened.tableId });
    wsHub.broadcast('session:updated', { sessionId: reopened.id, status: 'REOPENED' });
    return reopened;
  } catch (err) {
    if (isPrismaUniqueError(err)) {
      throw new ConflictError('Table currently has another active session');
    }
    throw err;
  }
}

