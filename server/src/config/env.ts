import dotenv from 'dotenv';
import path from 'node:path';
import { z } from 'zod';

if (process.env.SFS_ENV_PATH) {
  dotenv.config({ path: process.env.SFS_ENV_PATH });
}
dotenv.config();
dotenv.config({ path: path.resolve(process.cwd(), '../.env') });

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  SERVER_HOST: z.string().default('0.0.0.0'),
  SERVER_PORT: z.coerce.number().int().min(1024).max(65535).default(4000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  CORS_ORIGINS: z.string().default('http://localhost:5173,http://127.0.0.1:5173'),
  DEPLOYMENT_MODE: z.enum(['MODE_A', 'MODE_B']).default('MODE_A'),
  SESSION_TTL_HOURS: z.coerce.number().min(1).max(168).default(12),
  SESSION_PEPPER: z
    .string()
    .min(16, 'SESSION_PEPPER must be at least 16 characters')
    .default('sfs-rms-dev-session-pepper-change-in-production'),
  PG_BIN_DIR: z.string().default('C:\\Program Files\\PostgreSQL\\18\\bin'),
  BACKUP_DIR: z.string().default('./backups'),
});

export type AppEnv = z.infer<typeof EnvSchema>;

export function loadEnv(): AppEnv {
  const parsed = EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  return parsed.data;
}

export const env = loadEnv();

