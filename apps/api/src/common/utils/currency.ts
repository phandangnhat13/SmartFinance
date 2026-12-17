/** ISO-4217 style code stored as three uppercase letters, e.g. VND. */
export const CURRENCY_REGEX = /^[A-Z]{3}$/;

/** Used when a row or user setting has no usable code. */
export const DEFAULT_CURRENCY = 'VND';

/** Normalizes a client-supplied code before validation (trim + uppercase). */
export const toCurrencyCode = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toUpperCase() : value;

/**
 * Reads a stored code defensively: a missing or malformed value falls back to
 * the project default instead of producing an unusable display currency.
 */
export function normalizeCurrency(value: string | null | undefined): string {
  const code = typeof value === 'string' ? value.trim().toUpperCase() : '';
  return CURRENCY_REGEX.test(code) ? code : DEFAULT_CURRENCY;
}
