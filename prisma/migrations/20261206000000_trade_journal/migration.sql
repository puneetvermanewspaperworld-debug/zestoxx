-- Trade journal: the notes and tags a guest writes on their trades, kept as one JSON column on the user ({ "<trade key>": { note, tags, at } }).
-- Additive only (one new nullable column): nothing is dropped, renamed or rewritten, and the code before this change ignores the column.
-- Safe to run twice (IF NOT EXISTS): by hand first and `prisma migrate deploy` later do not conflict.
-- AlterTable
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "journal" JSONB;
