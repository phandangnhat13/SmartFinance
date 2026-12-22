import type { SavingsPlanDto, SpendingProfileCategoryDto } from '@smart-finance/shared-types';
import {
  ADVISOR_RULES,
  buildSavingsPlan,
  type SavingsPlanInput,
  type SavingsPlanProfile,
} from './savings-advisor';

const TODAY = '2026-12-23';
const MONTHS = ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'];

function category(
  overrides: Partial<SpendingProfileCategoryDto> & { categoryName: string },
): SpendingProfileCategoryDto {
  const typical = overrides.typicalMonthly ?? '1000000.00';
  return {
    categoryId: `id-${overrides.categoryName}`,
    categorySlug: null,
    spendingClass: 'discretionary',
    typicalMonthly: typical,
    lowerQuartileMonthly: '0.00',
    monthsWithSpending: 6,
    monthlyTotals: MONTHS.map((month) => ({ month, amount: typical })),
    trend: null,
    recurringMonthly: '0.00',
    recurringPayments: [],
    ...overrides,
  };
}

function profileOf(
  categories: SpendingProfileCategoryDto[],
  overrides: Partial<SavingsPlanProfile> = {},
): SavingsPlanProfile {
  return {
    status: 'available',
    reason: null,
    analyzedMonths: MONTHS,
    categories,
    ...overrides,
  };
}

/** Food 600,000 (15% cap), shopping 500,000 (floor), entertainment 300,000 (30% cap). */
const REPORT_PROFILE = profileOf([
  category({
    categoryName: 'Ăn uống',
    spendingClass: 'mixed',
    typicalMonthly: '4000000.00',
    lowerQuartileMonthly: '3000000.00',
  }),
  category({
    categoryName: 'Mua sắm',
    typicalMonthly: '2000000.00',
    lowerQuartileMonthly: '1500000.00',
  }),
  category({ categoryName: 'Giải trí', typicalMonthly: '1000000.00' }),
  category({
    categoryName: 'Nhà ở/Hóa đơn',
    spendingClass: 'essential',
    typicalMonthly: '5000000.00',
  }),
]);

/** The worked example of the feasibility report: income 15.0m, spending 12.5m. */
function input(overrides: Partial<SavingsPlanInput> = {}): SavingsPlanInput {
  return {
    currency: 'VND',
    today: TODAY,
    request: { name: 'Mua laptop', targetAmount: '20000000', months: 6 },
    capacity: {
      status: 'available',
      reason: null,
      averageMonthlyExpense: '12500000.00',
      monthsAnalyzed: 6,
      confidence: 'high',
    },
    monthlyIncomes: Array(6).fill('15000000.00'),
    committedMonthly: '0.00',
    profile: REPORT_PROFILE,
    fixedCategoryIds: [],
    ...overrides,
  };
}

const optionOf = (plan: Pick<SavingsPlanDto, 'options'>, kind: string) =>
  plan.options.find((option) => option.kind === kind);

describe('buildSavingsPlan: worked example of the report', () => {
  const plan = buildSavingsPlan(input());

  it('measures what is free before and after the cuts', () => {
    // 15.0 − 12.5 = 2.5; 80% → 2.0. With 1.4 of cuts: 80% of 3.9 → 3.12.
    expect(plan.capacity).toMatchObject({
      incomeBasis: 'average',
      monthlyIncome: '15000000.00',
      netCashFlow: '2500000.00',
      availableMonthly: '2000000.00',
      availableAfterCutsMonthly: '3120000.00',
      safetyBufferPercent: 20,
    });
    expect(plan.totalCutMonthly).toBe('1400000.00');
  });

  it('calls six months tight and says how much of the buffer it takes', () => {
    // 20,000,000 / 6 rounded up; 3,333,334 − 3,120,000 = 213,334.
    expect(plan.options[0]).toEqual({
      kind: 'REQUESTED',
      targetAmount: '20000000.00',
      targetDate: '2027-06-23',
      months: 6,
      requiredMonthly: '3333334.00',
      result: 'TIGHT',
      cutNeededMonthly: '1400000.00',
      bufferUsedMonthly: '213334.00',
      shortfallMonthly: '0.00',
    });
  });

  it('offers seven months with cuts, ten without and a smaller target', () => {
    expect(optionOf(plan, 'LONGER_WITH_CUTS')).toMatchObject({
      months: 7,
      targetDate: '2027-07-23',
      requiredMonthly: '2857143.00',
      result: 'ACHIEVABLE_WITH_CUTS',
      // (2,857,143 / 0.8) − 2,500,000 = 1,071,428.75, rounded up.
      cutNeededMonthly: '1071429.00',
    });
    expect(optionOf(plan, 'LONGER_WITHOUT_CUTS')).toMatchObject({
      months: 10,
      requiredMonthly: '2000000.00',
      result: 'ACHIEVABLE',
      cutNeededMonthly: '0.00',
    });
    // 3,120,000 × 6.
    expect(optionOf(plan, 'SMALLER_TARGET')).toMatchObject({
      targetAmount: '18720000.00',
      targetDate: '2027-06-23',
      months: 6,
      requiredMonthly: '3120000.00',
      result: 'ACHIEVABLE_WITH_CUTS',
    });
    expect(plan.options).toHaveLength(4);
  });
});

