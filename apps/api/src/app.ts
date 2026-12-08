import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import helmet from '@fastify/helmet';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import type { Clock, Config, Database, Logger } from '@fena/core';
import { registerErrorHandling } from './common/errors';
import { healthRoutes } from './common/health.routes';
import { customersRoutes } from './modules/customers/customers.routes';
import { ordersRoutes } from './modules/orders/orders.routes';
import { productsRoutes } from './modules/products/products.routes';

export interface AppDeps {
  config: Config;
  database: Database;
  clock: Clock;
  logger: Logger;
}

declare module 'fastify' {
  interface FastifyInstance {
    deps: AppDeps;
  }
}

/**
 * Builds the Fastify app without opening a port, so tests can use `app.inject()`.
 * All dependencies are injected (config, database, clock): no globals.
 */
export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const { config, logger } = deps;

  const app = Fastify({
    loggerInstance: logger as FastifyBaseLogger,
    genReqId: () => randomUUID(),
    requestIdHeader: 'x-request-id',
    bodyLimit: 100 * 1024,
  });

  app.decorate('deps', deps);
  app.addHook('onSend', async (req, reply) => {
    reply.header('x-request-id', req.id);
  });

  await app.register(helmet);
  await app.register(cors, { origin: config.CORS_ORIGIN.split(',') });
  if (config.NODE_ENV !== 'test') {
    await app.register(rateLimit, { max: 300, timeWindow: '1 minute' });
  }

  registerErrorHandling(app);
  await app.register(healthRoutes);
  await app.register(productsRoutes, { prefix: '/products' });
  await app.register(customersRoutes, { prefix: '/customers' });
  await app.register(ordersRoutes, { prefix: '/orders' });

  return app;
}
