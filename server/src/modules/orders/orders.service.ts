import crypto from 'node:crypto';
import {
  ACTIVE_SESSION_STATUSES_LIST,
  ORDERABLE_SESSION_STATUSES_LIST,
  type CustomerContactInput,
} from '@sfs-rms/shared';
import { KotPriority, OrderStatus, OrderType, Prisma, TableStatus } from '@prisma/client';
import { prisma } from '../../db/prisma.js';
import { wsHub } from '../../realtime/wsHub.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../../utils/AppError.js';
import { nextSequenceNumber } from '../../utils/sequences.js';
import { recordAuditLog } from '../audit/audit.service.js';
import { isPrismaUniqueError } from '../tables/tables.service.js';

export function hashTrackingToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function hasCompleteGuestContact(
  guest: { fullName?: string | null; email?: string | null; phone?: string | null } | null | undefined
): boolean {
  return Boolean(guest?.fullName?.trim() && guest?.email?.trim() && guest?.phone?.trim());
}

async function upsertCustomerContactInTx(
  tx: Prisma.TransactionClient,
  customer: CustomerContactInput
) {
  const cleanPhone = customer.phone.trim().replace(/[\s\-().]/g, '');
  const cleanEmail = customer.email.trim().toLowerCase();
  const cleanName = customer.name.trim();
  return tx.guest.upsert({
    where: { phone: cleanPhone },
    create: {
      fullName: cleanName,
      phone: cleanPhone,
      email: cleanEmail,
    },
    update: {
      fullName: cleanName,
      email: cleanEmail,
    },
  });
}

