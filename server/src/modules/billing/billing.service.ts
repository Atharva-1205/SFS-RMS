import { PaymentMethod, Prisma } from '@prisma/client';
import { prisma } from '../../db/prisma.js';
import { wsHub } from '../../realtime/wsHub.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/AppError.js';
import { nextSequenceNumber } from '../../utils/sequences.js';
import { recordAuditLog } from '../audit/audit.service.js';

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export async function generateConsolidatedSessionBill(params: {
  sessionId: string;
  customerName?: string | null;
  customerPhone?: string | null;
  customerGstin?: string | null;
  actorEmployeeId: string;
  terminalId: string | null;
  ipAddress: string;
}) {
  const invoice = await prisma.$transaction(async (tx) => {
    const session = await tx.tableSession.findUnique({
      where: { id: params.sessionId },
      include: {
        guest: true,
        sessionTables: { where: { isActive: true } },
        orders: {
          where: { status: { not: 'CANCELLED' } },
          include: {
            items: {
              where: { status: { not: 'CANCELLED' } },
              include: {
                menuItem: { include: { taxConfig: true } },
              },
            },
          },
        },
        invoices: {
          where: { status: { not: 'VOID' } },
        },
      },
    });
    if (!session) throw new NotFoundError('Dining session not found');
    if (session.status === 'CLOSED') {
      throw new ConflictError('Cannot generate bill for a closed dining session');
    }
    if (session.orders.length === 0) {
      throw new BadRequestError('Session has no active orders to bill');
    }

    const paidInvoice = session.invoices.find((inv) => inv.status === 'PAID');
    if (paidInvoice) {
      throw new ConflictError(`Session already has paid invoice ${paidInvoice.invoiceNumber}`);
    }

    // Void any superseded unpaid draft/open invoice if new items were ordered before settlement
    const partialInvoice = session.invoices.find((inv) => Number(inv.paidAmount) > 0);
    if (partialInvoice) {
      return tx.invoice.findUniqueOrThrow({
        where: { id: partialInvoice.id },
        include: { items: true, payments: true },
      });
    }

    for (const openInv of session.invoices) {
      await tx.invoice.update({
        where: { id: openInv.id },
        data: { status: 'VOID' },
      });
    }

    const settings = await tx.restaurantSetting.findUnique({
      where: { singletonKey: 'DEFAULT' },
      include: { defaultTaxConfig: true },
    });

    let subtotal = 0;
    let discountAmount = 0;
    let cgstAmount = 0;
    let sgstAmount = 0;
    let otherTaxAmount = 0;

    const itemRows: {
      orderItemId: string;
      description: string;
      quantity: Prisma.Decimal;
      unitPrice: Prisma.Decimal;
      taxableAmount: Prisma.Decimal;
      cgstRate: Prisma.Decimal;
      cgstAmount: Prisma.Decimal;
      sgstRate: Prisma.Decimal;
      sgstAmount: Prisma.Decimal;
      totalAmount: Prisma.Decimal;
    }[] = [];

    for (const order of session.orders) {
      const orderSub = Number(order.subtotal);
      const orderDisc = Number(order.discountAmount);
      discountAmount += orderDisc;
      const discountRatio = orderSub > 0 ? Math.max(0, orderSub - orderDisc) / orderSub : 1;

      for (const item of order.items) {
        const activeQty = item.quantity - item.cancelledQuantity;
        if (activeQty <= 0) continue;
        const qtyRatio = activeQty / item.quantity;
        const lineSub = round2(Number(item.lineSubtotal) * qtyRatio);
        const taxableAfterDisc = round2(lineSub * discountRatio);

        const taxCfg = item.menuItem.taxConfig ?? settings?.defaultTaxConfig ?? null;
        const cgstRate = taxCfg ? Number(taxCfg.cgstRate) : 0;
        const sgstRate = taxCfg ? Number(taxCfg.sgstRate) : 0;
        const otherRate = taxCfg ? Number(taxCfg.otherTaxRate) : 0;

        const cgst = round2(taxableAfterDisc * (cgstRate / 100));
        const sgst = round2(taxableAfterDisc * (sgstRate / 100));
        const other = round2(taxableAfterDisc * (otherRate / 100));

        subtotal += lineSub;
        cgstAmount += cgst;
        sgstAmount += sgst;
        otherTaxAmount += other;

        itemRows.push({
          orderItemId: item.id,
          description: item.variantNameSnapshot
            ? `${item.itemNameSnapshot} (${item.variantNameSnapshot})`
            : item.itemNameSnapshot,
          quantity: new Prisma.Decimal(activeQty.toFixed(2)),
          unitPrice: item.unitPrice,
          taxableAmount: new Prisma.Decimal(taxableAfterDisc.toFixed(2)),
          cgstRate: new Prisma.Decimal(cgstRate.toFixed(3)),
          cgstAmount: new Prisma.Decimal(cgst.toFixed(2)),
          sgstRate: new Prisma.Decimal(sgstRate.toFixed(3)),
          sgstAmount: new Prisma.Decimal(sgst.toFixed(2)),
          totalAmount: new Prisma.Decimal((taxableAfterDisc + cgst + sgst + other).toFixed(2)),
        });
      }
    }

    subtotal = round2(subtotal);
    discountAmount = round2(discountAmount);
    cgstAmount = round2(cgstAmount);
    sgstAmount = round2(sgstAmount);
    otherTaxAmount = round2(otherTaxAmount);

    const exactTotal = round2(subtotal - discountAmount + cgstAmount + sgstAmount + otherTaxAmount);
    const roundedTotal = Math.round(exactTotal);
    const roundOff = round2(roundedTotal - exactTotal);

    const invoiceNumber = await nextSequenceNumber(tx, 'INV', settings?.invoicePrefix);

    const createdInvoice = await tx.invoice.create({
      data: {
        invoiceNumber,
        sessionId: session.id,
        customerName: params.customerName ?? session.guest?.fullName ?? null,
        customerPhone: params.customerPhone ?? session.guest?.phone ?? null,
        customerGstin: params.customerGstin ?? null,
        subtotal: new Prisma.Decimal(subtotal.toFixed(2)),
        discountAmount: new Prisma.Decimal(discountAmount.toFixed(2)),
        cgstAmount: new Prisma.Decimal(cgstAmount.toFixed(2)),
        sgstAmount: new Prisma.Decimal(sgstAmount.toFixed(2)),
        otherTaxAmount: new Prisma.Decimal(otherTaxAmount.toFixed(2)),
        roundOff: new Prisma.Decimal(roundOff.toFixed(2)),
        grandTotal: new Prisma.Decimal(roundedTotal.toFixed(2)),
        paidAmount: new Prisma.Decimal('0.00'),
        status: 'OPEN',
        issuedByEmployeeId: params.actorEmployeeId,
        items: { create: itemRows },
      },
      include: { items: true, payments: true },
    });

    await tx.tableSession.update({
      where: { id: session.id },
      data: { status: 'BILLING' },
    });

    const linkedIds = session.sessionTables.map((st) => st.tableId);
    if (!linkedIds.includes(session.tableId)) linkedIds.push(session.tableId);
    await tx.diningTable.updateMany({
      where: { id: { in: linkedIds } },
      data: { status: 'BILL_REQUESTED' },
    });

    await recordAuditLog(tx, {
      actorEmployeeId: params.actorEmployeeId,
      terminalId: params.terminalId,
      action: 'SESSION_BILL_GENERATED',
      entityType: 'Invoice',
      entityId: createdInvoice.id,
      afterJson: {
        invoiceNumber,
        sessionId: session.id,
        orderCount: session.orders.length,
        grandTotal: roundedTotal,
      },
      ipAddress: params.ipAddress,
    });

    return createdInvoice;
  });

  wsHub.broadcast('bill:updated', { invoiceId: invoice.id, sessionId: params.sessionId });
  wsHub.broadcast('session:updated', { sessionId: params.sessionId, status: 'BILLING' });
  wsHub.broadcast('table:updated', { sessionId: params.sessionId, status: 'BILLING' });
  return serializeInvoice(invoice);
}

