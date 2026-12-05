-- Stop-loss orders with a limit, stop-loss + target pairs, and the reason an order was cancelled: additive only (new nullable columns).
-- Nothing is dropped, renamed or rewritten, and the code before this change ignores the new columns, so this can be run before or after deploying.
-- Safe to run twice (IF NOT EXISTS on each column): by hand first and `prisma migrate deploy` later do not conflict.
-- AlterTable
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "stopLimit" DOUBLE PRECISION,
ADD COLUMN IF NOT EXISTS "pairId" TEXT,
ADD COLUMN IF NOT EXISTS "workingSince" DOUBLE PRECISION,
ADD COLUMN IF NOT EXISTS "reason" TEXT;
