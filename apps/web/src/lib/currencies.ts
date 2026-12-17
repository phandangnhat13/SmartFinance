/**
 * ISO 4217 codes offered in currency pickers.
 *
 * This is a convenience list, not a validation rule: the API and the forms
 * accept any three uppercase letters, because a user may hold an account in a
 * currency that is not listed here. Pickers derive their options from this
 * list plus whatever the current data already uses.
 */
export const COMMON_CURRENCIES = ['VND', 'USD', 'EUR', 'JPY', 'GBP', 'SGD'] as const;
