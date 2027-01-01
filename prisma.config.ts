// Prisma 7 configuration. DATABASE_URL comes from the environment (DDEV injects it);
// outside DDEV it is read from .env.
import { existsSync } from 'node:fs';
import { defineConfig, env } from 'prisma/config';

if (!process.env.DATABASE_URL && existsSync('.env')) process.loadEnvFile('.env');

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: env('DATABASE_URL') },
});
