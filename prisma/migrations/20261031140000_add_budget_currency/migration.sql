-- Budgets now record the currency their limit is denominated in. Before this
-- column, the limit was implicitly read in the user's default currency while the
-- progress query summed every currency, so a VND limit could be "exceeded" by
-- USD spending.
ALTER TABLE "budgets" ADD COLUMN "currency" VARCHAR(3) NOT NULL DEFAULT 'VND';

-- Backfill from the owner's default currency: that is the currency the limit was
-- previously interpreted in.
UPDATE "budgets" AS b
SET "currency" = u."defaultCurrency"
FROM "users" AS u
WHERE b."userId" = u."id";

-- A user may now hold one budget per currency for the same scope and month.
-- The old uniqueness rule did not include the currency and would reject that.
DROP INDEX "budgets_userId_scopeKey_periodStart_key";
CREATE UNIQUE INDEX "budgets_userId_currency_scopeKey_periodStart_key"
ON "budgets" ("userId", "currency", "scopeKey", "periodStart");

-- The list endpoint filters by user, currency and month.
CREATE INDEX "budgets_userId_currency_periodStart_idx"
ON "budgets" ("userId", "currency", "periodStart");
