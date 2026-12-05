import { z } from 'zod';
import { percentToBps, type Country } from '@fena/shared';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  MONGO_URI: z.string().min(1).default('mongodb://localhost:27017/fena_orders?replicaSet=rs0'),

  // Business settings
  ORDER_EXPIRY_MINUTES: z.coerce.number().positive().default(10),
  EXPIRY_SCAN_INTERVAL_SECONDS: z.coerce.number().positive().default(30),
  EXPIRY_BATCH_SIZE: z.coerce.number().int().positive().default(100),
  VAT_GB_PERCENT: z.coerce.number().min(0).max(100).default(20),
  VAT_IE_PERCENT: z.coerce.number().min(0).max(100).default(23),

  // Worker / outbox
  OUTBOX_POLL_INTERVAL_MS: z.coerce.number().int().positive().default(1000),
  OUTBOX_LEASE_SECONDS: z.coerce.number().positive().default(60),
  OUTBOX_MAX_ATTEMPTS: z.coerce.number().int().positive().default(8),
  /** First retry delay; grows x4 per attempt up to the maximum (equal jitter is applied). */
  OUTBOX_BACKOFF_BASE_SECONDS: z.coerce.number().positive().default(30),
  OUTBOX_BACKOFF_MAX_SECONDS: z.coerce.number().positive().default(3600),
  OUTBOX_BATCH_SIZE: z.coerce.number().int().positive().default(50),
  EMAIL_FAILURE_RATE: z.coerce.number().min(0).max(1).default(0),
});

export type Config = z.infer<typeof schema> & {
  /** VAT rate per delivery country in basis points (23 % = 2300). */
  vatBps: Record<Country, number>;
};

/** Validates environment variables once at startup. Fails fast with a readable message. */
export function loadConfig(source: Record<string, string | undefined> = process.env): Config {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid environment configuration:\n${lines.join('\n')}`);
  }
  const env = parsed.data;
  return {
    ...env,
    vatBps: { GB: percentToBps(env.VAT_GB_PERCENT), IE: percentToBps(env.VAT_IE_PERCENT) },
  };
}
