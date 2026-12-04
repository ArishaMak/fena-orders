import type { FastifyInstance } from 'fastify';

export const post = (app: FastifyInstance, body: unknown, headers: Record<string, string> = {}) =>
  app.inject({ method: 'POST', url: '/orders', payload: body as object, headers });

export const get = (app: FastifyInstance, url: string) => app.inject({ method: 'GET', url });

export const order = (email: string, items: [string, number][], couponCode?: string) => ({
  email,
  items: items.map(([productId, quantity]) => ({ productId, quantity })),
  ...(couponCode && { couponCode }),
});
