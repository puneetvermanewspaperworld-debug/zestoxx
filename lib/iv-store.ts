import { prisma } from "./db";
import type { IvHistoryReader, IvPoint } from "./iv-rank";
import type { IvRow, IvStore } from "./iv-history";

/** the part of the Prisma client the store uses, so a test can hand it an in-memory stand-in */
export interface IvDb {
  ivDay: {
    findMany(args: { where: Record<string, unknown>; select?: Record<string, boolean>; orderBy?: Record<string, "asc" | "desc">; take?: number }): Promise<Record<string, unknown>[]>;
    upsert(args: { where: { symbol_date: { symbol: string; date: string } }; create: Record<string, unknown>; update: Record<string, unknown> }): Promise<unknown>;
  };
  $transaction(ops: Promise<unknown>[]): Promise<unknown>;
}

/** The Postgres-backed store (table IvDay). */
export function makeIvStore(db: IvDb): IvStore & IvHistoryReader {
  return {
    async storedSymbols(date) {
      const rows = await db.ivDay.findMany({ where: { date }, select: { symbol: true } });
      return new Set(rows.map((r) => r.symbol as string));
    },

    // upsert by (symbol, date): a day stored again replaces its row (never a second one), all in one transaction
    async save(rows: IvRow[], fetchedAt: Date) {
      await db.$transaction(
        rows.map((r) =>
          db.ivDay.upsert({
            where: { symbol_date: { symbol: r.symbol, date: r.date } },
            create: { symbol: r.symbol, date: r.date, kind: r.kind, iv: r.iv, expiry: r.expiry, atmStrike: r.atmStrike, spot: r.spot, fetchedAt },
            update: { kind: r.kind, iv: r.iv, expiry: r.expiry, atmStrike: r.atmStrike, spot: r.spot, fetchedAt },
          })
        )
      );
    },

    async history(symbol, limit): Promise<IvPoint[]> {
      const rows = await db.ivDay.findMany({ where: { symbol }, select: { date: true, iv: true, expiry: true }, orderBy: { date: "desc" }, take: limit });
      return rows.map((r) => ({ date: r.date as string, iv: r.iv as number, expiry: (r.expiry as string | null) ?? null }));
    },
  };
}

export const prismaIvStore = makeIvStore(prisma as unknown as IvDb);
