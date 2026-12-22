import { AI_TAXONOMY } from '@smart-finance/shared-types';
import {
  buildSpendingProfile,
  recurringKey,
  SPENDING_CLASS_BY_SLUG,
  type ProfileTransaction,
  type SpendingProfile,
} from './spending-profile';

const TZ = 'Asia/Ho_Chi_Minh';
const MONTHS = ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'];

const FOOD = { name: 'Ăn uống', slug: 'food' };
const HOUSING = { name: 'Nhà ở/Hóa đơn', slug: 'housing' };

/** An expense at local noon of the given calendar date. */
function spend(
  date: string,
  amount: number | string,
  description = 'Chi tiêu',
  category: { name: string; slug: string | null } | null = FOOD,
): ProfileTransaction {
  return {
    type: 'EXPENSE',
    amount: String(amount),
    description,
    occurredAt: new Date(`${date}T12:00:00+07:00`),
    categoryId: category === null ? null : `id-${category.slug ?? category.name}`,
    category,
  };
}

function salary(month: string): ProfileTransaction {
  return { ...spend(`${month}-01`, 20_000_000, 'Lương', null), type: 'INCOME' };
}

/** One expense per month, in the order of `MONTHS`; null leaves the month out. */
function monthlySpend(
  amounts: Array<number | null>,
  description = 'Chi tiêu',
  category: { name: string; slug: string | null } | null = FOOD,
  day = '10',
): ProfileTransaction[] {
  return amounts.flatMap((amount, index) =>
    amount === null ? [] : [spend(`${MONTHS[index]}-${day}`, amount, description, category)],
  );
}

function profile(transactions: ProfileTransaction[], months = MONTHS): SpendingProfile {
  return buildSpendingProfile(transactions, { months, timezone: TZ });
}

function onlyCategory(result: SpendingProfile) {
  expect(result.categories).toHaveLength(1);
  return result.categories[0];
}

describe('buildSpendingProfile: typical spend', () => {
  it('matches a fixture calculated by hand over six months', () => {
    const result = profile(
      monthlySpend([3_000_000, 3_400_000, 2_600_000, 3_800_000, 4_000_000, 3_600_000]),
    );

    expect(result.status).toBe('available');
    expect(result.reason).toBeNull();
    expect(result.analyzedMonths).toEqual(MONTHS);
    // Sorted: 2.6, 3.0, 3.4, 3.6, 3.8, 4.0 → median 3.5, second smallest 3.0.
    expect(onlyCategory(result)).toMatchObject({
      categoryId: 'id-food',
      categoryName: 'Ăn uống',
      spendingClass: 'mixed',
      typicalMonthly: '3500000.00',
      lowerQuartileMonthly: '3000000.00',
      monthsWithSpending: 6,
      // Older half 2.6, 3.0, 3.4 → 3.0; recent half 3.6, 3.8, 4.0 → 3.8.
      trend: {
        previousMonthly: '3000000.00',
        recentMonthly: '3800000.00',
        changeAmount: '800000.00',
        changePercent: 26.67,
        direction: 'up',
      },
    });
  });

  it('adds up several expenses of one month exactly', () => {
    const result = profile([
      spend('2026-09-01', '0.10'),
      spend('2026-09-02', '0.20'),
      spend('2026-10-01', '0.30'),
      spend('2026-11-01', '0.30'),
    ]);

    expect(onlyCategory(result).monthlyTotals).toEqual([
      { month: '2026-09', amount: '0.30' },
      { month: '2026-10', amount: '0.30' },
      { month: '2026-11', amount: '0.30' },
    ]);
  });

  it('is not moved by one exceptional purchase', () => {
    const result = profile(
      monthlySpend([500_000, 500_000, 500_000, 9_000_000, 500_000, 500_000], 'Mua đồ'),
    );

    expect(onlyCategory(result).typicalMonthly).toBe('500000.00');
  });

  it('counts a month with other activity as a measured zero for the category', () => {
    const result = profile([
      ...MONTHS.map(salary),
      ...monthlySpend([null, 300_000, null, 100_000, 200_000, null]),
    ]);
    const food = onlyCategory(result);

    // Sorted: 0, 0, 0, 100, 200, 300 → median 50, second smallest 0.
    expect(food.typicalMonthly).toBe('50000.00');
    expect(food.lowerQuartileMonthly).toBe('0.00');
    expect(food.monthsWithSpending).toBe(3);
    expect(food.monthlyTotals[0]).toEqual({ month: '2026-06', amount: '0.00' });
  });

  it('leaves out months without any transaction instead of reading them as zero', () => {
    const result = profile(monthlySpend([null, 2_000_000, null, 2_200_000, 2_400_000, 2_600_000]));

    expect(result.analyzedMonths).toEqual(['2026-07', '2026-09', '2026-10', '2026-11']);
    // 2.0, 2.2, 2.4, 2.6 → median 2.3, smallest 2.0.
    expect(onlyCategory(result)).toMatchObject({
      typicalMonthly: '2300000.00',
      lowerQuartileMonthly: '2000000.00',
      trend: null,
    });
  });

  it('assigns transactions to months in the user timezone', () => {
    const at = (iso: string, amount: number): ProfileTransaction => ({
      ...spend('2026-09-01', amount),
      occurredAt: new Date(iso),
    });
    const result = profile([
      // 2026-09-30 23:59:59 and 2026-10-01 00:00:00 local.
      at('2026-09-30T16:59:59.000Z', 1_000),
      at('2026-09-30T17:00:00.000Z', 2_000),
      spend('2026-11-05', 3_000),
    ]);

    expect(onlyCategory(result).monthlyTotals).toEqual([
      { month: '2026-09', amount: '1000.00' },
      { month: '2026-10', amount: '2000.00' },
      { month: '2026-11', amount: '3000.00' },
    ]);
  });

  it('ignores transactions outside the window', () => {
    const base = monthlySpend([1_000, 1_000, 1_000, 1_000, 1_000, 1_000]);
    const result = profile([
      ...base,
      spend('2026-05-31', 9_999_999),
      spend('2026-12-01', 9_999_999),
    ]);

    expect(result.categories).toEqual(profile(base).categories);
  });
});