describe('buildSavingsPlan: result', () => {
  const resultFor = (targetAmount: string, overrides: Partial<SavingsPlanInput> = {}) =>
    buildSavingsPlan(input({ request: { name: null, targetAmount, months: 1 }, ...overrides }))
      .options[0];

  // One month, so the target is the monthly requirement. Boundaries: free now
  // 2.0m, free after cuts 3.12m, everything after cuts 3.9m.
  it.each([
    ['2000000', 'ACHIEVABLE'],
    ['2000001', 'ACHIEVABLE_WITH_CUTS'],
    ['3120000', 'ACHIEVABLE_WITH_CUTS'],
    ['3120001', 'TIGHT'],
    ['3900000', 'TIGHT'],
    ['3900001', 'NOT_REALISTIC'],
  ])('puts %s a month at %s', (amount, result) => {
    expect(resultFor(amount).result).toBe(result);
  });

  it('states the gap of an unrealistic target', () => {
    expect(resultFor('5000000')).toMatchObject({
      result: 'NOT_REALISTIC',
      bufferUsedMonthly: '780000.00',
      shortfallMonthly: '1100000.00',
    });
  });

  it('has no alternatives when the request already fits', () => {
    const plan = buildSavingsPlan(
      input({ request: { name: null, targetAmount: '6000000', months: 6 } }),
    );
    expect(plan.options.map((option) => option.kind)).toEqual(['REQUESTED']);
  });

  it('only offers a longer deadline without cuts when the cuts are enough', () => {
    const plan = buildSavingsPlan(
      input({ request: { name: null, targetAmount: '20000000', months: 7 } }),
    );
    expect(plan.options.map((option) => [option.kind, option.months])).toEqual([
      ['REQUESTED', 7],
      ['LONGER_WITHOUT_CUTS', 10],
    ]);
  });

  it('offers one longer deadline when cutting does not shorten it', () => {
    // Free now 2.0m, after a cut of 0.3m 2.24m: 3.9m takes two months either way.
    const plan = buildSavingsPlan(
      input({
        request: { name: null, targetAmount: '3900000', months: 1 },
        profile: profileOf([category({ categoryName: 'Giải trí' })]),
      }),
    );
    expect(plan.options.map((option) => [option.kind, option.months, option.result])).toEqual([
      ['REQUESTED', 1, 'NOT_REALISTIC'],
      ['LONGER_WITHOUT_CUTS', 2, 'ACHIEVABLE'],
      ['SMALLER_TARGET', 1, 'ACHIEVABLE_WITH_CUTS'],
    ]);
  });

  it('subtracts what the active goals already need', () => {
    const plan = buildSavingsPlan(input({ committedMonthly: '1500000.00' }));

    expect(plan.capacity).toMatchObject({
      committedMonthly: '1500000.00',
      availableMonthly: '500000.00',
      availableAfterCutsMonthly: '1620000.00',
    });
    // 20,000,000 / 1,620,000 → 13 months; / 500,000 → 40 months.
    expect(optionOf(plan, 'LONGER_WITH_CUTS')?.months).toBe(13);
    expect(optionOf(plan, 'LONGER_WITHOUT_CUTS')?.months).toBe(40);
  });

  it('offers nothing it cannot support when spending exceeds income', () => {
    const plan = buildSavingsPlan(input({ monthlyIncomes: Array(6).fill('10000000.00') }));

    // Net −2.5m; the cuts of 1.4m do not close it.
    expect(plan.capacity).toMatchObject({
      netCashFlow: '-2500000.00',
      availableMonthly: '0.00',
      availableAfterCutsMonthly: '0.00',
    });
    expect(plan.options).toHaveLength(1);
    expect(plan.options[0]).toMatchObject({
      result: 'NOT_REALISTIC',
      bufferUsedMonthly: '0.00',
      // 3,333,334 + 1,100,000 still missing.
      shortfallMonthly: '4433334.00',
    });
  });

  it('can become possible through cuts alone', () => {
    // Net −0.4m, cuts 1.4m → 1.0m, of which 80% is free.
    const plan = buildSavingsPlan(
      input({
        monthlyIncomes: Array(6).fill('12100000.00'),
        request: { name: null, targetAmount: '800000', months: 1 },
      }),
    );
    expect(plan.options[0].result).toBe('ACHIEVABLE_WITH_CUTS');
    expect(plan.options[0].cutNeededMonthly).toBe('1400000.00');
  });

  it('does not propose a plan longer than the limit', () => {
    const plan = buildSavingsPlan(
      input({ request: { name: null, targetAmount: '900000000', months: 12 } }),
    );
    expect(plan.options.map((option) => option.kind)).toEqual(['REQUESTED', 'SMALLER_TARGET']);
    expect(ADVISOR_RULES.maxAlternativeMonths).toBe(120);
  });

  it('accepts a date and counts the months like the goal page does', () => {
    const plan = buildSavingsPlan(
      input({ request: { name: null, targetAmount: '12000000', targetDate: '2027-06-30' } }),
    );
    // 23 December to 30 June is six months and a week: seven payments.
    expect(plan.request).toMatchObject({ targetDate: '2027-06-30', months: 7 });
    expect(plan.options[0].requiredMonthly).toBe('1714286.00');
  });

  it('keeps cents for currencies that have them', () => {
    const plan = buildSavingsPlan(
      input({ currency: 'USD', request: { name: null, targetAmount: '100', months: 3 } }),
    );
    expect(plan.options[0].requiredMonthly).toBe('33.34');
  });
});