export interface OrderLineInput {
  menuItemId: string;
  variantId?: string | null;
  addonIds?: string[];
  quantity: number;
  notes?: string | null;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export async function resolveMenuAndTotals(
  tx: Prisma.TransactionClient,
  lines: OrderLineInput[],
  options?: { channel?: 'STAFF_POS' | 'CUSTOMER_QR' }
) {
  const settings = await tx.restaurantSetting.findUnique({
    where: { singletonKey: 'DEFAULT' },
    include: { defaultTaxConfig: true },
  });

  const itemIds = Array.from(new Set(lines.map((l) => l.menuItemId)));
  const dbItems = await tx.menuItem.findMany({
    where: { id: { in: itemIds } },
    include: {
      category: { select: { id: true, isActive: true, deletedAt: true } },
      variants: { where: { isActive: true } },
      itemAddons: { include: { addon: true } },
      station: true,
      taxConfig: true,
    },
  });
  const itemMap = new Map(dbItems.map((i) => [i.id, i]));

  const resolvedLines = lines.map((line) => {
    const item = itemMap.get(line.menuItemId);
    if (!item || item.deletedAt || !item.isActive || item.availabilityStatus === 'ARCHIVED') {
      throw new ConflictError(
        item
          ? `Menu item "${item.name}" has been archived and can no longer be ordered`
          : `Menu item ${line.menuItemId} was not found`
      );
    }
    if (!item.category.isActive || item.category.deletedAt) {
      throw new ConflictError(`Category for "${item.name}" is currently inactive`);
    }
    if (!item.isAvailable || item.availabilityStatus !== 'AVAILABLE') {
      throw new ConflictError(`Menu item "${item.name}" is currently unavailable`);
    }
    if (options?.channel === 'CUSTOMER_QR' && !item.displayOnQrMenu) {
      throw new ConflictError(`Menu item "${item.name}" is not enabled for QR table ordering`);
    }

    let unitPrice = Number(item.basePrice);
    let variantId: string | null = null;
    let variantName: string | null = null;

    if (line.variantId) {
      const variant = item.variants.find((v) => v.id === line.variantId);
      if (!variant) {
        throw new BadRequestError(`Selected variant does not belong to "${item.name}"`);
      }
      unitPrice = Number(variant.price);
      variantId = variant.id;
      variantName = variant.name;
    }

    const requestedAddons = Array.from(new Set(line.addonIds ?? []));
    const allowedAddonMap = new Map(
      item.itemAddons.filter((ia) => ia.addon.isActive).map((ia) => [ia.addonId, ia.addon])
    );

    const modifiers = requestedAddons.map((addonId) => {
      const addon = allowedAddonMap.get(addonId);
      if (!addon) {
        throw new BadRequestError(`Modifier ${addonId} is not active or valid for "${item.name}"`);
      }
      return {
        addonId: addon.id,
        nameSnapshot: addon.name,
        price: Number(addon.price),
      };
    });

    const modifierSum = modifiers.reduce((s, m) => s + m.price, 0);
    const effectiveUnit = round2(unitPrice + modifierSum);
    const grossLine = round2(effectiveUnit * line.quantity);

    const taxCfg = item.taxConfig ?? settings?.defaultTaxConfig ?? null;
    const taxRatePercent = taxCfg
      ? Number(taxCfg.cgstRate) + Number(taxCfg.sgstRate) + Number(taxCfg.otherTaxRate)
      : 0;

    let lineSubtotal = grossLine;
    let lineTax = 0;
    let lineTotal = grossLine;

    if (taxCfg && taxRatePercent > 0) {
      if (taxCfg.isInclusive) {
        lineSubtotal = round2(grossLine / (1 + taxRatePercent / 100));
        lineTax = round2(grossLine - lineSubtotal);
        lineTotal = grossLine;
      } else {
        lineSubtotal = grossLine;
        lineTax = round2(lineSubtotal * (taxRatePercent / 100));
        lineTotal = round2(lineSubtotal + lineTax);
      }
    }

    return {
      menuItemId: item.id,
      stationId: item.stationId,
      stationName: item.station.name,
      itemName: item.name,
      variantId,
      variantName,
      unitPrice,
      taxRatePercent,
      quantity: line.quantity,
      notes: line.notes?.trim() || null,
      modifiers,
      lineSubtotal,
      lineTax,
      lineTotal,
    };
  });

  return resolvedLines;
}

export async function recalculateOrderTotalsInTx(tx: Prisma.TransactionClient, orderId: string) {
  const order = await tx.order.findUniqueOrThrow({
    where: { id: orderId },
    include: {
      items: true,
      discounts: true,
    },
  });

  let subtotal = 0;
  let grossTax = 0;

  for (const item of order.items) {
    const activeQty = Math.max(0, item.quantity - item.cancelledQuantity);
    if (activeQty === 0) continue;
    const ratio = item.quantity > 0 ? activeQty / item.quantity : 0;
    subtotal += Number(item.lineSubtotal) * ratio;
    grossTax += Number(item.lineTax) * ratio;
  }

  subtotal = round2(subtotal);
  grossTax = round2(grossTax);

  let discountAmount = 0;
  for (const d of order.discounts) {
    if (d.type === 'PERCENT') {
      discountAmount += round2(subtotal * (Number(d.value) / 100));
    } else {
      discountAmount += Number(d.value);
    }
  }
  discountAmount = Math.min(subtotal, round2(discountAmount));

  const discountRatio = subtotal > 0 ? (subtotal - discountAmount) / subtotal : 1;
  const taxAmount = round2(grossTax * discountRatio);
  const totalAmount = round2(subtotal - discountAmount + taxAmount);

  return tx.order.update({
    where: { id: orderId },
    data: {
      subtotal: new Prisma.Decimal(subtotal.toFixed(2)),
      discountAmount: new Prisma.Decimal(discountAmount.toFixed(2)),
      taxAmount: new Prisma.Decimal(taxAmount.toFixed(2)),
      totalAmount: new Prisma.Decimal(totalAmount.toFixed(2)),
    },
  });
}

export async function dispatchIncrementalKotsInTx(params: {
  tx: Prisma.TransactionClient;
  orderId: string;
  priority: KotPriority;
  actorEmployeeId: string | null;
  source: 'STAFF_POS' | 'CUSTOMER_QR';
}) {
  const { tx, orderId, priority, actorEmployeeId, source } = params;

  const order = await tx.order.findUniqueOrThrow({
    where: { id: orderId },
    include: {
      items: {
        where: { status: { not: 'CANCELLED' } },
        include: { menuItem: { include: { station: true } }, modifiers: true },
      },
    },
  });

  const pendingByStation = new Map<
    string,
    {
      orderItemId: string;
      itemNameSnapshot: string;
      deltaQty: number;
      notes: string | null;
    }[]
  >();

  for (const item of order.items) {
    const activeQty = item.quantity - item.cancelledQuantity;
    const delta = activeQty - item.kottedQuantity;
    if (delta <= 0) continue;

    const stationId = item.menuItem.stationId;
    const modifierText =
      item.modifiers.length > 0
        ? `[${item.modifiers.map((m) => m.nameSnapshot).join(', ')}]`
        : '';
    const combinedNotes = [item.variantNameSnapshot, modifierText, item.notes]
      .filter(Boolean)
      .join(' · ');

    const group = pendingByStation.get(stationId) ?? [];
    group.push({
      orderItemId: item.id,
      itemNameSnapshot: item.itemNameSnapshot,
      deltaQty: delta,
      notes: combinedNotes || null,
    });
    pendingByStation.set(stationId, group);
  }

  if (pendingByStation.size === 0) {
    return [];
  }

  const existingKotCount = await tx.kotTicket.count({ where: { orderId: order.id } });
  const nextRevision = existingKotCount > 0 ? order.revision + 1 : order.revision;

  const createdKots = [];
  for (const [stationId, stationItems] of pendingByStation.entries()) {
    const kotNumber = await nextSequenceNumber(tx, 'KOT');
    const kot = await tx.kotTicket.create({
      data: {
        kotNumber,
        orderId: order.id,
        sessionId: order.sessionId,
        stationId,
        orderRevision: nextRevision,
        status: 'NEW',
        priority,
        source,
        createdByEmployeeId: actorEmployeeId,
        items: {
          create: stationItems.map((si) => ({
            orderItemId: si.orderItemId,
            itemNameSnapshot: si.itemNameSnapshot,
            quantity: si.deltaQty,
            notes: si.notes,
            status: 'KOT_SENT',
          })),
        },
      },
      include: {
        station: true,
        items: true,
      },
    });
    createdKots.push(kot);

    for (const si of stationItems) {
      await tx.orderItem.update({
        where: { id: si.orderItemId },
        data: {
          kottedQuantity: { increment: si.deltaQty },
          status: 'KOT_SENT',
        },
      });
    }
  }

  const prevStatus = order.status;
  await tx.order.update({
    where: { id: order.id },
    data: {
      revision: nextRevision,
      status:
        prevStatus === 'DRAFT' || prevStatus === 'CONFIRMED' || prevStatus === 'SERVED' || prevStatus === 'READY'
          ? 'KOT_SENT'
          : prevStatus,
    },
  });

  if (prevStatus !== 'KOT_SENT') {
    await tx.orderStatusHistory.create({
      data: {
        orderId: order.id,
        fromStatus: prevStatus,
        toStatus: 'KOT_SENT',
        changedByEmployeeId: actorEmployeeId,
        source,
        reason: `Dispatched ${createdKots.length} station KOT(s)`,
      },
    });
  }

  return createdKots;
}

export async function registerQrSessionContact(params: {
  tableId: string;
  customer: CustomerContactInput;
  ipAddress: string;
}) {
  const result = await prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<
      { id: string; status: TableStatus; table_number: string; is_active: boolean }[]
    >`
      SELECT id, status, table_number, is_active FROM "tables"
      WHERE id = ${params.tableId}::uuid AND deleted_at IS NULL
      FOR UPDATE;
    `;
    const table = locked[0];
    if (!table || !table.is_active) throw new NotFoundError('Dining table not found');
    if (table.status === 'OUT_OF_SERVICE' || table.status === 'CLEANING') {
      throw new ConflictError(`Table ${table.table_number} is currently ${table.status}`);
    }

    const activeLink = await tx.sessionTable.findFirst({
      where: {
        tableId: table.id,
        isActive: true,
        session: { status: { in: [...ACTIVE_SESSION_STATUSES_LIST] } },
      },
      include: { session: { include: { guest: true } } },
    });

    if (!activeLink) {
      if (table.status !== 'AVAILABLE' && table.status !== 'RESERVED') {
        throw new ConflictError(`Table ${table.table_number} is currently ${table.status}`);
      }
      return {
        ok: true,
        alreadyRecorded: false,
        sessionAttached: false,
        requiresContactInfo: true,
        sessionId: null as string | null,
      };
    }

    if (!(ORDERABLE_SESSION_STATUSES_LIST as readonly string[]).includes(activeLink.session.status)) {
      throw new ConflictError(
        `Session is currently ${activeLink.session.status}; contact your steward before ordering.`
      );
    }

    if (hasCompleteGuestContact(activeLink.session.guest)) {
      return {
        ok: true,
        alreadyRecorded: true,
        sessionAttached: true,
        requiresContactInfo: false,
        sessionId: null as string | null,
      };
    }

    const guest = await upsertCustomerContactInTx(tx, params.customer);
    const cleanPhone = params.customer.phone.trim().replace(/[\s\-().]/g, '');
    await tx.tableSession.update({
      where: { id: activeLink.session.id },
      data: {
        guestId: guest.id,
        creatorName: activeLink.session.creatorName ?? params.customer.name.trim(),
        creatorEmail: activeLink.session.creatorEmail ?? params.customer.email.trim().toLowerCase(),
        creatorPhone: activeLink.session.creatorPhone ?? cleanPhone,
        ...(activeLink.session.guestLabel ? {} : { guestLabel: customerDisplayLabel(params.customer.name) }),
      },
    });

    await recordAuditLog(tx, {
      actorEmployeeId: null,
      terminalId: null,
      action: 'SESSION_CONTACT_RECORDED',
      entityType: 'TableSession',
      entityId: activeLink.session.id,
      afterJson: {
        source: 'CUSTOMER_QR',
        guestName: guest.fullName,
      },
      ipAddress: params.ipAddress,
    });

    return {
      ok: true,
      alreadyRecorded: false,
      sessionAttached: true,
      requiresContactInfo: false,
      sessionId: activeLink.session.id,
    };
  });

  if (result.sessionId) {
    wsHub.broadcast('session:updated', { sessionId: result.sessionId });
    wsHub.broadcast('table:updated', { tableId: params.tableId });
  }

  return {
    ok: result.ok,
    alreadyRecorded: result.alreadyRecorded,
    sessionAttached: result.sessionAttached,
    requiresContactInfo: result.requiresContactInfo,
  };
}