describe('buildSpendingProfile: insufficient data', () => {
  it('reports an empty history', () => {
    expect(profile([])).toEqual({
      status: 'insufficient_data',
      reason: 'no_complete_months',
      windowMonths: MONTHS,
      analyzedMonths: [],
      categories: [],
    });
  });

  it('withholds every figure below three months with data', () => {
    const result = profile(monthlySpend([null, null, null, null, 1_000_000, 1_000_000]));

    expect(result).toMatchObject({
      status: 'insufficient_data',
      reason: 'too_few_months',
      analyzedMonths: ['2026-10', '2026-11'],
      categories: [],
    });
  });

  it('is available from exactly three months', () => {
    const result = profile(monthlySpend([null, null, null, 1_000_000, 1_000_000, 1_000_000]));

    expect(result.status).toBe('available');
    expect(result.categories).toHaveLength(1);
  });

  it('is available without categories when only income was recorded', () => {
    expect(profile(MONTHS.map(salary))).toMatchObject({ status: 'available', categories: [] });
  });
});

describe('buildSpendingProfile: trend', () => {
  const trendOf = (amounts: Array<number | null>) =>
    onlyCategory(profile([...MONTHS.map(salary), ...monthlySpend(amounts)])).trend;

  it.each([
    ['up from exactly 10%', [100, 100, 100, 110, 110, 110], 10, 'up'],
    ['stable just below 10%', [1000, 1000, 1000, 1099, 1099, 1099], 9.9, 'stable'],
    ['down from exactly -10%', [100, 100, 100, 90, 90, 90], -10, 'down'],
  ])('is %s', (_name, amounts, changePercent, direction) => {
    expect(trendOf(amounts)).toMatchObject({ changePercent, direction });
  });

  it('has no percentage when the older months had no typical spending', () => {
    expect(trendOf([null, null, null, 200, 300, 400])).toEqual({
      previousMonthly: '0.00',
      recentMonthly: '300.00',
      changeAmount: '300.00',
      changePercent: null,
      direction: 'up',
    });
  });

  it('calls a single purchase stable, not a trend', () => {
    expect(trendOf([null, null, null, null, 5_000, null])).toMatchObject({
      changePercent: null,
      direction: 'stable',
    });
  });
});

