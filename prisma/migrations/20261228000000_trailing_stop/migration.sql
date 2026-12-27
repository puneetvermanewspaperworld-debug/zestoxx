-- Trailing stop-losses: one new nullable column on "Order" holding the trail's state as JSON text, e.g. {"by":"rupees","amount":5,"tick":0.05,"high":300,"at":1766000000000}.
-- Additive only: nothing is dropped, renamed or rewritten, and no existing row changes (every existing order has no trail).
-- Run it BEFORE the code that reads it is deployed (the code selects the column), or at the same time as `prisma migrate deploy`.
-- Safe to run twice (IF NOT EXISTS): by hand first and `prisma migrate deploy` later do not conflict.
-- AlterTable
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "trail" TEXT;
