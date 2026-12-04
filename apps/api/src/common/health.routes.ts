import type { FastifyInstance } from 'fastify';

export async function healthRoutes(app: FastifyInstance): Promise<void> {
  /** Liveness: the process is up. No dependencies checked. */
  app.get('/health', async () => ({ status: 'ok' }));

  /** Readiness: the instance can serve traffic (database reachable). */
  app.get('/ready', async (_req, reply) => {
    try {
      await app.deps.database.db.command({ ping: 1 });
      return { status: 'ready' };
    } catch (err) {
      app.log.error({ err }, 'Readiness check failed');
      return reply.status(503).send({ status: 'unavailable' });
    }
  });
}