function customerDisplayLabel(name?: string | null): string {
  return name?.trim() || 'Table Guest';
}

export async function createOrderWorkflow(params: {
  orderType: OrderType;
  tableId?: string | null;
  sessionId?: string | null;
  guestName?: string | null;
  guestPhone?: string | null;
  guestCount?: number;
  customer?: CustomerContactInput;
  notes?: string | null;
  priority: KotPriority;
  submitToKitchen: boolean;
  items: OrderLineInput[];
  actorEmployeeId: string | null;
  source?: 'STAFF_POS' | 'CUSTOMER_QR';
  guestLabel?: string | null;
  terminalId: string | null;
  ipAddress: string;
}) {
  const source = params.source ?? 'STAFF_POS';
  let resolvedTableId: string | null = params.tableId ?? null;
  let resolvedSessionId: string | null = params.sessionId ?? null;
  let resolvedGuestId: string | null = null;
  let sessionOpened = false;
  const trackingToken =
    source === 'CUSTOMER_QR' ? crypto.randomBytes(24).toString('base64url') : null;
  const trackingTokenHash = trackingToken ? hashTrackingToken(trackingToken) : null;

  const runTransaction = async () => {
    return prisma.$transaction(async (tx) => {
      resolvedGuestId = null;
      sessionOpened = false;

      if (params.orderType === 'DINE_IN') {
        if (resolvedSessionId) {
          const sess = await tx.tableSession.findUnique({
            where: { id: resolvedSessionId },
            include: { guest: true },
          });
          if (!sess) throw new NotFoundError('Dining session not found');
          if (!(ORDERABLE_SESSION_STATUSES_LIST as readonly string[]).includes(sess.status)) {
            throw new ConflictError(
              `Cannot add order to session ${sess.sessionCode} while status is ${sess.status}`
            );
          }
          resolvedTableId = sess.tableId;
          resolvedGuestId = sess.guestId;
          if (sess.status === 'OPEN' || sess.status === 'REOPENED') {
            await tx.tableSession.update({
              where: { id: sess.id },
              data: { status: 'ORDERING' },
            });
          }
        } else if (resolvedTableId) {
          const lockedRows = await tx.$queryRaw<
            { id: string; status: TableStatus; table_number: string; is_active: boolean }[]
          >`
            SELECT id, status, table_number, is_active FROM "tables"
            WHERE id = ${resolvedTableId}::uuid AND deleted_at IS NULL
            FOR UPDATE;
          `;
          const table = lockedRows[0];
          if (!table || !table.is_active) throw new NotFoundError('Dining table not found');

          const activeLink = await tx.sessionTable.findFirst({
            where: {
              tableId: table.id,
              isActive: true,
              session: { status: { in: [...ACTIVE_SESSION_STATUSES_LIST] } },
            },
            include: { session: { include: { guest: true } } },
          });

          if (activeLink) {
            if (!(ORDERABLE_SESSION_STATUSES_LIST as readonly string[]).includes(activeLink.session.status)) {
              throw new ConflictError(
                `Session ${activeLink.session.sessionCode} is currently ${activeLink.session.status} and cannot accept new orders`
              );
            }
            resolvedSessionId = activeLink.session.id;
            resolvedTableId = activeLink.session.tableId;
            resolvedGuestId = activeLink.session.guestId;
            if (activeLink.session.status === 'OPEN' || activeLink.session.status === 'REOPENED') {
              await tx.tableSession.update({
                where: { id: activeLink.session.id },
                data: { status: 'ORDERING' },
              });
            }

            if (source === 'CUSTOMER_QR' && !hasCompleteGuestContact(activeLink.session.guest)) {
              if (!params.customer) {
                throw new BadRequestError(
                  'Customer name, valid email, and phone number are required before placing the first order at this table'
                );
              }
              const guest = await upsertCustomerContactInTx(tx, params.customer);
              resolvedGuestId = guest.id;
              await tx.tableSession.update({
                where: { id: activeLink.session.id },
                data: {
                  guestId: guest.id,
                  ...(activeLink.session.guestLabel
                    ? {}
                    : { guestLabel: customerDisplayLabel(params.guestLabel || params.customer.name) }),
                },
              });
              await recordAuditLog(tx, {
                actorEmployeeId: null,
                terminalId: null,
                action: 'SESSION_CONTACT_RECORDED',
                entityType: 'TableSession',
                entityId: activeLink.session.id,
                afterJson: { source, guestName: guest.fullName },
                ipAddress: params.ipAddress,
              });
            }
          } else {
            if (table.status !== 'AVAILABLE' && table.status !== 'RESERVED') {
              throw new ConflictError(
                `Table ${table.table_number} is currently ${table.status}; mark available before seating`
              );
            }
            if (source === 'CUSTOMER_QR' && !params.customer) {
              throw new BadRequestError(
                'Customer name, valid email, and phone number are required before placing the first order at this table'
              );
            }
            if (params.customer) {
              const guest = await upsertCustomerContactInTx(tx, params.customer);
              resolvedGuestId = guest.id;
            } else if (params.guestPhone?.trim()) {
              const cleanPhone = params.guestPhone.trim().replace(/[\s\-().]/g, '');
              const guest = await tx.guest.upsert({
                where: { phone: cleanPhone },
                create: { fullName: params.guestName?.trim() || 'Guest', phone: cleanPhone },
                update: { ...(params.guestName?.trim() ? { fullName: params.guestName.trim() } : {}) },
              });
              resolvedGuestId = guest.id;
            }

            const sessionCode = await nextSequenceNumber(tx, 'SES');
            const newSess = await tx.tableSession.create({
              data: {
                sessionCode,
                tableId: table.id,
                guestId: resolvedGuestId,
                openedByEmployeeId: params.actorEmployeeId,
                guestCount: params.guestCount ?? 2,
                status: 'ORDERING',
                source,
                guestLabel: params.guestLabel ?? params.customer?.name ?? null,
                creatorName: params.customer?.name?.trim() ?? params.guestName?.trim() ?? null,
                creatorEmail: params.customer?.email?.trim().toLowerCase() ?? null,
                creatorPhone: params.customer?.phone?.trim().replace(/[\s\-().]/g, '') ?? null,
                sessionTables: {
                  create: {
                    tableId: table.id,
                    isPrimary: true,
                    isActive: true,
                  },
                },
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
              entityId: newSess.id,
              afterJson: { sessionCode: newSess.sessionCode, source },
              ipAddress: params.ipAddress,
            });
            resolvedSessionId = newSess.id;
            sessionOpened = true;
          }
        } else {
          throw new BadRequestError('Dine-in orders require a tableId or active sessionId');
        }
      }

      const resolvedLines = await resolveMenuAndTotals(tx, params.items, {
        channel: source,
      });
      const orderNumber = await nextSequenceNumber(tx, 'ORD');
      const initialStatus: OrderStatus = params.submitToKitchen ? 'CONFIRMED' : 'DRAFT';

      const effectiveGuestLabel =
        params.guestLabel?.trim() ||
        (source === 'CUSTOMER_QR' ? customerDisplayLabel(params.customer?.name) : null);

      const createdOrder = await tx.order.create({
        data: {
          orderNumber,
          sessionId: resolvedSessionId,
          tableId: resolvedTableId,
          guestId: resolvedGuestId,
          createdByEmployeeId: params.actorEmployeeId,
          orderType: params.orderType,
          status: initialStatus,
          source,
          guestLabel: effectiveGuestLabel,
          trackingTokenHash,
          notes: params.notes?.trim() || null,
        },
      });

      for (const line of resolvedLines) {
        await tx.orderItem.create({
          data: {
            orderId: createdOrder.id,
            menuItemId: line.menuItemId,
            variantId: line.variantId,
            itemNameSnapshot: line.itemName,
            variantNameSnapshot: line.variantName,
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
          toStatus: initialStatus,
          changedByEmployeeId: params.actorEmployeeId,
          source,
          reason: source === 'CUSTOMER_QR' ? 'Customer QR order submitted' : 'Created via Staff POS',
        },
      });

      let kots: Awaited<ReturnType<typeof dispatchIncrementalKotsInTx>> = [];
      if (params.submitToKitchen) {
        kots = await dispatchIncrementalKotsInTx({
          tx,
          orderId: createdOrder.id,
          priority: params.priority,
          actorEmployeeId: params.actorEmployeeId,
          source,
        });
      }

      await recordAuditLog(tx, {
        actorEmployeeId: params.actorEmployeeId,
        terminalId: params.terminalId,
        action: 'ORDER_CREATED',
        entityType: 'Order',
        entityId: createdOrder.id,
        afterJson: {
          orderNumber,
          orderType: params.orderType,
          sessionId: resolvedSessionId,
          source,
          itemCount: resolvedLines.length,
          kotCount: kots.length,
        },
        ipAddress: params.ipAddress,
      });

      const fullOrder = await tx.order.findUniqueOrThrow({
        where: { id: createdOrder.id },
        include: {
          table: { select: { id: true, tableNumber: true, label: true } },
          session: { select: { id: true, sessionCode: true } },
          items: { include: { modifiers: true } },
          kotTickets: { include: { station: true, items: true } },
        },
      });

      return { order: fullOrder, kots };
    });
  };

  let outcome;
  try {
    outcome = await runTransaction();
  } catch (err) {
    // Under concurrent first-time QR ordering on an empty table, recover cleanly by retrying once against the created session
    if (isPrismaUniqueError(err) && params.orderType === 'DINE_IN' && params.tableId) {
      resolvedSessionId = null;
      outcome = await runTransaction();
    } else {
      throw err;
    }
  }

  if (sessionOpened) {
    wsHub.broadcast('table:updated', { tableId: resolvedTableId });
    wsHub.broadcast('session:updated', { sessionId: resolvedSessionId });
  } else if (resolvedSessionId) {
    wsHub.broadcast('session:updated', { sessionId: resolvedSessionId });
    wsHub.broadcast('table:updated', { tableId: resolvedTableId });
  }
  wsHub.broadcast('order:created', {
    orderId: outcome.order.id,
    orderNumber: outcome.order.orderNumber,
    sessionId: resolvedSessionId,
    source: outcome.order.source,
  });
  for (const kot of outcome.kots) {
    wsHub.broadcast('kot:created', {
      kotId: kot.id,
      kotNumber: kot.kotNumber,
      stationId: kot.stationId,
      stationName: kot.station.name,
      orderNumber: outcome.order.orderNumber,
      source: outcome.order.source,
    });
  }

  return { ...outcome, trackingToken };
}

export async function addItemsToExistingOrder(params: {
  orderId: string;
  items: OrderLineInput[];
  priority: KotPriority;
  submitToKitchen: boolean;
  actorEmployeeId: string;
  terminalId: string | null;
  ipAddress: string;
}) {
  const outcome = await prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({ where: { id: params.orderId } });
    if (!order) throw new NotFoundError('Order not found');
    if (order.status === 'COMPLETED' || order.status === 'CANCELLED') {
      throw new ConflictError(`Cannot modify an order with status ${order.status}`);
    }

    const resolvedLines = await resolveMenuAndTotals(tx, params.items, {
      channel: 'STAFF_POS',
    });
    for (const line of resolvedLines) {
      await tx.orderItem.create({
        data: {
          orderId: order.id,
          menuItemId: line.menuItemId,
          variantId: line.variantId,
          itemNameSnapshot: line.itemName,
          variantNameSnapshot: line.variantName,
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

    await recalculateOrderTotalsInTx(tx, order.id);

    const kots = params.submitToKitchen
      ? await dispatchIncrementalKotsInTx({
          tx,
          orderId: order.id,
          priority: params.priority,
          actorEmployeeId: params.actorEmployeeId,
          source: 'STAFF_POS',
        })
      : [];

    await recordAuditLog(tx, {
      actorEmployeeId: params.actorEmployeeId,
      terminalId: params.terminalId,
      action: 'ORDER_ITEMS_ADDED',
      entityType: 'Order',
      entityId: order.id,
      afterJson: { addedCount: resolvedLines.length, kotCount: kots.length },
      ipAddress: params.ipAddress,
    });

    const fullOrder = await tx.order.findUniqueOrThrow({
      where: { id: order.id },
      include: {
        items: { include: { modifiers: true } },
        kotTickets: { include: { station: true, items: true } },
      },
    });

    return { order: fullOrder, kots };
  });

  wsHub.broadcast('order:updated', { orderId: outcome.order.id });
  if (outcome.order.sessionId) {
    wsHub.broadcast('session:updated', { sessionId: outcome.order.sessionId });
  }
  for (const kot of outcome.kots) {
    wsHub.broadcast('kot:created', {
      kotId: kot.id,
      kotNumber: kot.kotNumber,
      stationId: kot.stationId,
      stationName: kot.station.name,
      orderNumber: outcome.order.orderNumber,
    });
  }

  return outcome;
}

export async function sendOrderToKitchen(params: {
  orderId: string;
  priority: KotPriority;
  actorEmployeeId: string;
  terminalId: string | null;
  ipAddress: string;
}) {
  const outcome = await prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({ where: { id: params.orderId } });
    if (!order) throw new NotFoundError('Order not found');
    if (order.status === 'CANCELLED' || order.status === 'COMPLETED') {
      throw new ConflictError(`Cannot send order with status ${order.status} to kitchen`);
    }

    const kots = await dispatchIncrementalKotsInTx({
      tx,
      orderId: order.id,
      priority: params.priority,
      actorEmployeeId: params.actorEmployeeId,
      source: 'STAFF_POS',
    });

    if (kots.length === 0) {
      throw new BadRequestError('All active items on this order have already been sent to kitchen');
    }

    await recordAuditLog(tx, {
      actorEmployeeId: params.actorEmployeeId,
      terminalId: params.terminalId,
      action: 'ORDER_KOT_DISPATCHED',
      entityType: 'Order',
      entityId: order.id,
      afterJson: { kotNumbers: kots.map((k) => k.kotNumber) },
      ipAddress: params.ipAddress,
    });

    return { order, kots };
  });

  wsHub.broadcast('order:updated', { orderId: params.orderId });
  if (outcome.order.sessionId) {
    wsHub.broadcast('session:updated', { sessionId: outcome.order.sessionId });
  }
  for (const kot of outcome.kots) {
    wsHub.broadcast('kot:created', {
      kotId: kot.id,
      kotNumber: kot.kotNumber,
      stationId: kot.stationId,
      stationName: kot.station.name,
      orderNumber: outcome.order.orderNumber,
    });
  }

  return outcome;
}

export async function cancelOrderItem(params: {
  orderId: string;
  orderItemId: string;
  cancelQuantity?: number;
  reason: string;
  actorEmployeeId: string;
  terminalId: string | null;
  ipAddress: string;
}) {
  const result = await prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({ where: { id: params.orderId } });
    if (!order) throw new NotFoundError('Order not found');
    if (order.status === 'COMPLETED' || order.status === 'CANCELLED') {
      throw new ConflictError(`Cannot cancel items on a ${order.status} order`);
    }

    const item = await tx.orderItem.findFirst({
      where: { id: params.orderItemId, orderId: order.id },
    });
    if (!item) throw new NotFoundError('Order item not found');

    const remainingActive = item.quantity - item.cancelledQuantity;
    if (remainingActive <= 0) {
      throw new ConflictError('Item is already completely cancelled');
    }

    const cancelQty = params.cancelQuantity ?? remainingActive;
    if (cancelQty > remainingActive) {
      throw new BadRequestError(`Cannot cancel ${cancelQty}; only ${remainingActive} remaining`);
    }

    const newCancelled = item.cancelledQuantity + cancelQty;
    const isFullCancel = newCancelled >= item.quantity;

    await tx.orderItem.update({
      where: { id: item.id },
      data: {
        cancelledQuantity: newCancelled,
        cancelReason: params.reason,
        cancelledByEmployeeId: params.actorEmployeeId,
        ...(isFullCancel ? { status: 'CANCELLED' } : {}),
      },
    });

    if (isFullCancel) {
      await tx.kotTicketItem.updateMany({
        where: { orderItemId: item.id, status: { not: 'SERVED' } },
        data: { status: 'CANCELLED' },
      });
    }

    await recalculateOrderTotalsInTx(tx, order.id);

    const remainingOrderItems = await tx.orderItem.count({
      where: { orderId: order.id, status: { not: 'CANCELLED' } },
    });
    if (remainingOrderItems === 0) {
      await tx.order.update({
        where: { id: order.id },
        data: { status: 'CANCELLED', cancelReason: params.reason },
      });
      await tx.kotTicket.updateMany({
        where: { orderId: order.id, status: { notIn: ['SERVED', 'CANCELLED'] } },
        data: { status: 'CANCELLED', cancelledAt: new Date() },
      });
      await tx.orderStatusHistory.create({
        data: {
          orderId: order.id,
          fromStatus: order.status,
          toStatus: 'CANCELLED',
          changedByEmployeeId: params.actorEmployeeId,
          source: 'STAFF_POS',
          reason: params.reason,
        },
      });
    }

    await recordAuditLog(tx, {
      actorEmployeeId: params.actorEmployeeId,
      terminalId: params.terminalId,
      action: 'ORDER_ITEM_CANCELLED',
      entityType: 'OrderItem',
      entityId: item.id,
      reason: params.reason,
      beforeJson: { quantity: item.quantity, previousCancelled: item.cancelledQuantity },
      afterJson: { cancelQty, newCancelled, fullItemCancelled: isFullCancel },
      ipAddress: params.ipAddress,
    });

    return tx.order.findUniqueOrThrow({
      where: { id: order.id },
      include: { items: { include: { modifiers: true } } },
    });
  });

  wsHub.broadcast('order:updated', { orderId: result.id });
  wsHub.broadcast('kot:updated', { orderId: result.id });
  if (result.sessionId) wsHub.broadcast('session:updated', { sessionId: result.sessionId });
  return result;
}

