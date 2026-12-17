/**
 * Upper bound for `page` on every list endpoint. It is not enough to rely on
 * JavaScript's safe-integer range: `skip = (page - 1) * limit` is sent to
 * PostgreSQL as OFFSET, which must fit the column type Prisma uses, and Prisma
 * rejects anything larger with a validation error (HTTP 500). At 100 000 pages
 * × the maximum 100 rows this still covers 10 million rows per user, while
 * `skip` stays around 10^7.
 */
export const MAX_LIST_PAGE = 100_000;