describe('buildSavingsPlan: cuts', () => {
  const cutsOf = (categories: SpendingProfileCategoryDto[], fixedCategoryIds: string[] = []) =>
    buildSavingsPlan(input({ profile: profileOf(categories), fixedCategoryIds })).cuts;

  it('names the rule that limits each cut, largest first', () => {
    const plan = buildSavingsPlan(input());
    expect(
      plan.cuts.map((cut) => [
        cut.categoryName,
        cut.cutMonthly,
        cut.limitMonthly,
        cut.capPercent,
        cut.limitedBy,
      ]),
    ).toEqual([
      ['Ăn uống', '600000.00', '3400000.00', 15, 'CAP'],
      ['Mua sắm', '500000.00', '1500000.00', 30, 'LOWER_QUARTILE'],
      ['Giải trí', '300000.00', '700000.00', 30, 'CAP'],
    ]);
  });

  it('leaves recurring payments alone', () => {
    // Flexible part 1,000,000 − 800,000 = 200,000, of which 30%.
    const [cut] = cutsOf([category({ categoryName: 'Giải trí', recurringMonthly: '800000.00' })]);
    expect(cut.cutMonthly).toBe('60000.00');
  });

  it('suggests nothing when a price rise makes recurring exceed typical spending', () => {
    expect(
      cutsOf([category({ categoryName: 'Giải trí', recurringMonthly: '1200000.00' })]),
    ).toEqual([]);
  });

  it.each(['essential', 'unclassified'] as const)('never cuts %s spending', (spendingClass) => {
    expect(cutsOf([category({ categoryName: 'Khác', spendingClass })])).toEqual([]);
  });

  it('never cuts below the lower quartile or above the cap', () => {
    const cuts = cutsOf(
      ['0', '333333.33', '699999.99', '700000.01', '999999.99', '1000000'].map((floor) =>
        category({ categoryName: `floor ${floor}`, lowerQuartileMonthly: floor }),
      ),
    );
    expect(cuts).toHaveLength(4);
    cuts.forEach((cut) => {
      expect(Number(cut.limitMonthly)).toBeGreaterThanOrEqual(Number(cut.lowerQuartileMonthly));
      expect(Number(cut.cutMonthly)).toBeLessThanOrEqual(300_000);
    });
  });

  it('respects a category the user keeps as it is', () => {
    const plan = buildSavingsPlan(input({ fixedCategoryIds: ['id-Ăn uống'] }));
    expect(plan.cuts.map((cut) => cut.categoryName)).toEqual(['Mua sắm', 'Giải trí']);
    expect(plan.totalCutMonthly).toBe('800000.00');
  });

  it('holds back cuts below three months but still judges the target', () => {
    const plan = buildSavingsPlan(
      input({
        profile: profileOf([], {
          status: 'insufficient_data',
          reason: 'too_few_months',
          analyzedMonths: MONTHS.slice(-2),
        }),
      }),
    );
    expect(plan).toMatchObject({
      status: 'available',
      cuts: [],
      cutsWithheld: 'too_few_months',
      totalCutMonthly: '0.00',
    });
    expect(plan.options[0].result).toBe('NOT_REALISTIC');
    expect(plan.warnings.join(' ')).toContain('3 tháng');
  });

  it('holds back cuts when too much spending has no category', () => {
    const uncategorised = (typicalMonthly: string) =>
      category({
        categoryName: 'Chưa phân loại',
        categoryId: null,
        spendingClass: 'unclassified',
        typicalMonthly,
      });
    const shopping = category({ categoryName: 'Mua sắm', typicalMonthly: '7000000.00' });

    const held = buildSavingsPlan(
      input({ profile: profileOf([shopping, uncategorised('3000000.00')]) }),
    );
    expect(held).toMatchObject({
      uncategorisedPercent: 30,
      cuts: [],
      cutsWithheld: 'uncategorised',
    });

    const kept = buildSavingsPlan(
      input({ profile: profileOf([shopping, uncategorised('2900000.00')]) }),
    );
    expect(kept.uncategorisedPercent).toBe(29.29);
    expect(kept.cutsWithheld).toBeNull();
    expect(kept.cuts).toHaveLength(1);
    expect(kept.warnings.join(' ')).toContain('29,29%');
  });
});