export async function generateOrderBill(params: {
  orderId: string;
  customerName?: string | null;
  customerPhone?: string | null;
  customerGstin?: string | null;
  actorEmployeeId: string;
  terminalId: string | null;
  ipAddress: string;
}) {
  const invoice = await prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: { id: params.orderId },
      include: {
        items: {
          where: { status: { not: 'CANCELLED' } },
          include: { menuItem: { include: { taxConfig: true } } },
        },
        invoices: { where: { status: { not: 'VOID' } } },
      },
    });
    if (!order) throw new NotFoundError('Order not found');
    if (order.sessionId) {
      throw new BadRequestError('Dine-in session orders must be billed via consolidated session bill');
    }
    if (order.status === 'CANCELLED') {
      throw new ConflictError('Cannot bill a cancelled order');
    }
    const existing = order.invoices[0];
    if (existing) {
      return tx.invoice.findUniqueOrThrow({
        where: { id: existing.id },
        include: { items: true, payments: true },
      });
    }

    const settings = await tx.restaurantSetting.findUnique({
      where: { singletonKey: 'DEFAULT' },
      include: { defaultTaxConfig: true },
    });

    const subtotal = Number(order.subtotal);
    const discountAmount = Number(order.discountAmount);
    const taxTotal = Number(order.taxAmount);
    const cgstAmount = round2(taxTotal / 2);
    const sgstAmount = round2(taxTotal - cgstAmount);
    const exactTotal = round2(subtotal - discountAmount + cgstAmount + sgstAmount);
    const roundedTotal = Math.round(exactTotal);
    const roundOff = round2(roundedTotal - exactTotal);
    const invoiceNumber = await nextSequenceNumber(tx, 'INV', settings?.invoicePrefix);

    const created = await tx.invoice.create({
      data: {
        invoiceNumber,
        orderId: order.id,
        customerName: params.customerName ?? null,
        customerPhone: params.customerPhone ?? null,
        customerGstin: params.customerGstin ?? null,
        subtotal: new Prisma.Decimal(subtotal.toFixed(2)),
        discountAmount: new Prisma.Decimal(discountAmount.toFixed(2)),
        cgstAmount: new Prisma.Decimal(cgstAmount.toFixed(2)),
        sgstAmount: new Prisma.Decimal(sgstAmount.toFixed(2)),
        otherTaxAmount: new Prisma.Decimal('0.00'),
        roundOff: new Prisma.Decimal(roundOff.toFixed(2)),
        grandTotal: new Prisma.Decimal(roundedTotal.toFixed(2)),
        paidAmount: new Prisma.Decimal('0.00'),
        status: 'OPEN',
        issuedByEmployeeId: params.actorEmployeeId,
        items: {
          create: order.items.map((it) => ({
            orderItemId: it.id,
            description: it.itemNameSnapshot,
            quantity: new Prisma.Decimal((it.quantity - it.cancelledQuantity).toFixed(2)),
            unitPrice: it.unitPrice,
            taxableAmount: it.lineSubtotal,
            cgstRate: new Prisma.Decimal((Number(it.taxRate) / 2).toFixed(3)),
            cgstAmount: new Prisma.Decimal((Number(it.lineTax) / 2).toFixed(2)),
            sgstRate: new Prisma.Decimal((Number(it.taxRate) / 2).toFixed(3)),
            sgstAmount: new Prisma.Decimal((Number(it.lineTax) / 2).toFixed(2)),
            totalAmount: it.lineTotal,
          })),
        },
      },
      include: { items: true, payments: true },
    });

    await recordAuditLog(tx, {
      actorEmployeeId: params.actorEmployeeId,
      terminalId: params.terminalId,
      action: 'ORDER_BILL_GENERATED',
      entityType: 'Invoice',
      entityId: created.id,
      afterJson: { invoiceNumber, orderId: order.id, grandTotal: roundedTotal },
      ipAddress: params.ipAddress,
    });

    return created;
  });

  wsHub.broadcast('bill:updated', { invoiceId: invoice.id, orderId: params.orderId });
  return serializeInvoice(invoice);
}

