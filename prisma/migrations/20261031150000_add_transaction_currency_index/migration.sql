-- Analytics now always reads one currency over a date range. The previous
-- (userId, occurredAt) index still scanned transactions in other currencies;
-- this composite index bounds the scan to the currency being analysed.
CREATE INDEX "transactions_userId_currency_occurredAt_idx"
ON "transactions" ("userId", "currency", "occurredAt" DESC);
