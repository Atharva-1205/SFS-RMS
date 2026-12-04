import crypto from 'node:crypto';
import {
  ACTIVE_SESSION_STATUSES_LIST,
  ORDERABLE_SESSION_STATUSES_LIST,
  type CustomerContactInput,
} from '@sfs-rms/shared';
import { OrderStatus, Prisma, TableStatus } from '@prisma/client';
import { prisma } from '../../db/prisma.js';
import { hashQrParticipantToken, wsHub } from '../../realtime/wsHub.js';
import {
  AppError,
  BadRequestError,
  ConflictError,
  NotFoundError,
} from '../../utils/AppError.js';
import { nextSequenceNumber } from '../../utils/sequences.js';
import { recordAuditLog } from '../audit/audit.service.js';
import { isPrismaUniqueError } from '../tables/tables.service.js';
import {
  dispatchIncrementalKotsInTx,
  hashTrackingToken,
  recalculateOrderTotalsInTx,
  resolveMenuAndTotals,
} from '../orders/orders.service.js';

const PARTICIPANT_TOKEN_REGEX = /^[A-Za-z0-9_-]{16,128}$/;

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function cleanPhoneNumber(raw: string): string {
  return raw.trim().replace(/[\s\-().]/g, '');
}

function generateRawToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

function isOrderableStatus(status: string): boolean {
  return (ORDERABLE_SESSION_STATUSES_LIST as readonly string[]).includes(status);
}

function buildCartItemKey(params: {
  menuItemId: string;
  variantId?: string | null;
  addonIds?: string[];
  notes?: string | null;
}): string {
  const sortedAddons = Array.from(new Set(params.addonIds ?? [])).sort().join(',');
  const cleanNotes = (params.notes ?? '').trim();
  const notesDigest = cleanNotes
    ? crypto.createHash('sha1').update(cleanNotes).digest('hex').slice(0, 12)
    : 'none';
  return `${params.menuItemId}:${params.variantId || 'base'}:${sortedAddons}:${notesDigest}`;
}