describe('buildSavingsPlan: income', () => {
  it('plans with a low month when income varies by more than 35%', () => {
    // Mean 15m, standard deviation 6m → 40%. Second smallest of six: 9m.
    const plan = buildSavingsPlan(
      input({
        monthlyIncomes: ['9000000', '21000000', '9000000', '21000000', '9000000', '21000000'],
      }),
    );
    expect(plan.capacity).toMatchObject({
      incomeBasis: 'low_month',
      incomeVariationPercent: 40,
      monthlyIncome: '9000000.00',
      netCashFlow: '-3500000.00',
    });
    expect(plan.warnings.join(' ')).toContain('40%');
  });

  it('keeps the average for ordinary variation', () => {
    // Mean 15m, standard deviation 5.25m → exactly 35%.
    const plan = buildSavingsPlan(
      input({
        monthlyIncomes: ['9750000', '20250000', '9750000', '20250000', '9750000', '20250000'],
      }),
    );
    expect(plan.capacity).toMatchObject({
      incomeBasis: 'average',
      incomeVariationPercent: 35,
      monthlyIncome: '15000000.00',
    });
  });

  it('gives only the arithmetic when there is no income to judge by', () => {
    const plan = buildSavingsPlan(
      input({
        capacity: {
          status: 'insufficient_data',
          reason: 'no_income',
          averageMonthlyExpense: null,
          monthsAnalyzed: 6,
          confidence: 'low',
        },
        monthlyIncomes: Array(6).fill('0.00'),
      }),
    );
    expect(plan).toMatchObject({
      status: 'insufficient_data',
      reason: 'no_income',
      capacity: null,
    });
    expect(plan.options).toEqual([
      expect.objectContaining({ requiredMonthly: '3333334.00', result: null }),
    ]);
  });
});

describe('buildSavingsPlan: spending less without a target', () => {
  it('lists the cuts and no options', () => {
    const plan = buildSavingsPlan(input({ request: null }));
    expect(plan).toMatchObject({
      status: 'available',
      request: null,
      options: [],
      totalCutMonthly: '1400000.00',
      monthsAnalyzed: 6,
    });
  });

  it('does not need any income', () => {
    const plan = buildSavingsPlan(
      input({
        request: null,
        capacity: {
          status: 'insufficient_data',
          reason: 'no_income',
          averageMonthlyExpense: null,
          monthsAnalyzed: 6,
          confidence: 'low',
        },
      }),
    );
    expect(plan.status).toBe('available');
    expect(plan.cuts).toHaveLength(3);
  });

  it('reports a history that is too short', () => {
    const plan = buildSavingsPlan(
      input({
        request: null,
        profile: profileOf([], {
          status: 'insufficient_data',
          reason: 'no_complete_months',
          analyzedMonths: [],
        }),
      }),
    );
    expect(plan).toMatchObject({ status: 'insufficient_data', reason: 'no_complete_months' });
  });
});
