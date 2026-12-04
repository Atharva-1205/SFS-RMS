import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import '../src/config/env.js';
import { buildApp } from '../src/app.js';
import { prisma } from '../src/db/prisma.js';

const dbConfigured =
  Boolean(process.env.DATABASE_URL) &&
  !String(process.env.DATABASE_URL).includes('YOUR_POSTGRES_PASSWORD');

function connectWs(url: string): Promise<{
  ws: WebSocket;
  events: { event: string; payload: unknown }[];
}> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const events: { event: string; payload: unknown }[] = [];
    let resolved = false;

    ws.on('message', (raw) => {
      const parsed = JSON.parse(raw.toString()) as { event: string; payload: unknown };
      events.push(parsed);
      if (parsed.event === 'connected' && !resolved) {
        resolved = true;
        resolve({ ws, events });
      }
    });

    ws.on('error', (err) => {
      if (!resolved) reject(err);
    });
  });
}

async function waitForWsEvent(
  events: { event: string; payload: unknown }[],
  predicate: (e: { event: string; payload: unknown }) => boolean,
  timeoutMs = 3000
) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const hit = events.find(predicate);
    if (hit) return hit;
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error(`Timed out waiting for WebSocket event (seen: ${events.map((e) => e.event).join(', ')})`);
}