export interface SerializedSharedCartItem {
  id: string;
  menuItemId: string;
  variantId: string | null;
  addonIds: string[];
  addonNames: string[];
  itemName: string;
  variantName: string | null;
  unitPrice: number;
  taxRatePercent: number;
  isTaxInclusive: boolean;
  isAvailable: boolean;
  quantity: number;
  subtotal: number;
  estTax: number;
  lineTotal: number;
  notes: string | null;
  version: number;
  addedByParticipantId: string;
  addedByName: string;
  updatedByParticipantId: string | null;
  updatedByName: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SerializedSharedCart {
  items: SerializedSharedCartItem[];
  totalCount: number;
  subtotal: number;
  estTax: number;
  total: number;
}

export async function buildSharedCartStateInTx(
  tx: Prisma.TransactionClient,
  sessionId: string
): Promise<SerializedSharedCart> {
  const [settings, rows] = await Promise.all([
    tx.restaurantSetting.findUnique({
      where: { singletonKey: 'DEFAULT' },
      include: { defaultTaxConfig: true },
    }),
    tx.sharedCartItem.findMany({
      where: { sessionId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      include: {
        menuItem: {
          select: {
            id: true,
            basePrice: true,
            isAvailable: true,
            availabilityStatus: true,
            displayOnQrMenu: true,
            isActive: true,
            deletedAt: true,
            category: { select: { isActive: true, deletedAt: true } },
            itemAddons: { include: { addon: { select: { id: true, price: true, isActive: true } } } },
            taxConfig: true,
          },
        },
        variant: { select: { id: true, price: true, isActive: true } },
        addedByParticipant: {
          select: { id: true, displayName: true, isCreator: true },
        },
        updatedByParticipant: {
          select: { id: true, displayName: true },
        },
      },
    }),
  ]);

  let totalCount = 0;
  let subtotal = 0;
  let estTax = 0;
  let total = 0;

  const items: SerializedSharedCartItem[] = rows.map((row) => {
    // Re-read live authoritative RMS price for active unsubmitted cart items
    const baseOrVariantPrice =
      row.variant && row.variant.isActive
        ? Number(row.variant.price)
        : Number(row.menuItem.basePrice);
    const addonPriceMap = new Map(
      row.menuItem.itemAddons
        .filter((ia) => ia.addon.isActive)
        .map((ia) => [ia.addonId, Number(ia.addon.price)])
    );
    const liveAddonSum = row.addonIds.reduce(
      (sum, addonId) => sum + (addonPriceMap.get(addonId) ?? 0),
      0
    );
    const unitPrice = round2(baseOrVariantPrice + liveAddonSum);
    const grossLine = round2(unitPrice * row.quantity);
    const taxCfg = row.menuItem.taxConfig ?? settings?.defaultTaxConfig ?? null;
    const taxRatePercent = taxCfg
      ? Number(taxCfg.cgstRate) + Number(taxCfg.sgstRate) + Number(taxCfg.otherTaxRate)
      : Number(row.taxRate);
    const isInclusive = Boolean(taxCfg?.isInclusive);

    let lineSub = grossLine;
    let lineTax = 0;
    let lineTotal = grossLine;
    if (taxRatePercent > 0) {
      if (isInclusive) {
        lineSub = round2(grossLine / (1 + taxRatePercent / 100));
        lineTax = round2(grossLine - lineSub);
        lineTotal = grossLine;
      } else {
        lineSub = grossLine;
        lineTax = round2(lineSub * (taxRatePercent / 100));
        lineTotal = round2(lineSub + lineTax);
      }
    }

    totalCount += row.quantity;
    subtotal = round2(subtotal + lineSub);
    estTax = round2(estTax + lineTax);
    total = round2(total + lineTotal);

    return {
      id: row.id,
      menuItemId: row.menuItemId,
      variantId: row.variantId,
      addonIds: row.addonIds,
      addonNames: row.addonNamesSnapshot,
      itemName: row.itemNameSnapshot,
      variantName: row.variantNameSnapshot,
      unitPrice,
      taxRatePercent,
      isTaxInclusive: isInclusive,
      isAvailable:
        Boolean(row.menuItem.isAvailable) &&
        row.menuItem.availabilityStatus === 'AVAILABLE' &&
        Boolean(row.menuItem.displayOnQrMenu) &&
        Boolean(row.menuItem.isActive) &&
        !row.menuItem.deletedAt &&
        Boolean(row.menuItem.category.isActive) &&
        !row.menuItem.category.deletedAt,
      quantity: row.quantity,
      subtotal: lineSub,
      estTax: lineTax,
      lineTotal,
      notes: row.notes,
      version: row.version,
      addedByParticipantId: row.addedByParticipantId,
      addedByName: row.addedByParticipant?.displayName || row.addedByNameSnapshot,
      updatedByParticipantId: row.updatedByParticipantId,
      updatedByName: row.updatedByParticipant?.displayName || null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  });

  return { items, totalCount, subtotal, estTax, total };
}

export async function serializeQrSessionStateInTx(
  tx: Prisma.TransactionClient,
  sessionId: string,
  participantId: string | null
) {
  const session = await tx.tableSession.findUnique({
    where: { id: sessionId },
    include: {
      table: {
        include: {
          floor: { select: { name: true } },
        },
      },
      guest: { select: { fullName: true } },
      participants: {
        where: { revokedAt: null },
        orderBy: [{ isCreator: 'desc' }, { joinedAt: 'asc' }],
        select: {
          id: true,
          displayName: true,
          isCreator: true,
          joinedAt: true,
        },
      },
      orders: {
        orderBy: { createdAt: 'desc' },
        include: {
          items: {
            orderBy: { createdAt: 'asc' },
            include: { modifiers: true },
          },
          kotTickets: {
            orderBy: { createdAt: 'asc' },
            include: { station: { select: { name: true } } },
          },
        },
      },
    },
  });

  if (!session) return null;

  const cart = await buildSharedCartStateInTx(tx, session.id);
  const currentParticipant = participantId
    ? session.participants.find((p) => p.id === participantId) ?? null
    : null;
  const canOrder = isOrderableStatus(session.status);

  return {
    session: {
      id: session.id,
      sessionCode: session.sessionCode,
      tableNumber: session.table.tableNumber,
      tableLabel: session.table.label,
      floorName: session.table.floor.name,
      capacity: session.table.capacity,
      status: session.status,
      guestCount: session.guestCount,
      creatorName:
        session.creatorName || session.guest?.fullName || session.guestLabel || 'Table Host',
      cartVersion: session.cartVersion,
      openedAt: session.openedAt.toISOString(),
      canOrder,
      reason: canOrder
        ? null
        : session.status === 'CLOSED'
        ? 'This dining session has been closed by staff.'
        : session.status === 'PAID'
        ? 'Payment has been completed for this dining session.'
        : 'Billing is currently in progress for this table. Please speak with your steward to add more items.',
    },
    currentParticipant: currentParticipant
      ? {
          id: currentParticipant.id,
          displayName: currentParticipant.displayName,
          isCreator: currentParticipant.isCreator,
        }
      : null,
    participantCount: session.participants.length,
    participants: session.participants.map((p) => ({
      id: p.id,
      displayName: p.displayName,
      isCreator: p.isCreator,
      joinedAt: p.joinedAt.toISOString(),
    })),
    cartVersion: session.cartVersion,
    cart,
    orders: session.orders.map((order) => ({
      orderNumber: order.orderNumber,
      tableNumber: session.table.tableNumber,
      status: order.status,
      source: order.source,
      guestLabel: order.guestLabel,
      notes: order.notes,
      subtotal: Number(order.subtotal),
      taxAmount: Number(order.taxAmount),
      discountAmount: Number(order.discountAmount),
      totalAmount: Number(order.totalAmount),
      createdAt: order.createdAt.toISOString(),
      updatedAt: order.updatedAt.toISOString(),
      kotSummary: order.kotTickets.map((k) => ({
        kotNumber: k.kotNumber,
        status: k.status,
        stationName: k.station.name,
      })),
      items: order.items.map((it) => ({
        name: it.itemNameSnapshot,
        variant: it.variantNameSnapshot,
        addedByName: it.addedByNameSnapshot,
        quantity: Math.max(0, it.quantity - it.cancelledQuantity),
        orderedQuantity: it.quantity,
        cancelledQuantity: it.cancelledQuantity,
        status: it.status,
        notes: it.notes,
        lineTotal: Number(it.lineTotal),
        modifiers: it.modifiers.map((m) => ({
          name: m.nameSnapshot,
          price: Number(m.price),
        })),
      })),
    })),
  };
}

export async function getQrSessionSyncSnapshot(sessionId: string, participantId: string) {
  return prisma.$transaction(async (tx) => {
    const participant = await tx.tableSessionParticipant.findUnique({
      where: { id: participantId },
      select: { id: true, sessionId: true, revokedAt: true },
    });
    if (!participant || participant.revokedAt || participant.sessionId !== sessionId) {
      return null;
    }
    return serializeQrSessionStateInTx(tx, sessionId, participantId);
  });
}

async function resolveTableByNumberInTx(tx: Prisma.TransactionClient, tableNumber: string) {
  const clean = tableNumber.trim();
  const matched = await tx.diningTable.findFirst({
    where: {
      deletedAt: null,
      isActive: true,
      tableNumber: { equals: clean, mode: 'insensitive' },
    },
    select: { id: true },
  });
  if (!matched) {
    throw new AppError(
      `Table "${clean}" was not found. Please check the table number on your standee or ask our staff.`,
      404,
      'TABLE_NOT_FOUND'
    );
  }

  const locked = await tx.$queryRaw<
    { id: string; table_number: string; label: string; capacity: number; status: TableStatus; is_active: boolean }[]
  >`
    SELECT id, table_number, label, capacity, status, is_active
    FROM "tables"
    WHERE id = ${matched.id}::uuid AND deleted_at IS NULL
    FOR UPDATE;
  `;
  const table = locked[0];
  if (!table || !table.is_active) {
    throw new AppError(`Table "${clean}" is currently unavailable.`, 404, 'TABLE_NOT_FOUND');
  }
  return table;
}

async function findActiveSessionForTableInTx(tx: Prisma.TransactionClient, tableId: string) {
  const direct = await tx.tableSession.findFirst({
    where: {
      tableId,
      status: { in: [...ACTIVE_SESSION_STATUSES_LIST] },
    },
    orderBy: { openedAt: 'desc' },
  });
  if (direct) return direct;

  const link = await tx.sessionTable.findFirst({
    where: {
      tableId,
      isActive: true,
      session: { status: { in: [...ACTIVE_SESSION_STATUSES_LIST] } },
    },
    include: { session: true },
  });
  return link?.session ?? null;
}

async function requireActiveParticipantInTx(tx: Prisma.TransactionClient, rawToken: string) {
  const trimmed = rawToken.trim();
  if (!PARTICIPANT_TOKEN_REGEX.test(trimmed)) {
    throw new AppError('Invalid or missing participant token', 401, 'PARTICIPANT_TOKEN_INVALID');
  }

  const tokenHash = hashQrParticipantToken(trimmed);
  const participant = await tx.tableSessionParticipant.findUnique({
    where: { tokenHash },
    include: {
      session: {
        select: { id: true, status: true, sessionCode: true, tableId: true, cartVersion: true },
      },
    },
  });

  if (!participant) {
    throw new AppError('Participant session token is invalid', 401, 'PARTICIPANT_TOKEN_INVALID');
  }

  if (participant.session.status === 'CLOSED' || participant.revokedAt) {
    throw new AppError(
      'This dining session has been closed. Please start or join a new table session.',
      403,
      'SESSION_CLOSED'
    );
  }

  // Lock parent session row to serialize concurrent cart / submit mutations
  const lockedSess = await tx.$queryRaw<{ id: string; status: string; cart_version: number }[]>`
    SELECT id, status, cart_version
    FROM "table_sessions"
    WHERE id = ${participant.sessionId}::uuid
    FOR UPDATE;
  `;
  const sessionRow = lockedSess[0];
  if (!sessionRow || sessionRow.status === 'CLOSED') {
    throw new AppError(
      'This dining session has been closed. Please start or join a new table session.',
      403,
      'SESSION_CLOSED'
    );
  }

  await tx.tableSessionParticipant.update({
    where: { id: participant.id },
    data: { lastSeenAt: new Date() },
  });

  return {
    participant,
    sessionRow,
  };
}

export async function getPublicTableStatus(tableNumber: string) {
  const clean = tableNumber.trim();
  const table = await prisma.diningTable.findFirst({
    where: {
      deletedAt: null,
      isActive: true,
      tableNumber: { equals: clean, mode: 'insensitive' },
    },
    include: {
      floor: { select: { name: true } },
    },
  });

  if (!table) {
    throw new AppError(`Table "${clean}" was not found in the RMS.`, 404, 'TABLE_NOT_FOUND');
  }

  const activeSession = await prisma.$transaction((tx) => findActiveSessionForTableInTx(tx, table.id));
  const hasActiveSession = Boolean(activeSession);
  const sessionStatus = activeSession?.status ?? null;
  const canJoin = Boolean(activeSession && isOrderableStatus(activeSession.status));
  const canCreate =
    !activeSession && (table.status === 'AVAILABLE' || table.status === 'RESERVED');

  return {
    table: {
      tableNumber: table.tableNumber,
      label: table.label,
      capacity: table.capacity,
      floorName: table.floor.name,
      status: table.status,
    },
    hasActiveSession,
    sessionStatus,
    sessionCode: activeSession?.sessionCode ?? null,
    guestCount: activeSession?.guestCount ?? null,
    canJoin,
    canCreate,
  };
}

export async function createQrTableSession(params: {
  tableNumber: string;
  guestCount: number;
  customer: CustomerContactInput;
  ipAddress: string;
}) {
  const rawToken = generateRawToken();
  const tokenHash = hashQrParticipantToken(rawToken);
  const cleanName = params.customer.name.trim();
  const cleanEmail = params.customer.email.trim().toLowerCase();
  const cleanPhone = cleanPhoneNumber(params.customer.phone);

  const runCreate = async () =>
    prisma.$transaction(async (tx) => {
      const table = await resolveTableByNumberInTx(tx, params.tableNumber);

      if (table.status === 'OUT_OF_SERVICE' || table.status === 'CLEANING') {
        throw new AppError(
          `Table ${table.table_number} is currently ${table.status.toLowerCase().replace('_', ' ')}. Please ask our staff for assistance.`,
          409,
          'TABLE_UNAVAILABLE',
          { tableNumber: table.table_number, status: table.status }
        );
      }

      const existing = await findActiveSessionForTableInTx(tx, table.id);
      if (existing) {
        throw new AppError(
          `An active session (${existing.sessionCode}) already exists for Table ${table.table_number}. Join the existing session instead.`,
          409,
          'ACTIVE_SESSION_EXISTS',
          {
            tableNumber: table.table_number,
            sessionCode: existing.sessionCode,
            status: existing.status,
            guestCount: existing.guestCount,
            canJoin: isOrderableStatus(existing.status),
          }
        );
      }

      if (table.status !== 'AVAILABLE' && table.status !== 'RESERVED') {
        throw new AppError(
          `Table ${table.table_number} is currently ${table.status.toLowerCase().replace('_', ' ')}.`,
          409,
          'TABLE_UNAVAILABLE',
          { tableNumber: table.table_number, status: table.status }
        );
      }

      const guest = await tx.guest.upsert({
        where: { phone: cleanPhone },
        create: { fullName: cleanName, phone: cleanPhone, email: cleanEmail },
        update: { fullName: cleanName, email: cleanEmail },
      });

      const sessionCode = await nextSequenceNumber(tx, 'SES');
      const created = await tx.tableSession.create({
        data: {
          sessionCode,
          tableId: table.id,
          guestId: guest.id,
          openedByEmployeeId: null,
          guestCount: params.guestCount,
          status: 'OPEN',
          source: 'CUSTOMER_QR',
          guestLabel: cleanName,
          creatorName: cleanName,
          creatorEmail: cleanEmail,
          creatorPhone: cleanPhone,
          cartVersion: 1,
          sessionTables: {
            create: {
              tableId: table.id,
              isPrimary: true,
              isActive: true,
            },
          },
        },
      });

      const participant = await tx.tableSessionParticipant.create({
        data: {
          sessionId: created.id,
          guestId: guest.id,
          displayName: cleanName,
          isCreator: true,
          tokenHash,
        },
      });

      await tx.diningTable.update({
        where: { id: table.id },
        data: { status: 'OCCUPIED' },
      });

      await recordAuditLog(tx, {
        actorEmployeeId: null,
        terminalId: null,
        action: 'SESSION_OPENED',
        entityType: 'TableSession',
        entityId: created.id,
        afterJson: {
          sessionCode: created.sessionCode,
          tableNumber: table.table_number,
          guestCount: created.guestCount,
          source: 'CUSTOMER_QR',
          creatorName: cleanName,
        },
        ipAddress: params.ipAddress,
      });

      const state = await serializeQrSessionStateInTx(tx, created.id, participant.id);
      return { sessionId: created.id, tableId: table.id, state };
    });

  let outcome;
  try {
    outcome = await runCreate();
  } catch (err) {
    if (isPrismaUniqueError(err)) {
      const fallbackInfo = await prisma.$transaction(async (tx) => {
        const table = await tx.diningTable.findFirst({
          where: {
            deletedAt: null,
            isActive: true,
            tableNumber: { equals: params.tableNumber.trim(), mode: 'insensitive' },
          },
        });
        if (!table) return null;
        const active = await findActiveSessionForTableInTx(tx, table.id);
        return active
          ? {
              tableNumber: table.tableNumber,
              sessionCode: active.sessionCode,
              status: active.status,
              guestCount: active.guestCount,
              canJoin: isOrderableStatus(active.status),
            }
          : null;
      });
      throw new AppError(
        fallbackInfo
          ? `An active session (${fallbackInfo.sessionCode}) already exists for Table ${fallbackInfo.tableNumber}. Join the existing session instead.`
          : 'An active session already exists for this table. Please join the existing session instead.',
        409,
        'ACTIVE_SESSION_EXISTS',
        fallbackInfo
      );
    }
    throw err;
  }

  wsHub.broadcast('table:updated', { tableId: outcome.tableId });
  wsHub.broadcast('session:updated', { sessionId: outcome.sessionId });

  return {
    participantToken: rawToken,
    state: outcome.state,
  };
}

export async function joinQrTableSession(params: {
  tableNumber: string;
  displayName?: string;
  ipAddress: string;
}) {
  const rawToken = generateRawToken();
  const tokenHash = hashQrParticipantToken(rawToken);

  const outcome = await prisma.$transaction(async (tx) => {
    const table = await resolveTableByNumberInTx(tx, params.tableNumber);
    const active = await findActiveSessionForTableInTx(tx, table.id);

    if (!active) {
      throw new AppError(
        `No active session has been opened for Table ${table.table_number} yet. Please wait for the session creator to start it or contact our staff.`,
        404,
        'NO_ACTIVE_SESSION',
        { tableNumber: table.table_number }
      );
    }

    // Lock the active session row
    await tx.$queryRaw`
      SELECT id FROM "table_sessions" WHERE id = ${active.id}::uuid FOR UPDATE;
    `;

    if (!isOrderableStatus(active.status)) {
      throw new AppError(
        `Table ${table.table_number} session (${active.sessionCode}) is currently ${active.status.toLowerCase()} and cannot accept new guests. Please speak with our staff.`,
        409,
        'SESSION_NOT_JOINABLE',
        { tableNumber: table.table_number, sessionCode: active.sessionCode, status: active.status }
      );
    }

    const existingCount = await tx.tableSessionParticipant.count({
      where: { sessionId: active.id },
    });

    const label = params.displayName?.trim() || `Guest ${existingCount + 1}`;
    const participant = await tx.tableSessionParticipant.create({
      data: {
        sessionId: active.id,
        displayName: label,
        isCreator: false,
        tokenHash,
      },
    });

    await recordAuditLog(tx, {
      actorEmployeeId: null,
      terminalId: null,
      action: 'QR_PARTICIPANT_JOINED',
      entityType: 'TableSession',
      entityId: active.id,
      afterJson: {
        sessionCode: active.sessionCode,
        tableNumber: table.table_number,
        participantName: label,
        totalParticipants: existingCount + 1,
      },
      ipAddress: params.ipAddress,
    });

    const state = await serializeQrSessionStateInTx(tx, active.id, participant.id);
    return {
      sessionId: active.id,
      participant: {
        id: participant.id,
        displayName: participant.displayName,
        isCreator: participant.isCreator,
        joinedAt: participant.joinedAt.toISOString(),
      },
      state,
    };
  });

  wsHub.broadcast('qr:participant_joined', {
    sessionId: outcome.sessionId,
    participant: outcome.participant,
    participantCount: outcome.state?.participantCount ?? 1,
  });
  wsHub.broadcast('session:updated', { sessionId: outcome.sessionId });
  void wsHub.pushQrSessionSync(outcome.sessionId, 'participant-joined');

  return {
    participantToken: rawToken,
    state: outcome.state,
  };
}

export async function getQrSessionStateForParticipant(participantToken: string) {
  return prisma.$transaction(async (tx) => {
    const { participant, sessionRow } = await requireActiveParticipantInTx(tx, participantToken);
    const state = await serializeQrSessionStateInTx(tx, sessionRow.id, participant.id);
    return state;
  });
}

export async function addSharedCartItem(params: {
  participantToken: string;
  menuItemId: string;
  variantId?: string | null;
  addonIds?: string[];
  quantity: number;
  notes?: string | null;
  expectedCartVersion?: number;
}) {
  const res = await prisma.$transaction(async (tx) => {
    const { participant, sessionRow } = await requireActiveParticipantInTx(tx, params.participantToken);

    if (!isOrderableStatus(sessionRow.status)) {
      throw new AppError(
        `Session is currently ${sessionRow.status.toLowerCase()} and cannot modify the cart.`,
        409,
        'SESSION_LOCKED_FOR_BILLING'
      );
    }

    if (
      params.expectedCartVersion !== undefined &&
      params.expectedCartVersion !== sessionRow.cart_version
    ) {
      const latest = await serializeQrSessionStateInTx(tx, sessionRow.id, participant.id);
      return { kind: 'conflict' as const, latest };
    }

    const resolvedLines = await resolveMenuAndTotals(
      tx,
      [
        {
          menuItemId: params.menuItemId,
          variantId: params.variantId,
          addonIds: params.addonIds,
          quantity: params.quantity,
          notes: params.notes,
        },
      ],
      { channel: 'CUSTOMER_QR' }
    );
    const resolved = resolvedLines[0];
    const cleanNotes = params.notes?.trim() || null;
    const sortedAddonIds = resolved.modifiers.map((m) => m.addonId).sort();
    const itemKey = buildCartItemKey({
      menuItemId: resolved.menuItemId,
      variantId: resolved.variantId,
      addonIds: sortedAddonIds,
      notes: cleanNotes,
    });
    const effectiveUnit = round2(
      resolved.unitPrice + resolved.modifiers.reduce((s, m) => s + m.price, 0)
    );

    const existingRow = await tx.sharedCartItem.findUnique({
      where: {
        sessionId_addedByParticipantId_itemKey: {
          sessionId: sessionRow.id,
          addedByParticipantId: participant.id,
          itemKey,
        },
      },
    });

    if (existingRow) {
      const nextQty = existingRow.quantity + params.quantity;
      if (nextQty > 50) {
        throw new BadRequestError('Maximum 50 units allowed for a single line item');
      }
      await tx.sharedCartItem.update({
        where: { id: existingRow.id },
        data: {
          quantity: nextQty,
          unitPrice: new Prisma.Decimal(effectiveUnit.toFixed(2)),
          taxRate: new Prisma.Decimal(resolved.taxRatePercent.toFixed(3)),
          updatedByParticipantId: participant.id,
          version: { increment: 1 },
        },
      });
    } else {
      await tx.sharedCartItem.create({
        data: {
          sessionId: sessionRow.id,
          menuItemId: resolved.menuItemId,
          variantId: resolved.variantId,
          addonIds: sortedAddonIds,
          addonNamesSnapshot: resolved.modifiers.map((m) => m.nameSnapshot),
          itemKey,
          itemNameSnapshot: resolved.itemName,
          variantNameSnapshot: resolved.variantName,
          unitPrice: new Prisma.Decimal(effectiveUnit.toFixed(2)),
          taxRate: new Prisma.Decimal(resolved.taxRatePercent.toFixed(3)),
          quantity: params.quantity,
          notes: cleanNotes,
          version: 1,
          addedByParticipantId: participant.id,
          updatedByParticipantId: participant.id,
          addedByNameSnapshot: participant.displayName,
        },
      });
    }

    const nextStatus =
      sessionRow.status === 'OPEN' || sessionRow.status === 'REOPENED'
        ? 'ORDERING'
        : sessionRow.status;

    const updatedSess = await tx.tableSession.update({
      where: { id: sessionRow.id },
      data: {
        status: nextStatus as 'OPEN' | 'ORDERING' | 'REOPENED',
        cartVersion: { increment: 1 },
      },
      select: { cartVersion: true, status: true },
    });

    const cart = await buildSharedCartStateInTx(tx, sessionRow.id);
    const state = await serializeQrSessionStateInTx(tx, sessionRow.id, participant.id);
    return {
      kind: 'ok' as const,
      sessionId: sessionRow.id,
      actorName: participant.displayName,
      cartVersion: updatedSess.cartVersion,
      sessionStatus: updatedSess.status,
      cart,
      state,
    };
  });

  if (res.kind === 'conflict') {
    throw new AppError(
      'Someone at your table just updated the cart. We refreshed the latest items.',
      409,
      'STALE_CART_STATE',
      res.latest
    );
  }

  wsHub.broadcastToQrSession(res.sessionId, 'cart:updated', {
    sessionId: res.sessionId,
    cartVersion: res.cartVersion,
    sessionStatus: res.sessionStatus,
    cart: res.cart,
    actorName: res.actorName,
  });
  wsHub.broadcast('cart:updated', {
    sessionId: res.sessionId,
    cartVersion: res.cartVersion,
  });
  wsHub.broadcast('session:updated', {
    sessionId: res.sessionId,
    status: res.sessionStatus,
  });

  return res.state;
}

export async function updateSharedCartItem(params: {
  participantToken: string;
  cartItemId: string;
  quantity: number;
  expectedVersion?: number;
  expectedCartVersion?: number;
}) {
  const res = await prisma.$transaction(async (tx) => {
    const { participant, sessionRow } = await requireActiveParticipantInTx(tx, params.participantToken);

    if (!isOrderableStatus(sessionRow.status)) {
      throw new AppError(
        `Session is currently ${sessionRow.status.toLowerCase()} and cannot modify the cart.`,
        409,
        'SESSION_LOCKED_FOR_BILLING'
      );
    }

    if (
      params.expectedCartVersion !== undefined &&
      params.expectedCartVersion !== sessionRow.cart_version
    ) {
      const latest = await serializeQrSessionStateInTx(tx, sessionRow.id, participant.id);
      return { kind: 'conflict' as const, latest };
    }

    const row = await tx.sharedCartItem.findFirst({
      where: { id: params.cartItemId, sessionId: sessionRow.id },
    });

    if (!row) {
      const latest = await serializeQrSessionStateInTx(tx, sessionRow.id, participant.id);
      return { kind: 'conflict' as const, latest };
    }

    if (params.expectedVersion !== undefined && row.version !== params.expectedVersion) {
      const latest = await serializeQrSessionStateInTx(tx, sessionRow.id, participant.id);
      return { kind: 'conflict' as const, latest };
    }

    if (params.quantity <= 0) {
      await tx.sharedCartItem.delete({ where: { id: row.id } });
    } else {
      // Verify item is still active and available before increasing or updating quantity
      if (params.quantity > row.quantity) {
        await resolveMenuAndTotals(
          tx,
          [
            {
              menuItemId: row.menuItemId,
              variantId: row.variantId,
              addonIds: row.addonIds,
              quantity: params.quantity,
              notes: row.notes,
            },
          ],
          { channel: 'CUSTOMER_QR' }
        );
      }

      await tx.sharedCartItem.update({
        where: { id: row.id },
        data: {
          quantity: params.quantity,
          updatedByParticipantId: participant.id,
          version: { increment: 1 },
        },
      });
    }

    const updatedSess = await tx.tableSession.update({
      where: { id: sessionRow.id },
      data: { cartVersion: { increment: 1 } },
      select: { cartVersion: true, status: true },
    });

    const cart = await buildSharedCartStateInTx(tx, sessionRow.id);
    const state = await serializeQrSessionStateInTx(tx, sessionRow.id, participant.id);
    return {
      kind: 'ok' as const,
      sessionId: sessionRow.id,
      actorName: participant.displayName,
      cartVersion: updatedSess.cartVersion,
      sessionStatus: updatedSess.status,
      cart,
      state,
    };
  });

  if (res.kind === 'conflict') {
    throw new AppError(
      'Cart item was modified by another diner at your table. Synced latest state.',
      409,
      'STALE_CART_STATE',
      res.latest
    );
  }

  wsHub.broadcastToQrSession(res.sessionId, 'cart:updated', {
    sessionId: res.sessionId,
    cartVersion: res.cartVersion,
    sessionStatus: res.sessionStatus,
    cart: res.cart,
    actorName: res.actorName,
  });
  wsHub.broadcast('cart:updated', {
    sessionId: res.sessionId,
    cartVersion: res.cartVersion,
  });

  return res.state;
}

export async function clearSharedCart(params: {
  participantToken: string;
  expectedCartVersion?: number;
}) {
  const res = await prisma.$transaction(async (tx) => {
    const { participant, sessionRow } = await requireActiveParticipantInTx(tx, params.participantToken);

    if (!isOrderableStatus(sessionRow.status)) {
      throw new AppError(
        `Session is currently ${sessionRow.status.toLowerCase()} and cannot modify the cart.`,
        409,
        'SESSION_LOCKED_FOR_BILLING'
      );
    }

    if (
      params.expectedCartVersion !== undefined &&
      params.expectedCartVersion !== sessionRow.cart_version
    ) {
      const latest = await serializeQrSessionStateInTx(tx, sessionRow.id, participant.id);
      return { kind: 'conflict' as const, latest };
    }

    await tx.sharedCartItem.deleteMany({
      where: { sessionId: sessionRow.id },
    });

    const updatedSess = await tx.tableSession.update({
      where: { id: sessionRow.id },
      data: { cartVersion: { increment: 1 } },
      select: { cartVersion: true, status: true },
    });

    const cart = await buildSharedCartStateInTx(tx, sessionRow.id);
    const state = await serializeQrSessionStateInTx(tx, sessionRow.id, participant.id);
    return {
      kind: 'ok' as const,
      sessionId: sessionRow.id,
      actorName: participant.displayName,
      cartVersion: updatedSess.cartVersion,
      sessionStatus: updatedSess.status,
      cart,
      state,
    };
  });

  if (res.kind === 'conflict') {
    throw new AppError(
      'Cart was updated concurrently by another diner. Synced latest state.',
      409,
      'STALE_CART_STATE',
      res.latest
    );
  }

  wsHub.broadcastToQrSession(res.sessionId, 'cart:updated', {
    sessionId: res.sessionId,
    cartVersion: res.cartVersion,
    sessionStatus: res.sessionStatus,
    cart: res.cart,
    actorName: res.actorName,
  });
  wsHub.broadcast('cart:updated', {
    sessionId: res.sessionId,
    cartVersion: res.cartVersion,
  });

  return res.state;
}

export async function submitSharedCartOrder(params: {
  participantToken: string;
  notes?: string | null;
  expectedCartVersion?: number;
  ipAddress: string;
}) {
  const outcome = await prisma.$transaction(async (tx) => {
    const { participant, sessionRow } = await requireActiveParticipantInTx(tx, params.participantToken);

    if (!isOrderableStatus(sessionRow.status)) {
      throw new AppError(
        `Session is currently ${sessionRow.status.toLowerCase()} and cannot accept new orders.`,
        409,
        'SESSION_LOCKED_FOR_BILLING'
      );
    }

    if (
      params.expectedCartVersion !== undefined &&
      params.expectedCartVersion !== sessionRow.cart_version
    ) {
      const latest = await serializeQrSessionStateInTx(tx, sessionRow.id, participant.id);
      return { kind: 'conflict' as const, latest };
    }

    const cartRows = await tx.sharedCartItem.findMany({
      where: { sessionId: sessionRow.id },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });

    if (cartRows.length === 0) {
      throw new ConflictError('Shared cart is empty. Add at least one dish before submitting.');
    }

    const sessionFull = await tx.tableSession.findUniqueOrThrow({
      where: { id: sessionRow.id },
      include: { table: { select: { id: true, tableNumber: true } } },
    });

    // Authoritative server-side price & availability validation per line
    const resolvedLines = await resolveMenuAndTotals(
      tx,
      cartRows.map((c) => ({
        menuItemId: c.menuItemId,
        variantId: c.variantId,
        addonIds: c.addonIds,
        quantity: c.quantity,
        notes: c.notes,
      })),
      { channel: 'CUSTOMER_QR' }
    );

    const orderNumber = await nextSequenceNumber(tx, 'ORD');
    const trackingToken = crypto.randomBytes(24).toString('base64url');
    const trackingTokenHash = hashTrackingToken(trackingToken);

    const createdOrder = await tx.order.create({
      data: {
        orderNumber,
        sessionId: sessionFull.id,
        tableId: sessionFull.tableId,
        guestId: sessionFull.guestId,
        submittedByParticipantId: participant.id,
        createdByEmployeeId: null,
        orderType: 'DINE_IN',
        status: 'CONFIRMED' satisfies OrderStatus,
        source: 'CUSTOMER_QR',
        guestLabel: participant.displayName,
        trackingTokenHash,
        notes: params.notes?.trim() || null,
      },
    });

    for (let i = 0; i < resolvedLines.length; i++) {
      const line = resolvedLines[i];
      const cartSource = cartRows[i];
      await tx.orderItem.create({
        data: {
          orderId: createdOrder.id,
          menuItemId: line.menuItemId,
          variantId: line.variantId,
          itemNameSnapshot: line.itemName,
          variantNameSnapshot: line.variantName,
          addedByNameSnapshot: cartSource.addedByNameSnapshot,
          unitPrice: new Prisma.Decimal(line.unitPrice.toFixed(2)),
          taxRate: new Prisma.Decimal(line.taxRatePercent.toFixed(3)),
          quantity: line.quantity,
          status: 'PENDING',
          notes: line.notes,
          lineSubtotal: new Prisma.Decimal(line.lineSubtotal.toFixed(2)),
          lineTax: new Prisma.Decimal(line.lineTax.toFixed(2)),
          lineTotal: new Prisma.Decimal(line.lineTotal.toFixed(2)),
          modifiers:
            line.modifiers.length > 0
              ? {
                  create: line.modifiers.map((m) => ({
                    addonId: m.addonId,
                    nameSnapshot: m.nameSnapshot,
                    price: new Prisma.Decimal(m.price.toFixed(2)),
                    quantity: 1,
                  })),
                }
              : undefined,
        },
      });
    }

    await recalculateOrderTotalsInTx(tx, createdOrder.id);

    await tx.orderStatusHistory.create({
      data: {
        orderId: createdOrder.id,
        fromStatus: null,
        toStatus: 'CONFIRMED',
        changedByEmployeeId: null,
        source: 'CUSTOMER_QR',
        reason: `Shared QR cart submitted by ${participant.displayName}`,
      },
    });

    // Dispatch station KOT tickets in NEW state so kitchen/FOH staff review & accept before cooking
    const kots = await dispatchIncrementalKotsInTx({
      tx,
      orderId: createdOrder.id,
      priority: 'NORMAL',
      actorEmployeeId: null,
      source: 'CUSTOMER_QR',
    });

    // Clear submitted cart items and bump session status & cartVersion while keeping session open
    await tx.sharedCartItem.deleteMany({
      where: { sessionId: sessionFull.id },
    });

    const updatedSession = await tx.tableSession.update({
      where: { id: sessionFull.id },
      data: {
        status: 'ORDERING',
        cartVersion: { increment: 1 },
      },
      select: { cartVersion: true, status: true },
    });

    await recordAuditLog(tx, {
      actorEmployeeId: null,
      terminalId: null,
      action: 'ORDER_CREATED',
      entityType: 'Order',
      entityId: createdOrder.id,
      afterJson: {
        orderNumber,
        sessionId: sessionFull.id,
        source: 'CUSTOMER_QR',
        submittedBy: participant.displayName,
        itemCount: resolvedLines.length,
        kotCount: kots.length,
      },
      ipAddress: params.ipAddress,
    });

    const state = await serializeQrSessionStateInTx(tx, sessionFull.id, participant.id);
    const submittedOrder = state?.orders.find((o) => o.orderNumber === orderNumber) ?? null;

    return {
      kind: 'ok' as const,
      sessionId: sessionFull.id,
      tableId: sessionFull.tableId,
      orderId: createdOrder.id,
      orderNumber,
      cartVersion: updatedSession.cartVersion,
      sessionStatus: updatedSession.status,
      submittedBy: participant.displayName,
      kots,
      order: submittedOrder,
      state,
    };
  });

  if (outcome.kind === 'conflict') {
    throw new AppError(
      'Your shared cart changed right before submission. Please review the updated cart and submit again.',
      409,
      'STALE_CART_STATE',
      outcome.latest
    );
  }

  wsHub.broadcastToQrSession(outcome.sessionId, 'cart:updated', {
    sessionId: outcome.sessionId,
    cartVersion: outcome.cartVersion,
    sessionStatus: outcome.sessionStatus,
    cart: outcome.state?.cart,
    actorName: outcome.submittedBy,
  });
  wsHub.broadcastToQrSession(outcome.sessionId, 'order:created', {
    orderNumber: outcome.orderNumber,
    sessionId: outcome.sessionId,
    source: 'CUSTOMER_QR',
    submittedBy: outcome.submittedBy,
  });

  wsHub.broadcast('cart:updated', {
    sessionId: outcome.sessionId,
    cartVersion: outcome.cartVersion,
  });
  wsHub.broadcast('session:updated', {
    sessionId: outcome.sessionId,
    status: outcome.sessionStatus,
  });
  wsHub.broadcast('table:updated', { tableId: outcome.tableId });
  wsHub.broadcast('order:created', {
    orderId: outcome.orderId,
    orderNumber: outcome.orderNumber,
    sessionId: outcome.sessionId,
    source: 'CUSTOMER_QR',
  });
  for (const kot of outcome.kots) {
    wsHub.broadcast('kot:created', {
      kotId: kot.id,
      kotNumber: kot.kotNumber,
      stationId: kot.stationId,
      stationName: kot.station.name,
      orderNumber: outcome.orderNumber,
      source: 'CUSTOMER_QR',
    });
  }

  return {
    order: outcome.order,
    state: outcome.state,
  };
}

