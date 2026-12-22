import { AI_TAXONOMY } from '@smart-finance/shared-types';
import {
  bucketByMonth,
  forecastSeries,
  monthOf,
  monthsEndingBefore,
} from '../apps/api/src/modules/analytics-forecast/forecast-engine';
import { buildSpendingProfile } from '../apps/api/src/modules/insights/spending-profile';
import { buildDemoData, DEMO_CASH_OPENING } from './demo-data';

const TZ = 'Asia/Ho_Chi_Minh';

describe('buildDemoData', () => {
  // First instant of a local month, a year boundary, and a leap February.
  const DATES = [
    '2026-12-23T02:00:00.000Z',
    '2026-11-30T17:00:00.000Z',
    '2027-01-02T10:00:00.000Z',
    '2028-02-29T16:59:00.000Z',
  ];

  it.each(DATES)('covers at least six completed months at %s', (iso) => {
    const now = new Date(iso);
    const months = monthsEndingBefore(monthOf(now, TZ), 6);
    const buckets = bucketByMonth(buildDemoData(now).transactions, TZ, months);

    expect(buckets.every((month) => month.income > 0 && month.expense > 0)).toBe(true);
    expect(buckets.every((month) => month.income > month.expense)).toBe(true);
  });

  it.each(DATES)('records nothing after %s', (iso) => {
    const now = new Date(iso);
    const data = buildDemoData(now);

    expect(data.transactions.every((item) => item.occurredAt <= now)).toBe(true);
    expect(data.contributions.every((item) => item.contributedAt <= now)).toBe(true);
  });

  it('is deterministic', () => {
    const now = new Date(DATES[0]);
    expect(buildDemoData(now)).toEqual(buildDemoData(now));
  });

  it('gives the forecast enough history to compare its models', () => {
    const now = new Date(DATES[0]);
    const months = monthsEndingBefore(monthOf(now, TZ), 12);
    const buckets = bucketByMonth(buildDemoData(now).transactions, TZ, months);
    const forecast = forecastSeries(buckets, 'expense', ['2026-12']);

    expect(forecast.status).toBe('ok');
    expect(forecast.monthsWithData).toBe(7);
    expect(forecast.scores.every((score) => score.origins >= 2)).toBe(true);
  });

  it('contains a payment that recurs with the same amount every month', () => {
    const rent = buildDemoData(new Date(DATES[0])).transactions.filter(
      (item) => item.description === 'Tiền thuê nhà',
    );
    expect(rent).toHaveLength(8);
    expect(new Set(rent.map((item) => item.amount)).size).toBe(1);
  });

  it('never spends cash the demo user does not have', () => {
    let cash = DEMO_CASH_OPENING;
    buildDemoData(new Date(DATES[0])).transactions.forEach((item) => {
      if (item.account !== 'cash') return;
      cash += item.type === 'INCOME' ? item.amount : -item.amount;
      expect(cash).toBeGreaterThanOrEqual(0);
    });
  });

  it('only uses system categories of the matching type', () => {
    const types = new Map<string, string>(AI_TAXONOMY.map((item) => [item.slug, item.type]));
    buildDemoData(new Date(DATES[0])).transactions.forEach((item) => {
      expect(types.get(item.slug)).toBe(item.type);
    });
  });

  it.each(DATES.flatMap((iso) => [3, 6].map((count) => [iso, count] as const)))(
    'holds exactly four recurring payments at %s over %i months',
    (iso, count) => {
      const now = new Date(iso);
      const names = new Map(AI_TAXONOMY.map((item) => [item.slug, item.name]));
      const transactions = buildDemoData(now).transactions.map((item) => ({
        type: item.type,
        amount: String(item.amount),
        description: item.description,
        occurredAt: item.occurredAt,
        categoryId: item.slug,
        category: { name: names.get(item.slug) ?? '', slug: item.slug },
      }));
      const { categories } = buildSpendingProfile(transactions, {
        months: monthsEndingBefore(monthOf(now, TZ), count),
        timezone: TZ,
      });

      expect(
        categories
          .flatMap((category) => category.recurringPayments)
          .map((item) => [item.description, item.amount, item.occurrences])
          .sort(),
      ).toEqual([
        ['Cước internet', '250000.00', count],
        ['Gói nghe nhạc', '59000.00', count],
        ['Học phí tiếng Anh', '500000.00', count],
        ['Tiền thuê nhà', '6000000.00', count],
      ]);
    },
  );
});
