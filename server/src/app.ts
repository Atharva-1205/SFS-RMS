import Fastify from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import websocket from '@fastify/websocket';
import { env } from './config/env.js';
import { AppError } from './utils/AppError.js';
import { registerWsRoutes } from './realtime/wsHub.js';
import { authRoutes } from './modules/auth/auth.routes.js';
import { employeesRoutes } from './modules/employees/employees.routes.js';
import { settingsRoutes } from './modules/settings/settings.routes.js';
import { auditRoutes } from './modules/audit/audit.routes.js';
import { backupRoutes } from './modules/backup/backup.routes.js';
import { operationsRoutes } from './modules/operations/operations.routes.js';
import { menuRoutes } from './modules/menu/menu.routes.js';
import { tablesRoutes } from './modules/tables/tables.routes.js';
import { ordersRoutes } from './modules/orders/orders.routes.js';
import { kitchenRoutes } from './modules/kitchen/kitchen.routes.js';
import { billingRoutes } from './modules/billing/billing.routes.js';
import { qrRoutes } from './modules/qr/qr.routes.js';
import { registerDesktopStaticRoutes } from './modules/static/desktopStatic.routes.js';

export async function buildApp() {
  const app = Fastify({
    logger:
      env.NODE_ENV === 'test'
        ? false
        : {
            level: env.NODE_ENV === 'development' ? 'info' : 'warn',
          },
  });

  await app.register(helmet, {
    contentSecurityPolicy: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  });

  const configuredOrigins = env.CORS_ORIGINS.split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  await app.register(cors, {
    origin: (origin, cb) => {
      // Allow Electron local file/app schemes, localhost dev, and private LAN origins
      if (!origin || origin === 'null' || /^(file|app):\/\//i.test(origin) || configuredOrigins.includes(origin)) {
        return cb(null, true);
      }
      if (/^http:\/\/(127\.0\.0\.1|localhost|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?$/.test(origin)) {
        return cb(null, true);
      }
      return cb(new Error('Origin not allowed by RMS CORS policy'), false);
    },
    credentials: true,
  });

  await app.register(rateLimit, {
    max: 300,
    timeWindow: '1 minute',
  });

  await app.register(websocket);

  app.setErrorHandler((err, _request, reply) => {
    if (err instanceof AppError) {
      return reply.status(err.statusCode).send({
        error: {
          code: err.code,
          message: err.message,
          details: err.details,
        },
      });
    }

    app.log.error(err);
    const statusCode =
      typeof err === 'object' && err !== null && 'statusCode' in err && typeof err.statusCode === 'number'
        ? err.statusCode
        : 500;
    const errMsg = err instanceof Error ? err.message : 'Unexpected server error';
    return reply.status(statusCode).send({
      error: {
        code: 'INTERNAL_ERROR',
        message: env.NODE_ENV === 'production' ? 'Unexpected server error' : errMsg,
      },
    });
  });

  await registerWsRoutes(app);
  await app.register(authRoutes);
  await app.register(employeesRoutes);
  await app.register(settingsRoutes);
  await app.register(auditRoutes);
  await app.register(backupRoutes);
  await app.register(operationsRoutes);
  await app.register(menuRoutes);
  await app.register(tablesRoutes);
  await app.register(ordersRoutes);
  await app.register(kitchenRoutes);
  await app.register(billingRoutes);
  await app.register(qrRoutes);
  await registerDesktopStaticRoutes(app);

  return app;
}
