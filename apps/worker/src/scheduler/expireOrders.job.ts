import {
  expireDueOrders,
  type Clock,
  type Config,
  type Database,
  type ExpireStats,
  type Logger,
} from '@fena/core';

/** Scheduler tick for 7.2: expire unpaid orders. Independent of any API request or browser. */
export function createExpireOrdersJob(deps: {
  database: Database;
  clock: Clock;
  config: Config;
  logger: Logger;
}) {
  const { database, clock, config, logger } = deps;
  return async function runOnce(): Promise<ExpireStats> {
    const stats = await expireDueOrders(database, {
      now: clock.now(),
      batchSize: config.EXPIRY_BATCH_SIZE,
      onError: (orderId, err) =>
        logger.error({ err, orderId: orderId.toHexString() }, 'failed to expire order'),
    });
    if (stats.scanned > 0) logger.info(stats, 'expiry run finished');
    return stats;
  };
}
