import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import '../src/config/env.js';
import { buildApp } from '../src/app.js';
import { prisma } from '../src/db/prisma.js';

const dbConfigured =
  Boolean(process.env.DATABASE_URL) &&
  !String(process.env.DATABASE_URL).includes('YOUR_POSTGRES_PASSWORD');

function connectQrWs(url: string): Promise<{
  ws: WebSocket;
  events: { event: string; payload: any }[];
  closedPromise: Promise<{ code: number; reason: string }>;
}> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const events: { event: string; payload: any }[] = [];
    let resolved = false;
    let closeResolve!: (v: { code: number; reason: string }) => void;
    const closedPromise = new Promise<{ code: number; reason: string }>((res) => {
      closeResolve = res;
    });

    ws.on('message', (raw) => {
      const parsed = JSON.parse(raw.toString()) as { event: string; payload: any };
      events.push(parsed);
      if (parsed.event === 'session:sync' && !resolved) {
        resolved = true;
        resolve({ ws, events, closedPromise });
      }
    });

    ws.on('close', (code, reasonBuf) => {
      closeResolve({ code, reason: reasonBuf.toString() });
    });

    ws.on('error', (err) => {
      if (!resolved) reject(err);
    });
  });
}

async function waitForEvent(
  events: { event: string; payload: any }[],
  predicate: (e: { event: string; payload: any }) => boolean,
  timeoutMs = 3500
) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const found = events.find(predicate);
    if (found) return found;
    await new Promise((r) => setTimeout(r, 35));
  }
  throw new Error(
    `Timed out waiting for WS event (seen: ${events.map((e) => e.event).join(', ')})`
  );
}