describe('buildSpendingProfile: recurring payments', () => {
  const recurringOf = (transactions: ProfileTransaction[], months = MONTHS) =>
    profile([...months.map(salary), ...transactions], months).categories.flatMap(
      (category) => category.recurringPayments,
    );

  it('finds a fixed monthly payment', () => {
    const result = profile(monthlySpend(Array(6).fill(6_000_000), 'Tiền thuê nhà', HOUSING, '02'));

    expect(onlyCategory(result)).toMatchObject({
      spendingClass: 'essential',
      recurringMonthly: '6000000.00',
      recurringPayments: [
        {
          description: 'Tiền thuê nhà',
          amount: '6000000.00',
          previousAmount: null,
          occurrences: 6,
          firstPaidOn: '2026-06-02',
          lastPaidOn: '2026-11-02',
        },
      ],
    });
  });

  it('needs three payments', () => {
    expect(recurringOf(monthlySpend([null, null, null, null, 99_000, 99_000]))).toEqual([]);
    expect(recurringOf(monthlySpend([null, null, null, 99_000, 99_000, 99_000]))).toHaveLength(1);
  });

  it('recognises one payee written in different ways', () => {
    const payments = recurringOf([
      spend('2026-08-05', 250_000, 'Cước internet 08/2026', HOUSING),
      spend('2026-09-05', 250_000, 'cước  Internet tháng 9', HOUSING),
      spend('2026-10-05', 250_000, 'CUOC INTERNET - T10', HOUSING),
      spend('2026-11-05', 250_000, 'Cước Internet', HOUSING),
    ]);

    expect(payments).toHaveLength(1);
    expect(payments[0]).toMatchObject({ description: 'Cước Internet', occurrences: 4 });
  });

  it('does not join different payees with the same amount', () => {
    expect(
      recurringOf([
        spend('2026-09-05', 100_000, 'Điện thoại'),
        spend('2026-10-05', 100_000, 'Cắt tóc'),
        spend('2026-11-05', 100_000, 'Gửi xe'),
      ]),
    ).toEqual([]);
  });

  it('ignores descriptions that hold no words', () => {
    expect(recurringOf(monthlySpend(Array(6).fill(100_000), '0123456789'))).toEqual([]);
  });

  it('follows one price change and reports the current amount', () => {
    const payments = recurringOf(
      monthlySpend([6_000_000, 6_000_000, 6_000_000, 6_000_000, 6_500_000, 6_500_000], 'Tiền nhà'),
    );

    expect(payments).toHaveLength(1);
    expect(payments[0]).toMatchObject({
      amount: '6500000.00',
      previousAmount: '6000000.00',
      occurrences: 6,
    });
  });

  it('accepts small differences around one price', () => {
    // A subscription charged in a foreign currency: within 5% of the first.
    const payments = recurringOf(monthlySpend([null, null, 260_000, 268_000, 255_000, 273_000]));

    expect(payments).toHaveLength(1);
    expect(payments[0]).toMatchObject({ amount: '273000.00', previousAmount: null });
  });

  it('rejects amounts that keep changing', () => {
    // Each step is below 10%, but there is no price to speak of.
    expect(
      recurringOf(monthlySpend([400_000, 430_000, 465_000, 500_000, 540_000, 580_000], 'Đi chợ')),
    ).toEqual([]);
  });

  it('rejects a second price change even after three equal payments', () => {
    expect(
      recurringOf(monthlySpend([100_000, 100_000, 100_000, 150_000, 150_000, 200_000])),
    ).toEqual([]);
  });

  it('rejects two prices without three payments at either', () => {
    expect(recurringOf(monthlySpend([null, null, 100_000, 100_000, 150_000, 150_000]))).toEqual([]);
  });

  it('rejects payments that are not a month apart', () => {
    const biweekly = ['2026-09-04', '2026-09-19', '2026-10-04', '2026-10-19', '2026-11-04'];
    expect(recurringOf(biweekly.map((date) => spend(date, 120_000, 'Đổ xăng')))).toEqual([]);
  });

  it('accepts a payment day that crosses the end of the month', () => {
    // 31, 30 and 29 days apart; September holds no payment and October two.
    const payments = recurringOf([
      spend('2026-08-31', 300_000, 'Phòng gym'),
      spend('2026-10-01', 300_000, 'Phòng gym'),
      spend('2026-10-31', 300_000, 'Phòng gym'),
      spend('2026-11-29', 300_000, 'Phòng gym'),
    ]);

    expect(payments).toHaveLength(1);
    expect(payments[0].occurrences).toBe(4);
  });

  it('drops a payment that has stopped', () => {
    expect(recurringOf(monthlySpend([300_000, 300_000, 300_000, null, null, null], 'Gym'))).toEqual(
      [],
    );
  });

  it('restarts counting after a missed month', () => {
    expect(
      recurringOf(monthlySpend([300_000, 300_000, 300_000, null, 300_000, 300_000], 'Gym')),
    ).toEqual([]);
  });

  it('does not treat a month without any data as a missed payment', () => {
    // No salary in these fixtures, so August is a month without data.
    const result = profile(
      monthlySpend([300_000, 300_000, null, 300_000, 300_000, 300_000], 'Gym'),
    );

    expect(onlyCategory(result).recurringPayments).toMatchObject([{ occurrences: 5 }]);
  });

  it('keeps a payment running when the last month has no data', () => {
    const result = profile(monthlySpend([null, 300_000, 300_000, 300_000, 300_000, null], 'Gym'));

    expect(onlyCategory(result).recurringPayments).toMatchObject([
      { occurrences: 4, lastPaidOn: '2026-10-10' },
    ]);
  });

  it('adds up several payments of one category, largest first', () => {
    const result = profile([
      ...monthlySpend(Array(6).fill(250_000), 'Internet', HOUSING, '05'),
      ...monthlySpend(Array(6).fill(6_000_000), 'Tiền nhà', HOUSING, '02'),
    ]);
    const housing = onlyCategory(result);

    expect(housing.recurringMonthly).toBe('6250000.00');
    expect(housing.recurringPayments.map((item) => item.description)).toEqual([
      'Tiền nhà',
      'Internet',
    ]);
  });
});

