import './config'; // make sure DATABASE_URL is loaded first
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client';

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set');

/** Shared Prisma client (Prisma 7, node-postgres driver adapter). */
export const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
  log: ['warn', 'error'],
});