describe.skipIf(!dbConfigured)(
  'QR Shared Table Ordering (Game-Lobby + WebSocket Shared Cart)',
  () => {
    let app: Awaited<ReturnType<typeof buildApp>>;
    let baseWsUrl = '';
    let adminToken = '';
    let cashierToken = '';
    let waiterToken = '';
    let chefToken = '';

    const cleanupSessionIds: string[] = [];
    const cleanupTableIds: string[] = [];
    const cleanupPhones: string[] = [];

    beforeAll(async () => {
      app = await buildApp();
      await app.listen({ host: '127.0.0.1', port: 0 });
      const addr = app.server.address();
      if (!addr || typeof addr === 'string') {
        throw new Error('Failed to bind ephemeral test port');
      }
      baseWsUrl = `ws://127.0.0.1:${addr.port}`;

      const logins = [
        { key: 'admin', username: 'admin', password: 'Admin@Sfs2026' },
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
        if (acc.key === 'cashier') cashierToken = tok;
        if (acc.key === 'waiter') waiterToken = tok;
        if (acc.key === 'chef') chefToken = tok;
      }
    });

    afterAll(async () => {
      try {
        if (cleanupSessionIds.length > 0) {
          await prisma.auditLog.deleteMany({
            where: { entityType: 'TableSession', entityId: { in: cleanupSessionIds } },
          });
          await prisma.payment.deleteMany({
            where: { sessionId: { in: cleanupSessionIds } },
          });
          await prisma.invoice.deleteMany({
            where: { sessionId: { in: cleanupSessionIds } },
          });
          await prisma.kotTicket.deleteMany({
            where: { sessionId: { in: cleanupSessionIds } },
          });
          await prisma.order.deleteMany({
            where: { sessionId: { in: cleanupSessionIds } },
          });
          await prisma.sharedCartItem.deleteMany({
            where: { sessionId: { in: cleanupSessionIds } },
          });
          await prisma.tableSessionParticipant.deleteMany({
            where: { sessionId: { in: cleanupSessionIds } },
          });
          await prisma.tableSession.deleteMany({
            where: { id: { in: cleanupSessionIds } },
          });
        }
        if (cleanupTableIds.length > 0) {
          await prisma.diningTable.updateMany({
            where: { id: { in: cleanupTableIds } },
            data: { status: 'AVAILABLE', mergedIntoTableId: null },
          });
        }
        if (cleanupPhones.length > 0) {
          await prisma.guest.deleteMany({ where: { phone: { in: cleanupPhones } } });
        }
      } finally {
        await app.close();
      }
    });

    it('rejects unknown tables, nonexistent join attempts, and concurrent duplicate session creation', async () => {
      const tablesRes = await app.inject({
        method: 'GET',
        url: '/api/v1/tables',
        headers: { authorization: `Bearer ${adminToken}` },
      });
      expect(tablesRes.statusCode).toBe(200);
      const t2 = (
        tablesRes.json().floors as {
          tables: { id: string; tableNumber: string }[];
        }[]
      )
        .flatMap((f) => f.tables)
        .find((t) => t.tableNumber === 'T2')!;
      cleanupTableIds.push(t2.id);

      // Unknown table number rejected cleanly
      const unknownRes = await app.inject({
        method: 'POST',
        url: '/api/v1/qr/sessions',
        payload: {
          tableNumber: 'T999',
          guestCount: 2,
          customer: { name: 'Ghost Guest', email: 'ghost@example.com', phone: '9820000111' },
        },
      });
      expect(unknownRes.statusCode).toBe(404);
      expect(unknownRes.json().error.code).toBe('TABLE_NOT_FOUND');

      // Joining table with no active session fails with NO_ACTIVE_SESSION
      const joinEmpty = await app.inject({
        method: 'POST',
        url: '/api/v1/qr/sessions/join',
        payload: { tableNumber: 'T2' },
      });
      expect(joinEmpty.statusCode).toBe(404);
      expect(joinEmpty.json().error.code).toBe('NO_ACTIVE_SESSION');

      // Simultaneous duplicate create race on T2 -> strictly 1 succeeds (201) & 1 conflicts (409 ACTIVE_SESSION_EXISTS)
      cleanupPhones.push('9820000101', '9820000102');
      const [c1, c2] = await Promise.all([
        app.inject({
          method: 'POST',
          url: '/api/v1/qr/sessions',
          payload: {
            tableNumber: 't2',
            guestCount: 3,
            customer: { name: 'Creator One', email: 'c1@example.com', phone: '9820000101' },
          },
        }),
        app.inject({
          method: 'POST',
          url: '/api/v1/qr/sessions',
          payload: {
            tableNumber: 'T2',
            guestCount: 5,
            customer: { name: 'Creator Two', email: 'c2@example.com', phone: '9820000102' },
          },
        }),
      ]);

      const sorted = [c1.statusCode, c2.statusCode].sort();
      expect(sorted).toEqual([201, 409]);

      const winner = c1.statusCode === 201 ? c1.json() : c2.json();
      const loser = c1.statusCode === 409 ? c1.json() : c2.json();

      cleanupSessionIds.push(winner.state.session.id);
      expect(winner.state.session.status).toBe('OPEN');
      expect(loser.error.code).toBe('ACTIVE_SESSION_EXISTS');
      expect(loser.error.details.canJoin).toBe(true);

      // Lookup confirms active joinable session without exposing guest contact details
      const lookup = await app.inject({
        method: 'GET',
        url: '/api/v1/qr/tables/lookup?tableNumber=T2',
      });
      expect(lookup.statusCode).toBe(200);
      expect(lookup.json().hasActiveSession).toBe(true);
      expect(lookup.json().canJoin).toBe(true);
      expect(lookup.json().canCreate).toBe(false);
    });

    it('runs full lobby workflow: create, join, real-time WS shared cart, conflict check, submit, KDS review, RMS inspection & session closure', async () => {
      const [tablesRes, catalogRes] = await Promise.all([
        app.inject({
          method: 'GET',
          url: '/api/v1/tables',
          headers: { authorization: `Bearer ${adminToken}` },
        }),
        app.inject({
          method: 'GET',
          url: '/api/v1/menu/catalog',
          headers: { authorization: `Bearer ${adminToken}` },
        }),
      ]);

      const t5 = (
        tablesRes.json().floors as {
          tables: { id: string; tableNumber: string }[];
        }[]
      )
        .flatMap((f) => f.tables)
        .find((t) => t.tableNumber === 'T5')!;
      cleanupTableIds.push(t5.id);

      const items = (
        catalogRes.json().categories as {
          items: { id: string; name: string; basePrice: number; isAvailable: boolean }[];
        }[]
      ).flatMap((c) => c.items);
      const dishA = items.find((i) => i.isAvailable && i.basePrice > 0)!;
      const dishB = items.find((i) => i.id !== dishA.id && i.isAvailable && i.basePrice > 0)!;

      // 1. Creator Aarav creates session on Table T5
      cleanupPhones.push('9820000501');
      const createRes = await app.inject({
        method: 'POST',
        url: '/api/v1/qr/sessions',
        payload: {
          tableNumber: 'T5',
          guestCount: 4,
          customer: { name: 'Aarav', email: 'aarav@example.com', phone: '9820000501' },
        },
      });
      expect(createRes.statusCode).toBe(201);
      const tokenA = createRes.json().participantToken as string;
      const sessionId = createRes.json().state.session.id as string;
      cleanupSessionIds.push(sessionId);
      expect(createRes.json().state.session.status).toBe('OPEN');
      expect(createRes.json().state.participantCount).toBe(1);

      // 2. Participant Riya joins Table T5 using only table number + optional display name
      const joinRes = await app.inject({
        method: 'POST',
        url: '/api/v1/qr/sessions/join',
        payload: { tableNumber: 'T5', displayName: 'Riya' },
      });
      expect(joinRes.statusCode).toBe(200);
      const tokenB = joinRes.json().participantToken as string;
      expect(tokenB).not.toBe(tokenA);
      expect(joinRes.json().state.session.id).toBe(sessionId);
      expect(joinRes.json().state.participantCount).toBe(2);
      // Creator private contact is never exposed in participant state
      expect(JSON.stringify(joinRes.json().state)).not.toContain('aarav@example.com');
      expect(JSON.stringify(joinRes.json().state)).not.toContain('9820000501');

      // Participant 3 joins without custom name -> assigned Guest 3
      const joinCRes = await app.inject({
        method: 'POST',
        url: '/api/v1/qr/sessions/join',
        payload: { tableNumber: 'T5' },
      });
      expect(joinCRes.statusCode).toBe(200);
      expect(joinCRes.json().state.currentParticipant.displayName).toBe('Guest 3');
      expect(joinCRes.json().state.participantCount).toBe(3);

      // 3. Connect Participant A and Participant B over WebSockets
      const connA = await connectQrWs(
        `${baseWsUrl}/ws/qr?participantToken=${encodeURIComponent(tokenA)}`
      );
      const connB = await connectQrWs(
        `${baseWsUrl}/ws/qr?participantToken=${encodeURIComponent(tokenB)}`
      );

      try {
        // 4. Simultaneous cart additions from Aarav & Riya -> both preserved cleanly & broadcasted
        const [addARes, addBRes] = await Promise.all([
          app.inject({
            method: 'POST',
            url: '/api/v1/qr/session/cart/items',
            headers: { 'x-participant-token': tokenA },
            payload: { menuItemId: dishA.id, quantity: 1 },
          }),
          app.inject({
            method: 'POST',
            url: '/api/v1/qr/session/cart/items',
            headers: { 'x-participant-token': tokenB },
            payload: { menuItemId: dishB.id, quantity: 2 },
          }),
        ]);
        expect(addARes.statusCode).toBe(200);
        expect(addBRes.statusCode).toBe(200);

        const stateCheck = await app.inject({
          method: 'GET',
          url: '/api/v1/qr/session/state',
          headers: { 'x-participant-token': tokenA },
        });
        expect(stateCheck.statusCode).toBe(200);
        const cartItems = stateCheck.json().state.cart.items as {
          id: string;
          itemName: string;
          quantity: number;
          version: number;
          addedByName: string;
        }[];
        expect(stateCheck.json().state.session.status).toBe('ORDERING');
        expect(cartItems.length).toBe(2);
        expect(cartItems.find((i) => i.itemName === dishA.name)?.addedByName).toBe('Aarav');
        expect(cartItems.find((i) => i.itemName === dishB.name)?.addedByName).toBe('Riya');

        // Both WS participants saw cart:updated broadcasts
        await waitForEvent(
          connA.events,
          (e) => e.event === 'cart:updated' && e.payload?.cart?.totalCount === 3
        );
        await waitForEvent(
          connB.events,
          (e) => e.event === 'cart:updated' && e.payload?.cart?.totalCount === 3
        );

        // 5. Optimistic concurrency check: Aarav updates dishA (version 1->2), Riya tries stale version=1 -> 409
        const lineA = cartItems.find((i) => i.itemName === dishA.name)!;
        const freshUpdate = await app.inject({
          method: 'PATCH',
          url: `/api/v1/qr/session/cart/items/${lineA.id}`,
          headers: { 'x-participant-token': tokenA },
          payload: { quantity: 3, expectedVersion: lineA.version },
        });
        expect(freshUpdate.statusCode).toBe(200);

        const staleUpdate = await app.inject({
          method: 'PATCH',
          url: `/api/v1/qr/session/cart/items/${lineA.id}`,
          headers: { 'x-participant-token': tokenB },
          payload: { quantity: 9, expectedVersion: lineA.version },
        });
        expect(staleUpdate.statusCode).toBe(409);
        expect(staleUpdate.json().error.code).toBe('STALE_CART_STATE');
        expect(staleUpdate.json().error.details.cart.items.find((i: any) => i.id === lineA.id).quantity).toBe(3);

        // 6. Disconnect connB temporarily, modify cart, reconnect connB -> auto resyncs full state
        connB.ws.close(1000, 'Simulated drop');
        await connB.closedPromise;
        await app.inject({
          method: 'PATCH',
          url: `/api/v1/qr/session/cart/items/${lineA.id}`,
          headers: { 'x-participant-token': tokenA },
          payload: { quantity: 2, expectedVersion: 2 },
        });

        const connBReconnected = await connectQrWs(
          `${baseWsUrl}/ws/qr?participantToken=${encodeURIComponent(tokenB)}`
        );
        try {
          const resyncedInit = connBReconnected.events.find((e) => e.event === 'session:sync')!;
          expect(resyncedInit.payload.cart.totalCount).toBe(4); // 2 + 2

          // 7. RMS Session Inspector displays all fields (including live shared cart before submit)
          const rmsBeforeSubmit = await app.inject({
            method: 'GET',
            url: `/api/v1/sessions/${sessionId}`,
            headers: { authorization: `Bearer ${adminToken}` },
          });
          expect(rmsBeforeSubmit.statusCode).toBe(200);
          const rmsSess = rmsBeforeSubmit.json().session;
          expect(rmsSess.creatorName).toBe('Aarav');
          expect(rmsSess.creatorEmail).toBe('aarav@example.com');
          expect(rmsSess.creatorPhone).toBe('9820000501');
          expect(rmsSess.participantCount).toBe(3);
          expect(rmsSess.sharedCartItems.length).toBe(2);
          expect(rmsSess.summary.sharedCartCount).toBe(4);

          // 8. Simultaneous double-submit race from A and B -> exactly 1 order created, 1 safely rejected
          const [subA, subB] = await Promise.all([
            app.inject({
              method: 'POST',
              url: '/api/v1/qr/session/submit',
              headers: { 'x-participant-token': tokenA },
              payload: { notes: 'Serve starters together' },
            }),
            app.inject({
              method: 'POST',
              url: '/api/v1/qr/session/submit',
              headers: { 'x-participant-token': tokenB },
              payload: {},
            }),
          ]);
          expect([subA.statusCode, subB.statusCode].sort()).toEqual([201, 409]);
          const orderOutcome = subA.statusCode === 201 ? subA.json() : subB.json();
          expect(orderOutcome.order.source).toBe('CUSTOMER_QR');
          expect(orderOutcome.state.cart.items.length).toBe(0);

          // 9. Customer cannot update Kitchen status directly (must be staff!)
          const kdsList = await app.inject({
            method: 'GET',
            url: '/api/v1/kitchen/kots?bucket=active',
            headers: { authorization: `Bearer ${chefToken}` },
          });
          expect(kdsList.statusCode).toBe(200);
          const kot = (kdsList.json().tickets as any[]).find(
            (k) => k.order.orderNumber === orderOutcome.order.orderNumber
          );
          expect(kot).toBeTruthy();
          expect(kot.status).toBe('NEW');

          const unauthorizedChefCall = await app.inject({
            method: 'PATCH',
            url: `/api/v1/kitchen/kots/${kot.id}/status`,
            headers: { 'x-participant-token': tokenA },
            payload: { status: 'PREPARING' },
          });
          expect(unauthorizedChefCall.statusCode).toBe(401);

          // Staff reviews/accepts & cooks KOT -> synced live to customer WebSocket
          const acceptRes = await app.inject({
            method: 'PATCH',
            url: `/api/v1/kitchen/kots/${kot.id}/status`,
            headers: { authorization: `Bearer ${chefToken}` },
            payload: { status: 'ACCEPTED' },
          });
          expect(acceptRes.statusCode).toBe(200);

          const prepRes = await app.inject({
            method: 'PATCH',
            url: `/api/v1/kitchen/kots/${kot.id}/status`,
            headers: { authorization: `Bearer ${chefToken}` },
            payload: { status: 'PREPARING' },
          });
          expect(prepRes.statusCode).toBe(200);

          await waitForEvent(
            connBReconnected.events,
            (e) =>
              e.event === 'session:sync' &&
              e.payload?.orders?.some(
                (o: any) =>
                  o.orderNumber === orderOutcome.order.orderNumber && o.status === 'PREPARING'
              )
          );

          // 10. Additional items added in round 2 + Staff POS order in same session -> earlier order remains immutable
          const round2Add = await app.inject({
            method: 'POST',
            url: '/api/v1/qr/session/cart/items',
            headers: { 'x-participant-token': tokenA },
            payload: { menuItemId: dishB.id, quantity: 1 },
          });
          expect(round2Add.statusCode).toBe(200);
          expect(round2Add.json().state.cart.totalCount).toBe(1);

          const staffPosOrder = await app.inject({
            method: 'POST',
            url: '/api/v1/orders',
            headers: { authorization: `Bearer ${waiterToken}` },
            payload: {
              orderType: 'DINE_IN',
              sessionId,
              items: [{ menuItemId: dishA.id, quantity: 1 }],
            },
          });
          expect(staffPosOrder.statusCode).toBe(201);

          // 11. Billing -> Paid -> Closed lifecycle
          const billRes = await app.inject({
            method: 'POST',
            url: `/api/v1/sessions/${sessionId}/bill`,
            headers: { authorization: `Bearer ${cashierToken}` },
            payload: {},
          });
          expect(billRes.statusCode).toBe(201);
          const inv = billRes.json().invoice;

          const stateInBilling = await app.inject({
            method: 'GET',
            url: '/api/v1/qr/session/state',
            headers: { 'x-participant-token': tokenA },
          });
          expect(stateInBilling.json().state.session.status).toBe('BILLING');

          // Billing locks new joins & cart additions
          const joinWhileBilling = await app.inject({
            method: 'POST',
            url: '/api/v1/qr/sessions/join',
            payload: { tableNumber: 'T5' },
          });
          expect(joinWhileBilling.statusCode).toBe(409);

          const addWhileBilling = await app.inject({
            method: 'POST',
            url: '/api/v1/qr/session/cart/items',
            headers: { 'x-participant-token': tokenA },
            payload: { menuItemId: dishA.id, quantity: 1 },
          });
          expect(addWhileBilling.statusCode).toBe(409);

          // Settle invoice -> session moves to PAID
          const payRes = await app.inject({
            method: 'POST',
            url: `/api/v1/invoices/${inv.id}/payments`,
            headers: { authorization: `Bearer ${cashierToken}` },
            payload: {
              idempotencyKey: `t5-lobby-settle-${Date.now()}`,
              method: 'UPI',
              amount: inv.grandTotal,
            },
          });
          expect(payRes.statusCode).toBe(201);

          // Staff closes session -> session becomes CLOSED, WS gets session:closed, tokens revoked
          const closeRes = await app.inject({
            method: 'POST',
            url: `/api/v1/sessions/${sessionId}/close`,
            headers: { authorization: `Bearer ${cashierToken}` },
          });
          expect(closeRes.statusCode).toBe(200);
          expect(closeRes.json().session.status).toBe('CLOSED');

          await waitForEvent(connA.events, (e) => e.event === 'session:closed');
          await waitForEvent(connBReconnected.events, (e) => e.event === 'session:closed');

          // Subsequent participant operations & WS connect must be rejected cleanly
          const cartAfterClose = await app.inject({
            method: 'POST',
            url: '/api/v1/qr/session/cart/items',
            headers: { 'x-participant-token': tokenA },
            payload: { menuItemId: dishA.id, quantity: 1 },
          });
          expect(cartAfterClose.statusCode).toBe(403);
          expect(cartAfterClose.json().error.code).toBe('SESSION_CLOSED');

          const submitAfterClose = await app.inject({
            method: 'POST',
            url: '/api/v1/qr/session/submit',
            headers: { 'x-participant-token': tokenB },
            payload: {},
          });
          expect(submitAfterClose.statusCode).toBe(403);

          // Historical session & orders remain intact for RMS inspection
          const listHistory = await app.inject({
            method: 'GET',
            url: '/api/v1/sessions?status=CLOSED&limit=20',
            headers: { authorization: `Bearer ${adminToken}` },
          });
          expect(listHistory.statusCode).toBe(200);
          const hist = (listHistory.json().sessions as any[]).find((s) => s.id === sessionId);
          expect(hist).toBeTruthy();
          expect(hist.orders).toBeUndefined();
          expect(hist.orderCount).toBe(2); // 1 QR + 1 POS
          expect(hist.creatorEmail).toBe('aarav@example.com');

          const detailHistory = await app.inject({
            method: 'GET',
            url: `/api/v1/sessions/${sessionId}`,
            headers: { authorization: `Bearer ${adminToken}` },
          });
          expect(detailHistory.statusCode).toBe(200);
          expect(detailHistory.json().session.status).toBe('CLOSED');
          expect(detailHistory.json().session.orders.length).toBe(2);
        } finally {
          connBReconnected.ws.close();
        }
      } finally {
        connA.ws.close();
      }
    });
  }
);
