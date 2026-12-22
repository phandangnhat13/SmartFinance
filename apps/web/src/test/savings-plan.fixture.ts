import type { SavingsPlanCutDto, SavingsPlanDto } from '@smart-finance/shared-types';

function makeCut(overrides: Partial<SavingsPlanCutDto> = {}): SavingsPlanCutDto {
  return {
    categoryId: 'food-id',
    categoryName: 'Ăn uống',
    spendingClass: 'mixed',
    typicalMonthly: '4000000.00',
    recurringMonthly: '0.00',
    lowerQuartileMonthly: '3000000.00',
    capPercent: 15,
    cutMonthly: '600000.00',
    limitMonthly: '3400000.00',
    limitedBy: 'CAP',
    trend: null,
    ...overrides,
  };
}

export function makePlan(overrides: Partial<SavingsPlanDto> = {}): SavingsPlanDto {
  return {
    currency: 'VND',
    timezone: 'Asia/Ho_Chi_Minh',
    today: '2026-12-23',
    generatedAt: '2026-12-23T03:00:00.000Z',
    status: 'available',
    reason: null,
    request: {
      name: 'Mua laptop',
      targetAmount: '20000000.00',
      targetDate: '2027-06-23',
      months: 6,
    },
    options: [
      {
        kind: 'REQUESTED',
        targetAmount: '20000000.00',
        targetDate: '2027-06-23',
        months: 6,
        requiredMonthly: '3333334.00',
        result: 'TIGHT',
        cutNeededMonthly: '1100000.00',
        bufferUsedMonthly: '213334.00',
        shortfallMonthly: '0.00',
      },
      {
        kind: 'LONGER_WITH_CUTS',
        targetAmount: '20000000.00',
        targetDate: '2027-07-23',
        months: 7,
        requiredMonthly: '2857143.00',
        result: 'ACHIEVABLE_WITH_CUTS',
        cutNeededMonthly: '1071429.00',
        bufferUsedMonthly: '0.00',
        shortfallMonthly: '0.00',
      },
    ],
    capacity: {
      incomeBasis: 'average',
      monthlyIncome: '15000000.00',
      averageMonthlyExpense: '12500000.00',
      netCashFlow: '2500000.00',
      incomeVariationPercent: 0,
      safetyBufferPercent: 20,
      committedMonthly: '0.00',
      availableMonthly: '2000000.00',
      availableAfterCutsMonthly: '3120000.00',
      monthsAnalyzed: 6,
      confidence: 'high',
    },
    cuts: [
      makeCut(),
      makeCut({
        categoryId: 'shopping-id',
        categoryName: 'Mua sắm',
        spendingClass: 'discretionary',
        capPercent: 30,
        typicalMonthly: '2000000.00',
        lowerQuartileMonthly: '1500000.00',
        cutMonthly: '500000.00',
        limitMonthly: '1500000.00',
        limitedBy: 'LOWER_QUARTILE',
      }),
    ],
    totalCutMonthly: '1100000.00',
    cutsWithheld: null,
    uncategorisedPercent: 0,
    monthsAnalyzed: 6,
    warnings: [],
    assumptions: ['Giữ lại 20% dự phòng.'],
    limitations: ['Chưa có gì được lưu.'],
    ...overrides,
  };
}