export async function cancelEntireOrder(params: {
  orderId: string;
  reason: string;
  actorEmployeeId: string;
  terminalId: string | null;
  ipAddress: string;
}) {
  const result = await prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: { id: params.orderId },
      include: { items: true },
    });
    if (!order) throw new NotFoundError('Order not found');
    if (order.status === 'COMPLETED' || order.status === 'CANCELLED') {
      throw new ConflictError(`Order is already ${order.status}`);
    }

    for (const item of order.items) {
      if (item.status !== 'CANCELLED') {
        await tx.orderItem.update({
          where: { id: item.id },
          data: {
            cancelledQuantity: item.quantity,
            status: 'CANCELLED',
            cancelReason: params.reason,
            cancelledByEmployeeId: params.actorEmployeeId,
          },
        });
      }
    }

    await tx.kotTicketItem.updateMany({
      where: { kotTicket: { orderId: order.id }, status: { not: 'CANCELLED' } },
      data: { status: 'CANCELLED' },
    });
    await tx.kotTicket.updateMany({
      where: { orderId: order.id, status: { not: 'CANCELLED' } },
      data: { status: 'CANCELLED', cancelledAt: new Date() },
    });

    const updated = await tx.order.update({
      where: { id: order.id },
      data: {
        status: 'CANCELLED',
        cancelReason: params.reason,
        subtotal: new Prisma.Decimal('0.00'),
        taxAmount: new Prisma.Decimal('0.00'),
        discountAmount: new Prisma.Decimal('0.00'),
        totalAmount: new Prisma.Decimal('0.00'),
      },
    });

    await tx.orderStatusHistory.create({
      data: {
        orderId: order.id,
        fromStatus: order.status,
        toStatus: 'CANCELLED',
        changedByEmployeeId: params.actorEmployeeId,
        source: 'POS',
        reason: params.reason,
      },
    });

    await recordAuditLog(tx, {
      actorEmployeeId: params.actorEmployeeId,
      terminalId: params.terminalId,
      action: 'ORDER_CANCELLED',
      entityType: 'Order',
      entityId: order.id,
      reason: params.reason,
      beforeJson: { orderNumber: order.orderNumber, previousStatus: order.status },
      ipAddress: params.ipAddress,
    });

    return updated;
  });

  wsHub.broadcast('order:updated', { orderId: result.id, status: 'CANCELLED' });
  wsHub.broadcast('kot:updated', { orderId: result.id, status: 'CANCELLED' });
  if (result.sessionId) wsHub.broadcast('session:updated', { sessionId: result.sessionId });
  return result;
}

