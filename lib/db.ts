import { PrismaClient } from "@prisma/client";
import { assertDatabaseAllowed } from "./db-guard";

/**
 * Prisma client singleton. Next.js dev hot-reloads modules on every edit, which would
 * otherwise spawn a new PrismaClient (and a new connection pool) each time — so we
 * stash it on `globalThis` outside production.
 *
 * The connection URL comes from `DATABASE_URL` (see .env / .env.example).
 *
 * Before the client is made, `assertDatabaseAllowed` refuses a preview that is pointed at the production database (and production pointed at the
 * preview database): see lib/db-guard.ts. With PRODUCTION_DB_HOST and PREVIEW_DB_HOST unset it does nothing.
 */
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

assertDatabaseAllowed();

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;
