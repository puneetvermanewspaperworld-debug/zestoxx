-- Read-only checks for the guest-account privacy question. Nothing here writes: every statement is a SELECT, and the whole file runs
-- inside a READ ONLY transaction, so the database itself refuses a write. Run it yourself, against the database you want to look at.
-- It prints no e-mail address, no token and no token hash.
BEGIN READ ONLY;

-- 1. How many accounts there are, by kind, and when the first and the last were made.
SELECT kind, count(*) AS accounts, min("createdAt") AS first_made, max("createdAt") AS last_made FROM "User" GROUP BY kind ORDER BY kind;

-- 2. The shared demo user (served to nobody since guest accounts): it should be marked claimed and hold no rows of its own,
--    and its cash back at the standard 1,000,000 once it was claimed.
SELECT u.id, u.cash, u."claimedAt",
       (SELECT count(*) FROM "Watchlist" w WHERE w."userId" = u.id) AS watchlists,
       (SELECT count(*) FROM "Holding" h WHERE h."userId" = u.id) AS holdings,
       (SELECT count(*) FROM "Order" o WHERE o."userId" = u.id) AS orders,
       (SELECT count(*) FROM "Alert" a WHERE a."userId" = u.id) AS alerts,
       (SELECT count(*) FROM "Sip" s WHERE s."userId" = u.id) AS sips
FROM "User" u WHERE u.email = 'demo@zestoxx.local';

-- 3. Rows that belong to no account (should be 0 in each line; the foreign keys delete a user's rows with the user).
SELECT 'Watchlist' AS tbl, count(*) AS orphans FROM "Watchlist" t LEFT JOIN "User" u ON u.id = t."userId" WHERE u.id IS NULL
UNION ALL SELECT 'Holding', count(*) FROM "Holding" t LEFT JOIN "User" u ON u.id = t."userId" WHERE u.id IS NULL
UNION ALL SELECT 'Order', count(*) FROM "Order" t LEFT JOIN "User" u ON u.id = t."userId" WHERE u.id IS NULL
UNION ALL SELECT 'Alert', count(*) FROM "Alert" t LEFT JOIN "User" u ON u.id = t."userId" WHERE u.id IS NULL
UNION ALL SELECT 'Sip', count(*) FROM "Sip" t LEFT JOIN "User" u ON u.id = t."userId" WHERE u.id IS NULL;

-- 4. Two accounts must never share a login token: this returns no row (tokenHash is also a unique column).
SELECT "tokenHash" IS NOT NULL AS has_token, count(*) AS accounts, count(DISTINCT "tokenHash") AS distinct_tokens
FROM "User" WHERE kind = 'guest' GROUP BY 1 HAVING count(*) <> count(DISTINCT "tokenHash") AND "tokenHash" IS NOT NULL;

-- 5. The accounts that have any activity, newest first, with how much each holds (no e-mail, no token). Your own account is the one
--    whose cash is near the figure you see in the app and that has the one position you hold.
SELECT left(u.id, 8) AS account, u.kind, u.cash, u."createdAt", u."lastSeenAt",
       (SELECT count(*) FROM "Holding" h WHERE h."userId" = u.id) AS holdings,
       (SELECT count(*) FROM "Order" o WHERE o."userId" = u.id) AS orders,
       (SELECT count(*) FROM "Watchlist" w WHERE w."userId" = u.id) AS watchlist_rows
FROM "User" u
WHERE EXISTS (SELECT 1 FROM "Holding" h WHERE h."userId" = u.id) OR EXISTS (SELECT 1 FROM "Order" o WHERE o."userId" = u.id) OR u.cash <> 1000000
ORDER BY u."lastSeenAt" DESC LIMIT 50;

-- 6. Guest accounts made per day for the last 14 days (a sudden jump from one address would be the creation limit working or a bot).
SELECT date_trunc('day', "createdAt") AS day, count(*) AS guests FROM "User" WHERE kind = 'guest' AND "createdAt" > now() - interval '14 days' GROUP BY 1 ORDER BY 1 DESC;

ROLLBACK;
