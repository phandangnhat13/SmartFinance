import { BadRequestException, Injectable } from '@nestjs/common';
import type { SavingsPlanDto, SpendingProfileDto } from '@smart-finance/shared-types';
import { isPositiveMoney, moneyString, sumDecimals, toDecimal } from '../../common/utils/money';
import { assertDateOnly } from '../../common/utils/period';
import { monthsRemaining } from '../goals/goal.mapper';
import { InsightsService } from '../insights/insights.service';
import { SavingsRecommendationService } from '../insights/savings-recommendation.service';
import type { SavingsPlanPreviewInput } from './dto/savings.dto';
import { buildSavingsPlan, MAX_PLAN_MONTHS, type SavingsPlanTarget } from './savings-advisor';
import { SavingsProgressService } from './savings-progress.service';

export interface SavingsAdvice {
  plan: SavingsPlanDto;
  /** The profile behind the cuts, for questions about one category. */
  profile: SpendingProfileDto;
}

/**
 * Loads the figures the advisor needs and runs the pure plan engine.
 *
 * Read-only: a plan is recalculated on every request and never stored, and the
 * user creates the goal or the budgets on their own pages.
 */
@Injectable()
export class SavingsAdvisorService {
  constructor(
    private readonly recommendations: SavingsRecommendationService,
    private readonly insights: InsightsService,
    private readonly progress: SavingsProgressService,
  ) {}

  async preview(userId: string, dto: SavingsPlanPreviewInput): Promise<SavingsPlanDto> {
    if (!isPositiveMoney(dto.targetAmount)) {
      throw new BadRequestException('Số tiền mục tiêu phải lớn hơn 0');
    }
    if ((dto.months === undefined) === (dto.targetDate === undefined)) {
      throw new BadRequestException('Cần chọn số tháng hoặc ngày đích, không chọn cả hai');
    }
    const { plan } = await this.advise(userId, {
      currency: dto.currency,
      request: {
        name: dto.name?.trim() || null,
        targetAmount: dto.targetAmount,
        months: dto.months,
        targetDate: dto.targetDate,
      },
      fixedCategoryIds: dto.fixedCategoryIds,
    });
    return plan;
  }

  async advise(
    userId: string,
    options: {
      currency?: string;
      /** Null for "where could I spend less?". */
      request: SavingsPlanTarget | null;
      fixedCategoryIds?: string[];
    },
  ): Promise<SavingsAdvice> {
    const { currency, timezone, today, capacity, months } = await this.recommendations.capacityFor(
      userId,
      options.currency,
    );
    if (options.request?.targetDate !== undefined) {
      this.assertDeadline(options.request.targetDate, today);
    }

    const [profile, progress] = await Promise.all([
      this.insights.spendingProfile(userId, { currency }),
      this.progress.progress(userId, { currency }),
    ]);

    const plan = buildSavingsPlan({
      currency,
      today,
      request: options.request,
      capacity,
      monthlyIncomes: months.filter((month) => month.hasTransactions).map((month) => month.income),
      committedMonthly: moneyString(
        sumDecimals(
          progress.goals
            .filter((goal) => goal.status === 'ACTIVE')
            .map((goal) => toDecimal(goal.requiredMonthlySaving ?? 0)),
        ),
      ),
      profile,
      fixedCategoryIds: options.fixedCategoryIds ?? [],
    });
    return { plan: { ...plan, timezone, generatedAt: new Date().toISOString() }, profile };
  }

  private assertDeadline(targetDate: string, today: string): void {
    try {
      assertDateOnly(targetDate, 'Ngày đích');
    } catch (error) {
      throw new BadRequestException(error instanceof Error ? error.message : 'Ngày không hợp lệ');
    }
    if (targetDate <= today) throw new BadRequestException('Ngày đích phải sau hôm nay');
    if ((monthsRemaining(today, targetDate) ?? 0) > MAX_PLAN_MONTHS) {
      throw new BadRequestException(`Thời hạn tối đa là ${MAX_PLAN_MONTHS} tháng`);
    }
  }
}