export async function recordInvoicePayment(params: {
  invoiceId: string;
  idempotencyKey: string;
  method: PaymentMethod;
  amount: number;
  referenceNo?: string | null;
  actorEmployeeId: string;
  terminalId: string | null;
  ipAddress: string;
}) {
  // Fast idempotency return outside lock if already processed
  const existingPay = await prisma.payment.findUnique({
    where: { idempotencyKey: params.idempotencyKey },
    include: { invoice: { include: { items: true, payments: true } } },
  });
  if (existingPay) {
    return {
      payment: existingPay,
      invoice: serializeInvoice(existingPay.invoice),
      idempotentReplay: true,
    };
  }

  const outcome = await prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "invoices" WHERE id = ${params.invoiceId}::uuid FOR UPDATE;
    `;
    if (!locked[0]) throw new NotFoundError('Invoice not found');

    const invoice = await tx.invoice.findUniqueOrThrow({
      where: { id: params.invoiceId },
      include: { items: true, payments: true },
    });

    if (invoice.status === 'VOID' || invoice.status === 'REFUNDED') {
      throw new ConflictError(`Cannot accept payment on ${invoice.status} invoice`);
    }
    if (invoice.status === 'PAID') {
      throw new ConflictError(`Invoice ${invoice.invoiceNumber} is already fully paid`);
    }

    const grandTotal = Number(invoice.grandTotal);
    const alreadyPaid = Number(invoice.paidAmount);
    const remaining = round2(grandTotal - alreadyPaid);
    if (params.amount > remaining + 0.01) {
      throw new BadRequestError(
        `Payment ₹${params.amount.toFixed(2)} exceeds remaining balance ₹${remaining.toFixed(2)}`
      );
    }

    const payment = await tx.payment.create({
      data: {
        invoiceId: invoice.id,
        sessionId: invoice.sessionId,
        idempotencyKey: params.idempotencyKey,
        method: params.method,
        amount: new Prisma.Decimal(params.amount.toFixed(2)),
        referenceNo: params.referenceNo?.trim() || null,
        status: 'COMPLETED',
        receivedByEmployeeId: params.actorEmployeeId,
        allocations: {
          create: {
            invoiceId: invoice.id,
            amount: new Prisma.Decimal(params.amount.toFixed(2)),
          },
        },
      },
    });

    const nextPaid = round2(alreadyPaid + params.amount);
    const isFullyPaid = nextPaid >= grandTotal - 0.01;
    const nextInvoiceStatus = isFullyPaid ? 'PAID' : 'PARTIALLY_PAID';

    const updatedInvoice = await tx.invoice.update({
      where: { id: invoice.id },
      data: {
        paidAmount: new Prisma.Decimal(nextPaid.toFixed(2)),
        status: nextInvoiceStatus,
      },
      include: { items: true, payments: true },
    });

    if (isFullyPaid && invoice.sessionId) {
      await tx.tableSession.update({
        where: { id: invoice.sessionId },
        data: { status: 'PAID' },
      });

      const sessionOrders = await tx.order.findMany({
        where: { sessionId: invoice.sessionId, status: { not: 'CANCELLED' } },
      });
      for (const ord of sessionOrders) {
        if (ord.status !== 'COMPLETED') {
          await tx.order.update({ where: { id: ord.id }, data: { status: 'COMPLETED' } });
          await tx.orderStatusHistory.create({
            data: {
              orderId: ord.id,
              fromStatus: ord.status,
              toStatus: 'COMPLETED',
              changedByEmployeeId: params.actorEmployeeId,
              source: 'POS',
              reason: `Settled via ${invoice.invoiceNumber}`,
            },
          });
        }
      }
    } else if (isFullyPaid && invoice.orderId) {
      const ord = await tx.order.findUnique({ where: { id: invoice.orderId } });
      if (ord && ord.status !== 'CANCELLED' && ord.status !== 'COMPLETED') {
        await tx.order.update({ where: { id: ord.id }, data: { status: 'COMPLETED' } });
        await tx.orderStatusHistory.create({
          data: {
            orderId: ord.id,
            fromStatus: ord.status,
            toStatus: 'COMPLETED',
            changedByEmployeeId: params.actorEmployeeId,
            source: 'POS',
            reason: `Settled via ${invoice.invoiceNumber}`,
          },
        });
      }
    }

    await recordAuditLog(tx, {
      actorEmployeeId: params.actorEmployeeId,
      terminalId: params.terminalId,
      action: 'PAYMENT_RECORDED',
      entityType: 'Payment',
      entityId: payment.id,
      afterJson: {
        invoiceNumber: invoice.invoiceNumber,
        method: params.method,
        amount: params.amount,
        invoiceStatus: nextInvoiceStatus,
      },
      ipAddress: params.ipAddress,
    });

    return { payment, invoice: updatedInvoice, sessionId: invoice.sessionId, orderId: invoice.orderId };
  });

  wsHub.broadcast('bill:updated', {
    invoiceId: outcome.invoice.id,
    status: outcome.invoice.status,
    sessionId: outcome.sessionId,
  });
  if (outcome.sessionId) {
    wsHub.broadcast('session:updated', { sessionId: outcome.sessionId });
    wsHub.broadcast('table:updated', { sessionId: outcome.sessionId });
  }
  if (outcome.orderId || outcome.sessionId) {
    wsHub.broadcast('order:updated', { orderId: outcome.orderId, sessionId: outcome.sessionId });
  }

  return {
    payment: outcome.payment,
    invoice: serializeInvoice(outcome.invoice),
    idempotentReplay: false,
  };
}

function serializeInvoice(inv: {
  id: string;
  invoiceNumber: string;
  sessionId: string | null;
  orderId: string | null;
  customerName: string | null;
  customerPhone: string | null;
  customerGstin: string | null;
  subtotal: Prisma.Decimal;
  discountAmount: Prisma.Decimal;
  cgstAmount: Prisma.Decimal;
  sgstAmount: Prisma.Decimal;
  otherTaxAmount: Prisma.Decimal;
  roundOff: Prisma.Decimal;
  grandTotal: Prisma.Decimal;
  paidAmount: Prisma.Decimal;
  status: string;
  issuedAt: Date;
  items?: {
    id: string;
    description: string;
    quantity: Prisma.Decimal;
    unitPrice: Prisma.Decimal;
    taxableAmount: Prisma.Decimal;
    cgstRate: Prisma.Decimal;
    cgstAmount: Prisma.Decimal;
    sgstRate: Prisma.Decimal;
    sgstAmount: Prisma.Decimal;
    totalAmount: Prisma.Decimal;
  }[];
  payments?: {
    id: string;
    method: string;
    amount: Prisma.Decimal;
    referenceNo: string | null;
    paidAt: Date;
  }[];
}) {
  return {
    ...inv,
    subtotal: Number(inv.subtotal),
    discountAmount: Number(inv.discountAmount),
    cgstAmount: Number(inv.cgstAmount),
    sgstAmount: Number(inv.sgstAmount),
    otherTaxAmount: Number(inv.otherTaxAmount),
    roundOff: Number(inv.roundOff),
    grandTotal: Number(inv.grandTotal),
    paidAmount: Number(inv.paidAmount),
    items: (inv.items ?? []).map((it) => ({
      ...it,
      quantity: Number(it.quantity),
      unitPrice: Number(it.unitPrice),
      taxableAmount: Number(it.taxableAmount),
      cgstRate: Number(it.cgstRate),
      cgstAmount: Number(it.cgstAmount),
      sgstRate: Number(it.sgstRate),
      sgstAmount: Number(it.sgstAmount),
      totalAmount: Number(it.totalAmount),
    })),
    payments: (inv.payments ?? []).map((p) => ({
      ...p,
      amount: Number(p.amount),
    })),
  };
}