describe('buildSpendingProfile: categories', () => {
  it('orders by typical spending and does not depend on input order', () => {
    const transactions = [
      ...monthlySpend(Array(6).fill(1_000), 'a', FOOD),
      ...monthlySpend(Array(6).fill(3_000), 'b', HOUSING),
      ...monthlySpend(Array(6).fill(2_000), 'c', { name: 'Thú cưng', slug: null }),
      ...monthlySpend(Array(6).fill(500), 'd', null),
    ];
    const result = profile(transactions);

    expect(result.categories.map((item) => [item.categoryName, item.spendingClass])).toEqual([
      ['Nhà ở/Hóa đơn', 'essential'],
      ['Thú cưng', 'unclassified'],
      ['Ăn uống', 'mixed'],
      ['Chưa phân loại', 'unclassified'],
    ]);
    expect(result.categories[3].categoryId).toBeNull();
    expect(profile([...transactions].reverse())).toEqual(result);
  });

  it('classifies every expense category of the taxonomy', () => {
    const slugs = AI_TAXONOMY.filter((item) => item.type === 'EXPENSE').map((item) => item.slug);
    expect(Object.keys(SPENDING_CLASS_BY_SLUG).sort()).toEqual([...slugs].sort());
  });
});

describe('recurringKey', () => {
  it.each([
    ['Tiền nhà tháng 8', 'tien nha'],
    ['Tiền nhà - T9/2026', 'tien nha'],
    ['FT26123456 THANH TOAN EVN', 'thanh toan evn'],
    ['Gói "Đọc báo"', 'goi doc bao'],
    ['12/2026', ''],
  ])('reduces %s to its words', (input, expected) => {
    expect(recurringKey(input)).toBe(expected);
  });
});