export async function applyDiscountToOrder(params: {
  orderId: string;
  type: 'PERCENT' | 'FLAT';
  value: number;
  reason: string;
  maxDiscountPercent: number;
  actorEmployeeId: string;
  terminalId: string | null;
  ipAddress: string;
}) {
  const result = await prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({ where: { id: params.orderId } });
    if (!order) throw new NotFoundError('Order not found');
    if (order.status === 'COMPLETED' || order.status === 'CANCELLED') {
      throw new ConflictError(`Cannot apply discount to a ${order.status} order`);
    }

    const subtotal = Number(order.subtotal);
    if (subtotal <= 0) {
      throw new BadRequestError('Order subtotal is 0.00; cannot apply discount');
    }

    const effectivePercent =
      params.type === 'PERCENT' ? params.value : (params.value / subtotal) * 100;

    if (effectivePercent > params.maxDiscountPercent + 0.001) {
      throw new ForbiddenError(
        `Requested discount (${effectivePercent.toFixed(1)}%) exceeds your role cap of ${params.maxDiscountPercent}%`
      );
    }

    const calculatedAmount =
      params.type === 'PERCENT'
        ? round2(subtotal * (params.value / 100))
        : Math.min(subtotal, round2(params.value));

    await tx.discount.create({
      data: {
        orderId: order.id,
        sessionId: order.sessionId,
        type: params.type,
        value: new Prisma.Decimal(params.value.toFixed(2)),
        calculatedAmount: new Prisma.Decimal(calculatedAmount.toFixed(2)),
        reason: params.reason,
        appliedByEmployeeId: params.actorEmployeeId,
        approvedByEmployeeId: params.actorEmployeeId,
      },
    });

    const updated = await recalculateOrderTotalsInTx(tx, order.id);

    await recordAuditLog(tx, {
      actorEmployeeId: params.actorEmployeeId,
      terminalId: params.terminalId,
      action: 'ORDER_DISCOUNT_APPLIED',
      entityType: 'Order',
      entityId: order.id,
      reason: params.reason,
      afterJson: {
        type: params.type,
        value: params.value,
        calculatedAmount,
      },
      ipAddress: params.ipAddress,
    });

    return updated;
  });

  wsHub.broadcast('order:updated', { orderId: result.id });
  if (result.sessionId) wsHub.broadcast('session:updated', { sessionId: result.sessionId });
  return result;
}