describe.skipIf(!dbConfigured)('Phase 2 Restaurant Operations Integration (PostgreSQL + Fastify + WS)', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let baseUrl = '';
  let adminToken = '';
  let managerToken = '';
  let cashierToken = '';
  let waiterToken = '';
  let chefToken = '';

  const cleanupSessionIds: string[] = [];
  const cleanupOrderIds: string[] = [];
  const cleanupTableIds: string[] = [];
  const cleanupGuestPhones: string[] = [];

  beforeAll(async () => {
    app = await buildApp();
    await app.listen({ host: '127.0.0.1', port: 0 });
    const addr = app.server.address();
    if (!addr || typeof addr === 'string') {
      throw new Error('Failed to bind ephemeral port');
    }
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const logins = [
      { key: 'admin', username: 'admin', password: 'Admin@Sfs2026' },
      { key: 'manager', username: 'manager', password: 'Manager@Sfs2026' },
      { key: 'cashier', username: 'cashier', password: 'Cashier@Sfs2026' },
      { key: 'waiter', username: 'waiter1', password: 'Waiter@Sfs2026' },
      { key: 'chef', username: 'chef1', password: 'Kitchen@Sfs2026' },
    ] as const;

    for (const acc of logins) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { username: acc.username, password: acc.password },
      });
      expect(res.statusCode).toBe(200);
      const tok = res.json().token as string;
      if (acc.key === 'admin') adminToken = tok;
      if (acc.key === 'manager') managerToken = tok;
      if (acc.key === 'cashier') cashierToken = tok;
      if (acc.key === 'waiter') waiterToken = tok;
      if (acc.key === 'chef') chefToken = tok;
    }
  });

  afterAll(async () => {
    // Restore clean seeded table state after integration tests
    try {
      if (cleanupOrderIds.length > 0) {
        await prisma.payment.deleteMany({ where: { sessionId: { in: cleanupSessionIds } } });
        await prisma.invoice.deleteMany({
          where: { OR: [{ sessionId: { in: cleanupSessionIds } }, { orderId: { in: cleanupOrderIds } }] },
        });
        await prisma.discount.deleteMany({
          where: { OR: [{ sessionId: { in: cleanupSessionIds } }, { orderId: { in: cleanupOrderIds } }] },
        });
        await prisma.kotTicket.deleteMany({
          where: { OR: [{ sessionId: { in: cleanupSessionIds } }, { orderId: { in: cleanupOrderIds } }] },
        });
        await prisma.order.deleteMany({ where: { id: { in: cleanupOrderIds } } });
      }
      if (cleanupSessionIds.length > 0) {
        await prisma.payment.deleteMany({ where: { sessionId: { in: cleanupSessionIds } } });
        await prisma.invoice.deleteMany({ where: { sessionId: { in: cleanupSessionIds } } });
        await prisma.kotTicket.deleteMany({ where: { sessionId: { in: cleanupSessionIds } } });
        await prisma.order.deleteMany({ where: { sessionId: { in: cleanupSessionIds } } });
        await prisma.tableSession.deleteMany({ where: { id: { in: cleanupSessionIds } } });
      }
      if (cleanupTableIds.length > 0) {
        await prisma.diningTable.updateMany({
          where: { id: { in: cleanupTableIds } },
          data: { status: 'AVAILABLE', mergedIntoTableId: null },
        });
      }
      if (cleanupGuestPhones.length > 0) {
        await prisma.guest.deleteMany({
          where: { phone: { in: cleanupGuestPhones } },
        });
      }
    } finally {
      await app?.close();
      await prisma.$disconnect();
    }
  });

  it('rejects unauthorized WebSocket clients cleanly', async () => {
    const wsBadUrl = baseUrl.replace('http', 'ws') + '/ws?token=invalid-token-123';
    const closeCode = await new Promise<number>((resolve) => {
      const ws = new WebSocket(wsBadUrl);
      ws.on('close', (code) => resolve(code));
    });
    expect(closeCode).toBe(1008);
  });

  it('prevents duplicate simultaneous dining sessions on the same table and supports merge/transfer/split', async () => {
    const tablesRes = await app.inject({
      method: 'GET',
      url: '/api/v1/tables',
      headers: { authorization: `Bearer ${waiterToken}` },
    });
    expect(tablesRes.statusCode).toBe(200);
    const floors = tablesRes.json().floors as {
      tables: { id: string; tableNumber: string }[];
    }[];
    const allTables = floors.flatMap((f) => f.tables);
    const t7 = allTables.find((t) => t.tableNumber === 'T7')!;
    const t9 = allTables.find((t) => t.tableNumber === 'T9')!;
    const t10 = allTables.find((t) => t.tableNumber === 'T10')!;
    cleanupTableIds.push(t7.id, t9.id, t10.id);

    // Simultaneous session open race on T7
    const [r1, r2] = await Promise.all([
      app.inject({
        method: 'POST',
        url: '/api/v1/sessions',
        headers: { authorization: `Bearer ${waiterToken}` },
        payload: { tableId: t7.id, guestCount: 4 },
      }),
      app.inject({
        method: 'POST',
        url: '/api/v1/sessions',
        headers: { authorization: `Bearer ${cashierToken}` },
        payload: { tableId: t7.id, guestCount: 3 },
      }),
    ]);

    const codes = [r1.statusCode, r2.statusCode].sort();
    expect(codes).toEqual([201, 409]);

    const winner = r1.statusCode === 201 ? r1.json().session : r2.json().session;
    cleanupSessionIds.push(winner.id);

    // Add/update guests on session
    const guestRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/sessions/${winner.id}/guests`,
      headers: { authorization: `Bearer ${waiterToken}` },
      payload: { guestCount: 6, guestName: 'Kulkarni Family' },
    });
    expect(guestRes.statusCode).toBe(200);
    expect(guestRes.json().session.guestCount).toBe(6);

    // Merge T9 into T7 session (requires manager/admin with sessions:modify; waiter must be forbidden)
    const waiterMerge = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${winner.id}/merge`,
      headers: { authorization: `Bearer ${waiterToken}` },
      payload: { secondaryTableIds: [t9.id] },
    });
    expect(waiterMerge.statusCode).toBe(403);

    const mgrMerge = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${winner.id}/merge`,
      headers: { authorization: `Bearer ${managerToken}` },
      payload: { secondaryTableIds: [t9.id] },
    });
    expect(mgrMerge.statusCode).toBe(200);

    // Opening a session on merged T9 must be rejected
    const openOnMerged = await app.inject({
      method: 'POST',
      url: '/api/v1/sessions',
      headers: { authorization: `Bearer ${waiterToken}` },
      payload: { tableId: t9.id, guestCount: 2 },
    });
    expect(openOnMerged.statusCode).toBe(409);

    // Split T9 back to Available
    const splitRes = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${winner.id}/split-table`,
      headers: { authorization: `Bearer ${managerToken}` },
      payload: { tableId: t9.id },
    });
    expect(splitRes.statusCode).toBe(200);

    // Transfer session from T7 -> T10
    const transferRes = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${winner.id}/transfer`,
      headers: { authorization: `Bearer ${managerToken}` },
      payload: { targetTableId: t10.id, reason: 'Guest preferred larger table' },
    });
    expect(transferRes.statusCode).toBe(200);
    expect(transferRes.json().session.tableId).toBe(t10.id);

    // Close empty session -> T10 returns to AVAILABLE cleanly
    const closeRes = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${winner.id}/close`,
      headers: { authorization: `Bearer ${cashierToken}` },
    });
    expect(closeRes.statusCode).toBe(200);
  });

  it('executes full Table 8 16-step restaurant lifecycle with multi-station KOTs, partial prep, and live WebSocket sync', async () => {
    const wsUrlBase = baseUrl.replace('http', 'ws');
    const waiterConn = await connectWs(`${wsUrlBase}/ws?token=${encodeURIComponent(waiterToken)}&terminalCode=WAITER-01`);
    const kitchenConn = await connectWs(`${wsUrlBase}/ws?token=${encodeURIComponent(chefToken)}&terminalCode=KDS-01`);

    try {
      // Load Table 8 & Menu Catalog
      const [tablesRes, catalogRes] = await Promise.all([
        app.inject({ method: 'GET', url: '/api/v1/tables', headers: { authorization: `Bearer ${waiterToken}` } }),
        app.inject({ method: 'GET', url: '/api/v1/menu/catalog', headers: { authorization: `Bearer ${waiterToken}` } }),
      ]);
      const t8 = (tablesRes.json().floors as { tables: { id: string; tableNumber: string }[] }[])
        .flatMap((f) => f.tables)
        .find((t) => t.tableNumber === 'T8')!;
      cleanupTableIds.push(t8.id);

      const categories = catalogRes.json().categories as {
        slug: string;
        items: {
          id: string;
          name: string;
          basePrice: number;
          isApc: boolean;
          station: { code: string; name: string };
          addons: { id: string; name: string }[];
        }[];
      }[];
      const allMenuItems = categories.flatMap((c) => c.items);

      // Pick Tandoor item, Main Kitchen item, and Desserts item
      const tandoorItem = allMenuItems.find((i) => i.station.code === 'TANDOOR' && !i.isApc && i.basePrice > 0)!;
      const mainItem = allMenuItems.find((i) => i.station.code === 'MAIN_KITCHEN' && !i.isApc && i.basePrice > 0)!;
      const dessertItem = allMenuItems.find((i) => i.station.code === 'DESSERTS' && !i.isApc && i.basePrice > 0)!;

      // Step 5: Open Table 8 session for 6 guests
      const openSessRes = await app.inject({
        method: 'POST',
        url: '/api/v1/sessions',
        headers: { authorization: `Bearer ${waiterToken}` },
        payload: { tableId: t8.id, guestCount: 6, guestName: 'Table 8 Family' },
      });
      expect(openSessRes.statusCode).toBe(201);
      const session8 = openSessRes.json().session;
      cleanupSessionIds.push(session8.id);

      // Step 6 & 7: Waiter creates Order #1 with items across 3 stations + modifier + sends KOT
      const modifierId = tandoorItem.addons[0]?.id;
      const order1Res = await app.inject({
        method: 'POST',
        url: '/api/v1/orders',
        headers: { authorization: `Bearer ${waiterToken}` },
        payload: {
          orderType: 'DINE_IN',
          tableId: t8.id,
          sessionId: session8.id,
          submitToKitchen: true,
          items: [
            {
              menuItemId: tandoorItem.id,
              addonIds: modifierId ? [modifierId] : [],
              quantity: 2,
              notes: 'Well roasted',
            },
            {
              menuItemId: mainItem.id,
              quantity: 1,
            },
          ],
        },
      });
      expect(order1Res.statusCode).toBe(201);
      const { order: ord1, kots: ord1Kots } = order1Res.json();
      cleanupOrderIds.push(ord1.id);

      // Verify backend computed authoritative prices & split KOTs to TANDOOR + MAIN_KITCHEN
      expect(Number(ord1.subtotal)).toBeCloseTo(tandoorItem.basePrice * 2 + mainItem.basePrice, 2);
      expect(Number(ord1.totalAmount)).toBeGreaterThan(Number(ord1.subtotal));
      expect(ord1Kots.length).toBe(2);

      // Step 8: Kitchen terminal receives WS kot:created in real time
      await waitForWsEvent(kitchenConn.events, (e) => e.event === 'kot:created');

      // Incremental item added to Order 1 creates revision 2 KOT for Desserts only
      const addItemRes = await app.inject({
        method: 'POST',
        url: `/api/v1/orders/${ord1.id}/items`,
        headers: { authorization: `Bearer ${waiterToken}` },
        payload: {
          submitToKitchen: true,
          items: [{ menuItemId: dessertItem.id, quantity: 1 }],
        },
      });
      expect(addItemRes.statusCode).toBe(200);
      expect(addItemRes.json().kots.length).toBe(1);
      expect(addItemRes.json().kots[0].station.code).toBe('DESSERTS');

      // Step 9: Partial preparation on Kitchen terminal -> Tandoor KOT Ready while Main Kitchen Preparing
      const tandoorKot = ord1Kots.find((k: { station: { code: string } }) => k.station.code === 'TANDOOR')!;
      const mainKot = ord1Kots.find((k: { station: { code: string } }) => k.station.code === 'MAIN_KITCHEN')!;

      const prepRes = await app.inject({
        method: 'PATCH',
        url: `/api/v1/kitchen/kots/${mainKot.id}/status`,
        headers: { authorization: `Bearer ${chefToken}` },
        payload: { status: 'PREPARING' },
      });
      expect(prepRes.statusCode).toBe(200);

      const readyRes = await app.inject({
        method: 'PATCH',
        url: `/api/v1/kitchen/kots/${tandoorKot.id}/status`,
        headers: { authorization: `Bearer ${chefToken}` },
        payload: { status: 'READY' },
      });
      expect(readyRes.statusCode).toBe(200);

      // Step 10: Waiter terminal receives real-time kot:updated / order:updated
      await waitForWsEvent(waiterConn.events, (e) => e.event === 'kot:updated');

      // Step 11 & 12: Place Order #2 against Table 8 (attaches to same session!)
      const order2Res = await app.inject({
        method: 'POST',
        url: '/api/v1/orders',
        headers: { authorization: `Bearer ${waiterToken}` },
        payload: {
          orderType: 'DINE_IN',
          tableId: t8.id,
          submitToKitchen: true,
          items: [{ menuItemId: mainItem.id, quantity: 1 }],
        },
      });
      expect(order2Res.statusCode).toBe(201);
      const ord2 = order2Res.json().order;
      cleanupOrderIds.push(ord2.id);
      expect(ord2.sessionId).toBe(session8.id);

      // Step 13: Generate consolidated session bill (Cashier)
      const billRes = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${session8.id}/bill`,
        headers: { authorization: `Bearer ${cashierToken}` },
        payload: { customerName: 'Table 8 Family' },
      });
      expect(billRes.statusCode).toBe(201);
      const invoice = billRes.json().invoice;
      expect(invoice.items.length).toBe(4); // 3 items from ord1 + 1 item from ord2
      expect(Number(invoice.grandTotal)).toBeGreaterThan(0);

      // Cannot close before settling bill
      const prematureClose = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${session8.id}/close`,
        headers: { authorization: `Bearer ${cashierToken}` },
      });
      expect(prematureClose.statusCode).toBe(409);

      // Step 14: Settle bill (idempotent payment)
      const idemKey = `test-t8-pay-${Date.now()}`;
      const payRes = await app.inject({
        method: 'POST',
        url: `/api/v1/invoices/${invoice.id}/payments`,
        headers: { authorization: `Bearer ${cashierToken}` },
        payload: { idempotencyKey: idemKey, method: 'UPI', amount: invoice.grandTotal },
      });
      expect(payRes.statusCode).toBe(201);
      expect(payRes.json().invoice.status).toBe('PAID');

      // Replay identical payment key must be idempotent without double charge
      const replayRes = await app.inject({
        method: 'POST',
        url: `/api/v1/invoices/${invoice.id}/payments`,
        headers: { authorization: `Bearer ${cashierToken}` },
        payload: { idempotencyKey: idemKey, method: 'UPI', amount: invoice.grandTotal },
      });
      expect(replayRes.statusCode).toBe(200);
      expect(replayRes.json().idempotentReplay).toBe(true);

      // Step 15: Close session -> Table 8 enters CLEANING
      const closeRes = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${session8.id}/close`,
        headers: { authorization: `Bearer ${cashierToken}` },
      });
      expect(closeRes.statusCode).toBe(200);
      expect(closeRes.json().session.status).toBe('CLOSED');

      // Step 16: Mark Table 8 Cleaned -> AVAILABLE
      const cleanRes = await app.inject({
        method: 'PATCH',
        url: `/api/v1/tables/${t8.id}/status`,
        headers: { authorization: `Bearer ${waiterToken}` },
        payload: { status: 'AVAILABLE' },
      });
      expect(cleanRes.statusCode).toBe(200);
      expect(cleanRes.json().table.status).toBe('AVAILABLE');
    } finally {
      waiterConn.ws.close();
      kitchenConn.ws.close();
    }
  });

  it('supports concurrent QR ordering into one shared session and blocks QR orders once billed/closed', async () => {
    const [tablesRes, catalogRes] = await Promise.all([
      app.inject({ method: 'GET', url: '/api/v1/tables', headers: { authorization: `Bearer ${adminToken}` } }),
      app.inject({ method: 'GET', url: '/api/v1/menu/catalog', headers: { authorization: `Bearer ${adminToken}` } }),
    ]);
    const t6 = (tablesRes.json().floors as { tables: { id: string; tableNumber: string; qrToken: string }[] }[])
      .flatMap((f) => f.tables)
      .find((t) => t.tableNumber === 'T6')!;
    cleanupTableIds.push(t6.id);

    const dishA = (catalogRes.json().categories[0].items as { id: string; basePrice: number; isApc: boolean }[])
      .find((i) => !i.isApc && i.basePrice > 0)!;
    const dishB = (catalogRes.json().categories[1].items as { id: string; basePrice: number; isApc: boolean }[])
      .find((i) => !i.isApc && i.basePrice > 0)!;

    cleanupGuestPhones.push('+919800000011', '+919800000012');

    // First order without mandatory contact details must be rejected cleanly
    const rejectedNoContact = await app.inject({
      method: 'POST',
      url: `/api/v1/qr/tables/${t6.qrToken}/orders`,
      payload: {
        guestLabel: 'Anonymous',
        items: [{ menuItemId: dishA.id, quantity: 1 }],
      },
    });
    expect(rejectedNoContact.statusCode).toBe(400);

    // Person A & Person B scan Table 6 QR simultaneously with valid contacts
    const [qrA, qrB] = await Promise.all([
      app.inject({
        method: 'POST',
        url: `/api/v1/qr/tables/${t6.qrToken}/orders`,
        payload: {
          customer: {
            name: 'Guest Six A',
            email: 'guest6a@example.com',
            phone: '+91 98000 00011',
          },
          guestLabel: 'Person A',
          guestCount: 4,
          items: [{ menuItemId: dishA.id, quantity: 1 }],
        },
      }),
      app.inject({
        method: 'POST',
        url: `/api/v1/qr/tables/${t6.qrToken}/orders`,
        payload: {
          customer: {
            name: 'Guest Six B',
            email: 'guest6b@example.com',
            phone: '+91 98000 00012',
          },
          guestLabel: 'Person B',
          items: [{ menuItemId: dishB.id, quantity: 2 }],
        },
      }),
    ]);

    expect(qrA.statusCode).toBe(201);
    expect(qrB.statusCode).toBe(201);

    const ordA = qrA.json().order;
    const ordB = qrB.json().order;
    const trackTokenA = qrA.json().trackingToken as string;
    const trackTokenB = qrB.json().trackingToken as string;
    expect(trackTokenA).toBeTruthy();
    expect(trackTokenB).toBeTruthy();

    // Must NOT expose internal DB UUIDs on unauthenticated QR responses
    expect(ordA.id).toBeUndefined();
    expect(ordA.sessionId).toBeUndefined();
    expect(ordA.source).toBe('CUSTOMER_QR');

    // Query via staff API to retrieve DB IDs for cleanup and verify shared TableSession
    const staffOrdersRes = await app.inject({
      method: 'GET',
      url: '/api/v1/orders?source=CUSTOMER_QR&limit=20',
      headers: { authorization: `Bearer ${managerToken}` },
    });
    expect(staffOrdersRes.statusCode).toBe(200);
    const dbOrdA = (staffOrdersRes.json().orders as { id: string; orderNumber: string; sessionId: string; items: { id: string }[] }[])
      .find((o) => o.orderNumber === ordA.orderNumber)!;
    const dbOrdB = (staffOrdersRes.json().orders as { id: string; orderNumber: string; sessionId: string; items: { id: string }[] }[])
      .find((o) => o.orderNumber === ordB.orderNumber)!;

    cleanupOrderIds.push(dbOrdA.id, dbOrdB.id);
    cleanupSessionIds.push(dbOrdA.sessionId);

    // Must share exact same TableSession!
    expect(dbOrdA.sessionId).toBeTruthy();
    expect(dbOrdB.sessionId).toBe(dbOrdA.sessionId);

    // QR GET must NOT expose private customer details, session orders, or requiresContactInfo once recorded
    const scanRes = await app.inject({
      method: 'GET',
      url: `/api/v1/qr/tables/${t6.qrToken}`,
    });
    expect(scanRes.statusCode).toBe(200);
    expect(scanRes.json().canOrder).toBe(true);
    expect(scanRes.json().table.id).toBeUndefined();
    expect(scanRes.json().sessionState.requiresContactInfo).toBe(false);
    expect(scanRes.json().activeSession).toBeUndefined();
    expect(JSON.stringify(scanRes.json())).not.toContain('guest6a@example.com');

    // Tracking requires valid per-order trackingToken and returns only that order
    const unauthorizedTrack = await app.inject({
      method: 'GET',
      url: `/api/v1/qr/tables/${t6.qrToken}/orders/${ordA.orderNumber}`,
    });
    expect(unauthorizedTrack.statusCode).toBe(403);

    const trackA = await app.inject({
      method: 'GET',
      url: `/api/v1/qr/tables/${t6.qrToken}/orders/${ordA.orderNumber}`,
      headers: { 'x-order-token': trackTokenA },
    });
    expect(trackA.statusCode).toBe(200);
    expect(trackA.json().order.orderNumber).toBe(ordA.orderNumber);
    expect(trackA.json().order.tableNumber).toBe('T6');

    // Item availability rejection & item cancellation preserving history
    const toggleOff = await app.inject({
      method: 'PATCH',
      url: `/api/v1/menu/items/${dishA.id}/availability`,
      headers: { authorization: `Bearer ${managerToken}` },
      payload: { isAvailable: false },
    });
    expect(toggleOff.statusCode).toBe(200);

    try {
      const blockedAvail = await app.inject({
        method: 'POST',
        url: `/api/v1/qr/tables/${t6.qrToken}/orders`,
        payload: { guestLabel: 'Person C', items: [{ menuItemId: dishA.id, quantity: 1 }] },
      });
      expect(blockedAvail.statusCode).toBe(409);
    } finally {
      await app.inject({
        method: 'PATCH',
        url: `/api/v1/menu/items/${dishA.id}/availability`,
        headers: { authorization: `Bearer ${managerToken}` },
        payload: { isAvailable: true },
      });
    }

    // Cancel an item with reason (Manager) and verify row retained in history
    const cancelRes = await app.inject({
      method: 'POST',
      url: `/api/v1/orders/${dbOrdB.id}/items/${dbOrdB.items[0].id}/cancel`,
      headers: { authorization: `Bearer ${managerToken}` },
      payload: { reason: 'Guest changed mind' },
    });
    expect(cancelRes.statusCode).toBe(200);
    expect(cancelRes.json().order.items[0].status).toBe('CANCELLED');
    expect(cancelRes.json().order.items[0].cancelReason).toBe('Guest changed mind');

    // Generate bill -> QR ordering must now block new submissions cleanly
    const billRes = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${dbOrdA.sessionId}/bill`,
      headers: { authorization: `Bearer ${cashierToken}` },
      payload: {},
    });
    expect(billRes.statusCode).toBe(201);
    const inv = billRes.json().invoice;

    const scanAfterBill = await app.inject({
      method: 'GET',
      url: `/api/v1/qr/tables/${t6.qrToken}`,
    });
    expect(scanAfterBill.statusCode).toBe(200);
    expect(scanAfterBill.json().canOrder).toBe(false);

    // Settle, close, clean T6
    await app.inject({
      method: 'POST',
      url: `/api/v1/invoices/${inv.id}/payments`,
      headers: { authorization: `Bearer ${cashierToken}` },
      payload: { idempotencyKey: `qr-settle-${Date.now()}`, method: 'CASH', amount: inv.grandTotal },
    });
    await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${dbOrdA.sessionId}/close`,
      headers: { authorization: `Bearer ${cashierToken}` },
    });
    await app.inject({
      method: 'PATCH',
      url: `/api/v1/tables/${t6.id}/status`,
      headers: { authorization: `Bearer ${waiterToken}` },
      payload: { status: 'AVAILABLE' },
    });

    // After closing, closed session order tracking token must return 403 and scan resets cleanly
    const trackAfterClose = await app.inject({
      method: 'GET',
      url: `/api/v1/qr/tables/${t6.qrToken}/orders/${ordA.orderNumber}`,
      headers: { 'x-order-token': trackTokenA },
    });
    expect(trackAfterClose.statusCode).toBe(403);

    const scanAfterClose = await app.inject({
      method: 'GET',
      url: `/api/v1/qr/tables/${t6.qrToken}`,
    });
    expect(scanAfterClose.statusCode).toBe(200);
    expect(scanAfterClose.json().sessionState.hasActiveSession).toBe(false);
    expect(scanAfterClose.json().sessionState.requiresContactInfo).toBe(true);
  });

  it('executes complete 12-step Customer Self-Ordering acceptance scenario on Table 8 alongside Staff POS', async () => {
    const wsPortAddr = app.server.address();
    const wsPort = typeof wsPortAddr === 'object' && wsPortAddr ? wsPortAddr.port : 4000;
    const kitchenConn = await connectWs(`ws://127.0.0.1:${wsPort}/ws?token=${encodeURIComponent(chefToken)}`);

    try {
      const [tablesRes, catalogRes] = await Promise.all([
        app.inject({ method: 'GET', url: '/api/v1/tables', headers: { authorization: `Bearer ${adminToken}` } }),
        app.inject({ method: 'GET', url: '/api/v1/menu/catalog', headers: { authorization: `Bearer ${adminToken}` } }),
      ]);

      const t8 = (tablesRes.json().floors as { tables: { id: string; tableNumber: string; qrToken: string }[] }[])
        .flatMap((f) => f.tables)
        .find((t) => t.tableNumber === 'T8')!;
      const t9 = (tablesRes.json().floors as { tables: { id: string; tableNumber: string; qrToken: string }[] }[])
        .flatMap((f) => f.tables)
        .find((t) => t.tableNumber === 'T9')!;
      cleanupTableIds.push(t8.id);

      const allCategories = catalogRes.json().categories as {
        id: string;
        items: {
          id: string;
          name: string;
          basePrice: number;
          isApc: boolean;
          imageUrl: string | null;
          variants: { id: string; price: number }[];
          addons: { id: string }[];
        }[];
      }[];
      const foodItem = allCategories[0].items.find((i) => !i.isApc && i.basePrice > 0)!;
      const drinkOrSecondItem = allCategories[2].items.find((i) => !i.isApc && i.basePrice > 0)!;
      const staffDish = allCategories[3].items.find((i) => !i.isApc && i.basePrice > 0)!;

      // 1-2. Waiter opens Table 8 for 6 guests (without customer email/phone yet)
      const openSessRes = await app.inject({
        method: 'POST',
        url: '/api/v1/sessions',
        headers: { authorization: `Bearer ${waiterToken}` },
        payload: { tableId: t8.id, guestCount: 6 },
      });
      expect(openSessRes.statusCode).toBe(201);
      const t8SessionId = openSessRes.json().session.id as string;
      cleanupSessionIds.push(t8SessionId);

      // 3. Customer A scans Table 8 QR code -> sees menu (with images) and requiresContactInfo: true
      const scanA = await app.inject({
        method: 'GET',
        url: `/api/v1/qr/tables/${t8.qrToken}`,
      });
      expect(scanA.statusCode).toBe(200);
      expect(scanA.json().table.tableNumber).toBe('T8');
      expect(scanA.json().canOrder).toBe(true);
      expect(scanA.json().sessionState.hasActiveSession).toBe(true);
      expect(scanA.json().sessionState.requiresContactInfo).toBe(true);
      expect(scanA.json().menu.categories.length).toBeGreaterThanOrEqual(10);
      expect(scanA.json().menu.categories[0].items[0].imageUrl).toBeTruthy();

      // 4. Backend validates invalid email & phone cleanly
      const badContactRes = await app.inject({
        method: 'POST',
        url: `/api/v1/qr/tables/${t8.qrToken}/contact`,
        payload: {
          customer: { name: 'Aarav', email: 'not-an-email', phone: '123' },
        },
      });
      expect(badContactRes.statusCode).toBe(400);

      cleanupGuestPhones.push('+919876543210');

      // 4b. Customer A registers valid contact for the table
      const goodContactRes = await app.inject({
        method: 'POST',
        url: `/api/v1/qr/tables/${t8.qrToken}/contact`,
        payload: {
          customer: {
            name: 'Aarav Sharma',
            email: 'aarav.sharma@example.com',
            phone: '+91 98765 43210',
          },
        },
      });
      expect(goodContactRes.statusCode).toBe(200);
      expect(goodContactRes.json().sessionAttached).toBe(true);

      // 5. Customer A submits first order (variants/addons/notes)
      const orderARes = await app.inject({
        method: 'POST',
        url: `/api/v1/qr/tables/${t8.qrToken}/orders`,
        payload: {
          guestLabel: 'Aarav (Host)',
          notes: 'Start mild please',
          items: [
            {
              menuItemId: foodItem.id,
              variantId: foodItem.variants[0]?.id ?? null,
              addonIds: foodItem.addons[0] ? [foodItem.addons[0].id] : [],
              quantity: 2,
              notes: 'Extra hot bowl',
            },
          ],
        },
      });
      expect(orderARes.statusCode).toBe(201);
      const tokenA = orderARes.json().trackingToken as string;
      const ordANum = orderARes.json().order.orderNumber as string;
      expect(orderARes.json().order.source).toBe('CUSTOMER_QR');

      // 6. Kitchen receives the order via WebSocket + KDS API
      await waitForWsEvent(
        kitchenConn.events,
        (e) => e.event === 'kot:created' && (e.payload as { orderNumber?: string }).orderNumber === ordANum
      );
      const kdsRes = await app.inject({
        method: 'GET',
        url: '/api/v1/kitchen/kots?bucket=active',
        headers: { authorization: `Bearer ${chefToken}` },
      });
      expect(kdsRes.statusCode).toBe(200);
      const kotA = (kdsRes.json().tickets as { id: string; order: { orderNumber: string; source: string } }[])
        .find((k) => k.order.orderNumber === ordANum)!;
      expect(kotA).toBeTruthy();
      expect(kotA.order.source).toBe('CUSTOMER_QR');

      // Chef updates KOT A -> PREPARING; Customer A tracks live status
      await app.inject({
        method: 'PATCH',
        url: `/api/v1/kitchen/kots/${kotA.id}/status`,
        headers: { authorization: `Bearer ${chefToken}` },
        payload: { status: 'PREPARING' },
      });
      const trackARes = await app.inject({
        method: 'GET',
        url: `/api/v1/qr/tables/${t8.qrToken}/orders/${ordANum}`,
        headers: { 'x-order-token': tokenA },
      });
      expect(trackARes.statusCode).toBe(200);
      expect(trackARes.json().order.status).toBe('PREPARING');

      // Security: Wrong table QR (T9) must NOT grant access to Table 8's order
      const crossTableAttempt = await app.inject({
        method: 'GET',
        url: `/api/v1/qr/tables/${t9.qrToken}/orders/${ordANum}`,
        headers: { 'x-order-token': tokenA },
      });
      expect(crossTableAttempt.statusCode).toBe(403);

      // 7. Customer B scans same Table 8 QR -> contact NOT requested again, private info NOT leaked
      const scanB = await app.inject({
        method: 'GET',
        url: `/api/v1/qr/tables/${t8.qrToken}`,
      });
      expect(scanB.statusCode).toBe(200);
      expect(scanB.json().sessionState.requiresContactInfo).toBe(false);
      expect(JSON.stringify(scanB.json())).not.toContain('aarav.sharma@example.com');
      expect(JSON.stringify(scanB.json())).not.toContain('9876543210');

      const orderBRes = await app.inject({
        method: 'POST',
        url: `/api/v1/qr/tables/${t8.qrToken}/orders`,
        payload: {
          guestLabel: 'Customer B',
          items: [{ menuItemId: drinkOrSecondItem.id, quantity: 3 }],
        },
      });
      expect(orderBRes.statusCode).toBe(201);

      // 8-9. Waiter adds a third order via Staff POS (STAFF_POS) into Table 8's active session
      const waiterOrderRes = await app.inject({
        method: 'POST',
        url: '/api/v1/orders',
        headers: { authorization: `Bearer ${waiterToken}` },
        payload: {
          orderType: 'DINE_IN',
          tableId: t8.id,
          sessionId: t8SessionId,
          submitToKitchen: true,
          items: [{ menuItemId: staffDish.id, quantity: 1 }],
        },
      });
      expect(waiterOrderRes.statusCode).toBe(201);
      expect(waiterOrderRes.json().order.source).toBe('STAFF_POS');

      // 10. Verify all 3 orders belong to exact same TableSession and contact is saved
      const sessRes = await app.inject({
        method: 'GET',
        url: `/api/v1/sessions/${t8SessionId}`,
        headers: { authorization: `Bearer ${waiterToken}` },
      });
      expect(sessRes.statusCode).toBe(200);
      const sess = sessRes.json().session as {
        id: string;
        guest: { fullName: string; email: string; phone: string } | null;
        orders: { id: string; source: string }[];
      };
      expect(sess.guest?.fullName).toBe('Aarav Sharma');
      expect(sess.guest?.email).toBe('aarav.sharma@example.com');
      expect(sess.orders.length).toBe(3);
      expect(sess.orders.filter((o) => o.source === 'CUSTOMER_QR').length).toBe(2);
      expect(sess.orders.filter((o) => o.source === 'STAFF_POS').length).toBe(1);
      for (const o of sess.orders) cleanupOrderIds.push(o.id);

      // 11. Staff generates ONE consolidated GST bill
      const billRes = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${t8SessionId}/bill`,
        headers: { authorization: `Bearer ${cashierToken}` },
        payload: {},
      });
      expect(billRes.statusCode).toBe(201);
      const invoice = billRes.json().invoice as { id: string; grandTotal: number };

      // 12. Staff settles the bill & closes the session
      const payRes = await app.inject({
        method: 'POST',
        url: `/api/v1/invoices/${invoice.id}/payments`,
        headers: { authorization: `Bearer ${cashierToken}` },
        payload: {
          idempotencyKey: `t8-qr-accept-${Date.now()}`,
          method: 'UPI',
          amount: invoice.grandTotal,
        },
      });
      expect(payRes.statusCode).toBe(201);

      const closeRes = await app.inject({
        method: 'POST',
        url: `/api/v1/sessions/${t8SessionId}/close`,
        headers: { authorization: `Bearer ${cashierToken}` },
      });
      expect(closeRes.statusCode).toBe(200);
      expect(closeRes.json().session.status).toBe('CLOSED');

      // Closed session blocks further QR tracking token access cleanly
      const closedTrackRes = await app.inject({
        method: 'GET',
        url: `/api/v1/qr/tables/${t8.qrToken}/orders/${ordANum}`,
        headers: { 'x-order-token': tokenA },
      });
      expect(closedTrackRes.statusCode).toBe(403);

      await app.inject({
        method: 'PATCH',
        url: `/api/v1/tables/${t8.id}/status`,
        headers: { authorization: `Bearer ${waiterToken}` },
        payload: { status: 'AVAILABLE' },
      });
    } finally {
      kitchenConn.ws.close();
    }
  });
});

