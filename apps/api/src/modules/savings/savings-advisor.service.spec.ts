import type { InsightsService } from '../insights/insights.service';
import type { SavingsRecommendationService } from '../insights/savings-recommendation.service';
import { SavingsAdvisorService } from './savings-advisor.service';
import type { SavingsProgressService } from './savings-progress.service';

const MONTHS = ['2026-09', '2026-10', '2026-11'];

function makeService() {
  const recommendations = {
    capacityFor: jest.fn(async (_userId: string, currency?: string) => ({
      currency: currency ?? 'VND',
      timezone: 'Asia/Ho_Chi_Minh',
      today: '2026-12-23',
      capacity: {
        status: 'available',
        reason: null,
        averageMonthlyExpense: '12000000.00',
        monthsAnalyzed: 3,
        confidence: 'high',
      },
      months: [
        // A month without data must not count as a month without income.
        { month: '2026-08', income: '0.00', expense: '0.00', hasTransactions: false },
        ...MONTHS.map((month) => ({
          month,
          income: '20000000.00',
          expense: '12000000.00',
          hasTransactions: true,
        })),
      ],
    })),
  };
  const insights = {
    spendingProfile: jest.fn(async () => ({
      status: 'available',
      reason: null,
      analyzedMonths: MONTHS,
      categories: [],
    })),
  };
  const progress = {
    progress: jest.fn(async () => ({
      goals: [
        { status: 'ACTIVE', requiredMonthlySaving: '1000000.00' },
        { status: 'ACTIVE', requiredMonthlySaving: '500000.00' },
        { status: 'ACTIVE', requiredMonthlySaving: null },
        { status: 'COMPLETED', requiredMonthlySaving: '0.00' },
        { status: 'PAUSED', requiredMonthlySaving: '7000000.00' },
      ],
    })),
  };
  const service = new SavingsAdvisorService(
    recommendations as unknown as SavingsRecommendationService,
    insights as unknown as InsightsService,
    progress as unknown as SavingsProgressService,
  );
  return { service, recommendations, insights, progress };
}

describe('SavingsAdvisorService', () => {
  it('combines capacity, profile and active goals of one user and currency', async () => {
    const { service, recommendations, insights, progress } = makeService();

    const plan = await service.preview('user-1', {
      targetAmount: '20000000',
      months: 6,
      name: '  Mua laptop ',
      currency: 'USD',
    });

    expect(recommendations.capacityFor).toHaveBeenCalledWith('user-1', 'USD');
    expect(insights.spendingProfile).toHaveBeenCalledWith('user-1', { currency: 'USD' });
    expect(progress.progress).toHaveBeenCalledWith('user-1', { currency: 'USD' });
    expect(plan).toMatchObject({
      currency: 'USD',
      timezone: 'Asia/Ho_Chi_Minh',
      request: { name: 'Mua laptop', months: 6, targetDate: '2027-06-23' },
      capacity: {
        monthlyIncome: '20000000.00',
        incomeVariationPercent: 0,
        // Only active goals with a deadline: 1,000,000 + 500,000.
        committedMonthly: '1500000.00',
        // 80% of 8,000,000 minus 1,500,000.
        availableMonthly: '4900000.00',
      },
    });
  });

  it.each([
    [{ targetAmount: '0', months: 6 }, 'lớn hơn 0'],
    [{ targetAmount: '1000' }, 'số tháng hoặc ngày đích'],
    [{ targetAmount: '1000', months: 6, targetDate: '2027-06-30' }, 'không chọn cả hai'],
    [{ targetAmount: '1000', targetDate: '2026-12-23' }, 'sau hôm nay'],
    [{ targetAmount: '1000', targetDate: '2027-02-30' }, 'không phải ngày hợp lệ'],
    [{ targetAmount: '1000', targetDate: '2099-01-01' }, 'tối đa là 600 tháng'],
  ])('rejects %j', async (dto, message) => {
    await expect(makeService().service.preview('user-1', dto)).rejects.toThrow(message);
  });
});
