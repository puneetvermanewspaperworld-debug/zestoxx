# Trailing stop: the database change (for you to run; nothing was applied anywhere)

## Preview database only (zestoxx-preview, fingerprints 6fcee5bc38 / 3c6d5457cc): the three statements

Run these in order, on zestoxx-preview only. Preview builds skip `prisma migrate`, so the preview needs this by hand.

1. Check first (read-only). Expect no rows:

```sql
SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name = 'Order' AND column_name = 'trail';
```

2. Add the column (empty, nullable, safe to run twice):

```sql
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "trail" TEXT;
```

3. Check again (read-only). Expect one row: `trail`, `text`, `YES`:

```sql
SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name = 'Order' AND column_name = 'trail';
```

## Production

The production build (`VERCEL_ENV=production`) runs `prisma migrate deploy`, so merging this branch applies the same statement automatically at build time unless you run it by hand first. Because of `IF NOT EXISTS`, the build's run is then a no-op. To keep control, run the statement by hand before merging.

One new, empty, nullable column. No existing row is touched. Run it **before** the branch is deployed, because the code reads the column.
```sql
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "trail" TEXT;
```

The same statement is in `prisma/migrations/20261228000000_trailing_stop/migration.sql` (safe to run twice, so running it by hand and `prisma migrate deploy` later do not conflict).

## Read-only check (changes nothing)

Before: should return no rows.
After: should return one row (`trail`, `text`, `YES`).

```sql
SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_name = 'Order' AND column_name = 'trail';
```

After it has run, this should be 0 until someone places a trailing stop:

```sql
SELECT count(*) FROM "Order" WHERE "trail" IS NOT NULL;
```

Rolling back (only if you ever want to): `ALTER TABLE "Order" DROP COLUMN "trail";` (it only holds trailing-stop state).