export async function listOrders(filters: {
  status?: string;
  orderType?: string;
  source?: string;
  sessionId?: string;
  limit?: number;
}) {
  const limit = Math.min(100, Math.max(10, filters.limit || 50));
  const orders = await prisma.order.findMany({
    where: {
      ...(filters.status && filters.status !== 'ALL' ? { status: filters.status as OrderStatus } : {}),
      ...(filters.orderType && filters.orderType !== 'ALL'
        ? { orderType: filters.orderType as OrderType }
        : {}),
      ...(filters.source && filters.source !== 'ALL' ? { source: filters.source } : {}),
      ...(filters.sessionId ? { sessionId: filters.sessionId } : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: limit,
    include: {
      table: { select: { id: true, tableNumber: true, label: true } },
      guest: { select: { id: true, fullName: true, phone: true, email: true } },
      session: {
        select: {
          id: true,
          sessionCode: true,
          status: true,
          guest: { select: { id: true, fullName: true, phone: true, email: true } },
        },
      },
      createdByEmployee: { select: { id: true, fullName: true, employeeCode: true } },
      items: {
        orderBy: { createdAt: 'asc' },
        include: {
          modifiers: true,
          menuItem: { select: { dietType: true, station: { select: { id: true, name: true } } } },
        },
      },
      kotTickets: {
        orderBy: { createdAt: 'asc' },
        include: {
          station: { select: { id: true, code: true, name: true } },
          items: true,
        },
      },
      statusHistory: {
        orderBy: { createdAt: 'asc' },
        include: { changedByEmployee: { select: { fullName: true } } },
      },
    },
  });

  return orders.map((o) => ({
    ...o,
    subtotal: Number(o.subtotal),
    taxAmount: Number(o.taxAmount),
    discountAmount: Number(o.discountAmount),
    totalAmount: Number(o.totalAmount),
    items: o.items.map((it) => ({
      ...it,
      unitPrice: Number(it.unitPrice),
      taxRate: Number(it.taxRate),
      lineSubtotal: Number(it.lineSubtotal),
      lineTax: Number(it.lineTax),
      lineTotal: Number(it.lineTotal),
      modifiers: it.modifiers.map((m) => ({ ...m, price: Number(m.price) })),
    })),
  }));
}
