import pino, { type Logger } from 'pino';
import type { Config } from './config/env';

export type { Logger };

export function createLogger(config: Pick<Config, 'NODE_ENV' | 'LOG_LEVEL'>, name = 'app'): Logger {
  return pino({
    name,
    level: config.LOG_LEVEL,
    ...(config.NODE_ENV === 'development'
      ? {
          transport: {
            target: 'pino-pretty',
            options: { colorize: true, translateTime: 'HH:MM:ss' },
          },
        }
      : {}),
  });
}
