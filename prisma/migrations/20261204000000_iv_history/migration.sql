-- Daily implied volatility per symbol (at-the-money IV of the nearest expiry for indices and the most traded F&O stocks; India VIX close), to work out IV rank and
-- IV percentile once there is history. Additive: a new table only; no existing table or column is touched.

-- CreateTable
CREATE TABLE "IvDay" (
    "symbol" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "iv" DOUBLE PRECISION NOT NULL,
    "expiry" TEXT,
    "atmStrike" DOUBLE PRECISION,
    "spot" DOUBLE PRECISION,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IvDay_pkey" PRIMARY KEY ("symbol","date")
);

-- CreateIndex
CREATE INDEX "IvDay_date_idx" ON "IvDay"("date");

