import crypto from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  ACTIVE_SESSION_STATUSES_LIST,
  ORDERABLE_SESSION_STATUSES_LIST,
  QrCartAddItemSchema,
  QrCartClearSchema,
  QrCartUpdateItemSchema,
  QrCreateSessionSchema,
  QrJoinSessionSchema,
  QrRegisterContactSchema,
  QrSubmitCartSchema,
  QrSubmitOrderSchema,
  QrTableNumberSchema,
} from '@sfs-rms/shared';
import { prisma } from '../../db/prisma.js';
import { wsHub } from '../../realtime/wsHub.js';
import {
  AppError,
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../../utils/AppError.js';
import { getPublicMenu } from '../menu/menu.service.js';
import {
  createOrderWorkflow,
  hasCompleteGuestContact,
  hashTrackingToken,
  registerQrSessionContact,
} from '../orders/orders.service.js';
import {
  addSharedCartItem,
  clearSharedCart,
  createQrTableSession,
  getPublicTableStatus,
  getQrSessionStateForParticipant,
  getQrSessionSyncSnapshot,
  joinQrTableSession,
  submitSharedCartOrder,
  updateSharedCartItem,
} from './qrLobby.service.js';

const QR_TOKEN_REGEX = /^[A-Za-z0-9_-]{6,64}$/;

function extractParticipantToken(request: FastifyRequest): string {
  const headerToken = request.headers['x-participant-token'];
  if (typeof headerToken === 'string' && headerToken.trim()) {
    return headerToken.trim();
  }
  const authHeader = request.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const queryToken = (request.query as { token?: string })?.token;
  if (typeof queryToken === 'string' && queryToken.trim()) {
    return queryToken.trim();
  }
  throw new AppError('Participant session token is required', 401, 'PARTICIPANT_TOKEN_REQUIRED');
}

async function resolveActiveQrTable(qrToken: string) {
  if (!QR_TOKEN_REGEX.test(qrToken)) {
    throw new NotFoundError('Invalid or inactive table QR code');
  }

  const table = await prisma.diningTable.findFirst({
    where: { qrToken, deletedAt: null, isActive: true },
    include: {
      floor: { select: { name: true } },
      sessionTables: {
        where: { isActive: true },
        include: {
          session: {
            include: {
              guest: {
                select: {
                  fullName: true,
                  email: true,
                  phone: true,
                },
              },
            },
          },
        },
      },
    },
  });

  if (!table) {
    throw new NotFoundError('Invalid or inactive table QR code');
  }
  return table;
}

function sanitizeCustomerOrder(
  order: {
    orderNumber: string;
    status: string;
    source: string;
    guestLabel: string | null;
    notes: string | null;
    subtotal: unknown;
    taxAmount: unknown;
    discountAmount: unknown;
    totalAmount: unknown;
    createdAt: Date;
    updatedAt?: Date;
    items: {
      itemNameSnapshot: string;
      variantNameSnapshot: string | null;
      quantity: number;
      cancelledQuantity: number;
      status: string;
      notes: string | null;
      lineTotal: unknown;
      modifiers?: { nameSnapshot: string; price: unknown }[];
    }[];
  },
  tableNumber: string
) {
  return {
    orderNumber: order.orderNumber,
    tableNumber,
    status: order.status,
    source: order.source,
    guestLabel: order.guestLabel,
    notes: order.notes,
    subtotal: Number(order.subtotal),
    taxAmount: Number(order.taxAmount),
    discountAmount: Number(order.discountAmount),
    totalAmount: Number(order.totalAmount),
    createdAt: order.createdAt.toISOString(),
    updatedAt: (order.updatedAt ?? order.createdAt).toISOString(),
    items: order.items.map((it) => ({
      name: it.itemNameSnapshot,
      variant: it.variantNameSnapshot,
      quantity: Math.max(0, it.quantity - it.cancelledQuantity),
      orderedQuantity: it.quantity,
      cancelledQuantity: it.cancelledQuantity,
      status: it.status,
      notes: it.notes,
      lineTotal: Number(it.lineTotal),
      modifiers:
        it.modifiers?.map((m) => ({
          name: m.nameSnapshot,
          price: Number(m.price),
        })) ?? [],
    })),
  };
}

export async function qrRoutes(app: FastifyInstance) {
  // Register live resync callback for WebSocket /ws/qr connections
  wsHub.setQrSyncResolver(getQrSessionSyncSnapshot);

  app.get(
    '/api/v1/qr/menu',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (_request, reply) => {
      const menu = await getPublicMenu({ channel: 'qr', includeUnavailable: true });
      reply.header('Cache-Control', 'no-cache, must-revalidate');
      return reply.send({ menu });
    }
  );

  // =========================================================================
  // GAME-LOBBY TABLE SESSION & SHARED CART ROUTES (Single Generic QR Flow)
  // =========================================================================

  app.get(
    '/api/v1/qr/tables/lookup',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const raw = String((request.query as { tableNumber?: string })?.tableNumber || '');
      const parsed = QrTableNumberSchema.safeParse(raw);
      if (!parsed.success) {
        throw new BadRequestError('Please enter a valid table number', parsed.error.flatten());
      }
      const status = await getPublicTableStatus(parsed.data);
      return reply.send(status);
    }
  );

  app.post(
    '/api/v1/qr/sessions',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const parsed = QrCreateSessionSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new BadRequestError(
          'Please enter a valid table number, guest count, name, email, and phone number.',
          parsed.error.flatten()
        );
      }

      const [outcome, menu] = await Promise.all([
        createQrTableSession({
          tableNumber: parsed.data.tableNumber,
          guestCount: parsed.data.guestCount,
          customer: parsed.data.customer,
          ipAddress: request.ip,
        }),
        getPublicMenu({ channel: 'qr', includeUnavailable: true }),
      ]);

      return reply.status(201).send({
        participantToken: outcome.participantToken,
        state: outcome.state,
        menu,
      });
    }
  );

  app.post(
    '/api/v1/qr/sessions/join',
    { config: { rateLimit: { max: 90, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const parsed = QrJoinSessionSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new BadRequestError('Please enter a valid table number.', parsed.error.flatten());
      }

      const [outcome, menu] = await Promise.all([
        joinQrTableSession({
          tableNumber: parsed.data.tableNumber,
          displayName: parsed.data.displayName,
          ipAddress: request.ip,
        }),
        getPublicMenu({ channel: 'qr', includeUnavailable: true }),
      ]);

      return reply.status(200).send({
        participantToken: outcome.participantToken,
        state: outcome.state,
        menu,
      });
    }
  );

  app.get(
    '/api/v1/qr/session/state',
    { config: { rateLimit: { max: 240, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const participantToken = extractParticipantToken(request);
      const includeMenu = (request.query as { includeMenu?: string })?.includeMenu !== 'false';
      const [state, menu] = await Promise.all([
        getQrSessionStateForParticipant(participantToken),
        includeMenu ? getPublicMenu({ channel: 'qr', includeUnavailable: true }) : Promise.resolve(null),
      ]);

      return reply.send({
        state,
        ...(menu ? { menu } : {}),
      });
    }
  );

  app.post(
    '/api/v1/qr/session/cart/items',
    { config: { rateLimit: { max: 240, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const participantToken = extractParticipantToken(request);
      const parsed = QrCartAddItemSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new BadRequestError('Invalid cart item payload', parsed.error.flatten());
      }

      const state = await addSharedCartItem({
        participantToken,
        menuItemId: parsed.data.menuItemId,
        variantId: parsed.data.variantId,
        addonIds: parsed.data.addonIds,
        quantity: parsed.data.quantity,
        notes: parsed.data.notes,
        expectedCartVersion: parsed.data.expectedCartVersion,
      });

      return reply.send({ state });
    }
  );

  app.patch(
    '/api/v1/qr/session/cart/items/:cartItemId',
    { config: { rateLimit: { max: 240, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const participantToken = extractParticipantToken(request);
      const { cartItemId } = request.params as { cartItemId: string };
      const parsed = QrCartUpdateItemSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new BadRequestError('Invalid cart quantity update', parsed.error.flatten());
      }

      const state = await updateSharedCartItem({
        participantToken,
        cartItemId,
        quantity: parsed.data.quantity,
        expectedVersion: parsed.data.expectedVersion,
        expectedCartVersion: parsed.data.expectedCartVersion,
      });

      return reply.send({ state });
    }
  );

  app.delete(
    '/api/v1/qr/session/cart/items/:cartItemId',
    { config: { rateLimit: { max: 240, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const participantToken = extractParticipantToken(request);
      const { cartItemId } = request.params as { cartItemId: string };
      const q = request.query as { expectedVersion?: string; expectedCartVersion?: string };

      const state = await updateSharedCartItem({
        participantToken,
        cartItemId,
        quantity: 0,
        expectedVersion: q?.expectedVersion ? Number(q.expectedVersion) : undefined,
        expectedCartVersion: q?.expectedCartVersion ? Number(q.expectedCartVersion) : undefined,
      });

      return reply.send({ state });
    }
  );

  app.delete(
    '/api/v1/qr/session/cart',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const participantToken = extractParticipantToken(request);
      const parsed = QrCartClearSchema.safeParse(request.body ?? {});
      const state = await clearSharedCart({
        participantToken,
        expectedCartVersion: parsed.success ? parsed.data.expectedCartVersion : undefined,
      });

      return reply.send({ state });
    }
  );

  app.post(
    '/api/v1/qr/session/submit',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const participantToken = extractParticipantToken(request);
      const parsed = QrSubmitCartSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new BadRequestError('Invalid order submission payload', parsed.error.flatten());
      }

      const outcome = await submitSharedCartOrder({
        participantToken,
        notes: parsed.data.notes,
        expectedCartVersion: parsed.data.expectedCartVersion,
        ipAddress: request.ip,
      });

      return reply.status(201).send(outcome);
    }
  );

  // =========================================================================
  // PER-TABLE TOKEN QR ROUTES (Retained for backward compatibility)
  // =========================================================================

  app.get(
    '/api/v1/qr/tables/:qrToken',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const { qrToken } = request.params as { qrToken: string };
      const table = await resolveActiveQrTable(qrToken);

      const safeTable = {
        tableNumber: table.tableNumber,
        label: table.label,
        capacity: table.capacity,
        floorName: table.floor.name,
        status: table.status,
      };

      if (table.status === 'OUT_OF_SERVICE' || table.status === 'CLEANING') {
        return reply.send({
          canOrder: false,
          reason: `Table ${table.tableNumber} is currently ${table.status.toLowerCase().replace('_', ' ')}`,
          table: safeTable,
          sessionState: {
            hasActiveSession: false,
            sessionStatus: null,
            canOrder: false,
            requiresContactInfo: false,
            guestCount: null,
          },
          menu: null,
        });
      }

      const activeLink = table.sessionTables.find((st) =>
        (ACTIVE_SESSION_STATUSES_LIST as readonly string[]).includes(st.session.status)
      );
      const activeSession = activeLink?.session ?? null;

      if (
        activeSession &&
        !(ORDERABLE_SESSION_STATUSES_LIST as readonly string[]).includes(activeSession.status)
      ) {
        return reply.send({
          canOrder: false,
          reason:
            activeSession.status === 'PAID'
              ? 'Payment is completed for this session.'
              : 'Bill has been requested for this table. Please contact your steward to reopen or add items.',
          table: safeTable,
          sessionState: {
            hasActiveSession: true,
            sessionStatus: activeSession.status,
            canOrder: false,
            requiresContactInfo: false,
            guestCount: activeSession.guestCount,
          },
          menu: null,
        });
      }

      const hasContact = hasCompleteGuestContact(activeSession?.guest);
      const menu = await getPublicMenu({ channel: 'qr', includeUnavailable: true });

      return reply.send({
        canOrder: true,
        table: safeTable,
        sessionState: {
          hasActiveSession: Boolean(activeSession),
          sessionStatus: activeSession?.status ?? null,
          canOrder: true,
          requiresContactInfo: !hasContact,
          guestCount: activeSession?.guestCount ?? null,
        },
        menu,
      });
    }
  );

  app.post(
    '/api/v1/qr/tables/:qrToken/contact',
    { config: { rateLimit: { max: 25, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const { qrToken } = request.params as { qrToken: string };
      const parsed = QrRegisterContactSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new BadRequestError('Please enter valid name, email, and mobile number', parsed.error.flatten());
      }

      const table = await resolveActiveQrTable(qrToken);
      const outcome = await registerQrSessionContact({
        tableId: table.id,
        customer: parsed.data.customer,
        ipAddress: request.ip,
      });

      return reply.send(outcome);
    }
  );

  app.post(
    '/api/v1/qr/tables/:qrToken/orders',
    { config: { rateLimit: { max: 25, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const { qrToken } = request.params as { qrToken: string };
      const parsed = QrSubmitOrderSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new BadRequestError('Invalid customer order payload', parsed.error.flatten());
      }

      const table = await resolveActiveQrTable(qrToken);
      if (table.status === 'OUT_OF_SERVICE' || table.status === 'CLEANING') {
        throw new ConflictError(`Table ${table.tableNumber} is currently ${table.status}`);
      }

      const outcome = await createOrderWorkflow({
        orderType: 'DINE_IN',
        tableId: table.id,
        guestCount: parsed.data.guestCount ?? 2,
        customer: parsed.data.customer,
        notes: parsed.data.notes ?? null,
        priority: 'NORMAL',
        submitToKitchen: true,
        items: parsed.data.items,
        actorEmployeeId: null,
        source: 'CUSTOMER_QR',
        guestLabel:
          parsed.data.guestLabel || parsed.data.customer?.name || 'Table Guest',
        terminalId: null,
        ipAddress: request.ip,
      });

      return reply.status(201).send({
        trackingToken: outcome.trackingToken,
        order: sanitizeCustomerOrder(outcome.order, table.tableNumber),
      });
    }
  );

  app.get(
    '/api/v1/qr/tables/:qrToken/orders/:orderNumber',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const { qrToken, orderNumber } = request.params as {
        qrToken: string;
        orderNumber: string;
      };
      const headerToken = request.headers['x-order-token'];
      const queryToken = (request.query as { token?: string })?.token;
      const trackingToken =
        typeof headerToken === 'string' && headerToken.trim()
          ? headerToken.trim()
          : typeof queryToken === 'string' && queryToken.trim()
          ? queryToken.trim()
          : '';

      if (!trackingToken) {
        throw new ForbiddenError('Order tracking access token is required');
      }

      const table = await resolveActiveQrTable(qrToken);
      const order = await prisma.order.findUnique({
        where: { orderNumber },
        include: {
          table: { select: { tableNumber: true } },
          session: {
            select: {
              status: true,
              sessionTables: {
                where: { isActive: true },
                select: { tableId: true },
              },
            },
          },
          items: {
            orderBy: { createdAt: 'asc' },
            include: { modifiers: true },
          },
        },
      });

      if (!order || !order.trackingTokenHash) {
        throw new ForbiddenError('Invalid order number or tracking token');
      }

      const belongsToTable =
        order.tableId === table.id ||
        Boolean(order.session?.sessionTables.some((st) => st.tableId === table.id));
      if (!belongsToTable) {
        throw new ForbiddenError('Invalid order number or tracking token');
      }

      const expectedBuf = Buffer.from(order.trackingTokenHash, 'utf8');
      const actualBuf = Buffer.from(hashTrackingToken(trackingToken), 'utf8');
      if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
        throw new ForbiddenError('Invalid order number or tracking token');
      }

      if (!order.session || order.session.status === 'CLOSED') {
        throw new AppError(
          'This dining session is closed; QR order tracking access has expired',
          403,
          'SESSION_CLOSED'
        );
      }

      return reply.send({
        order: sanitizeCustomerOrder(
          order,
          order.table?.tableNumber ?? table.tableNumber
        ),
      });
    }
  );
}
