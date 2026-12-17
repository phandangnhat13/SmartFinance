-- The alert list is ordered by status priority, then severity, then recency.
-- Without this composite index PostgreSQL has to sort every matching row before
-- applying LIMIT/OFFSET.
CREATE INDEX "spending_alerts_userId_status_severity_createdAt_idx"
ON "spending_alerts" ("userId", "status", "severity", "createdAt" DESC);
