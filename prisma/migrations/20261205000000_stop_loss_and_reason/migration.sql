-- Stop-loss orders with a limit, stop-loss + target pairs, and the reason an order was cancelled: additive only (new nullable columns).
-- Nothing is dropped, renamed or rewritten, and the code before this change ignores the new columns, so this can be run before or after deploying.
-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "stopLimit" DOUBLE PRECISION,
ADD COLUMN     "pairId" TEXT,
ADD COLUMN     "workingSince" DOUBLE PRECISION,
ADD COLUMN     "reason" TEXT;
