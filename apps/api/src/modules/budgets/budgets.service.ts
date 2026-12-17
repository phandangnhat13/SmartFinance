import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Budget, Category, Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { normalizeCurrency } from '../../common/utils/currency';
import { isPositiveMoney, moneyString, percentage, toDecimal } from '../../common/utils/money';
import { resolveMonthPeriod } from '../../common/utils/period';
import { CategoriesService } from '../categories/categories.service';
import { CreateBudgetDto, ListBudgetsQuery, UpdateBudgetDto } from './dto/budget.dto';

type BudgetWithCategory = Budget & { category: Category | null };

type BudgetStatus = 'OK' | 'WARNING' | 'EXCEEDED';

export interface BudgetProgressItem {
  id: string;
  name: string;
  categoryId: string | null;
  categoryName: string | null;
  /** Every amount in this row is denominated in this currency. */
  currency: string;
  periodStart: string;
  periodEnd: string;
  limitAmount: string;
  spent: string;
  remaining: string;
  percentage: number;
  status: BudgetStatus;
  alerts: { threshold: number; message: string }[];
}

/** Exceeded budgets first, then the ones closest to their limit. */
const STATUS_RANK: Record<BudgetStatus, number> = {
  EXCEEDED: 0,
  WARNING: 1,
  OK: 2,
};

/**
 * Ordering happens in the API, not in the browser: the status depends on
 * spending aggregated for the month, so it cannot be expressed as a column
 * ORDER BY. `id` is the final tie-breaker so two equal budgets keep a stable
 * order between requests.
 */
function byAttention(left: BudgetProgressItem, right: BudgetProgressItem): number {
  return (
    STATUS_RANK[left.status] - STATUS_RANK[right.status] ||
    right.percentage - left.percentage ||
    left.name.localeCompare(right.name) ||
    left.id.localeCompare(right.id)
  );
}

interface PeriodBucket {
  currency: string;
  start: Date;
  endExclusive: Date;
  /** Category id → spent amount; the null key holds the month total. */
  byCategory: Map<string | null, Prisma.Decimal>;
}

@Injectable()
export class BudgetsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly categoriesService: CategoriesService,
  ) {}

  async list(userId: string, query: ListBudgetsQuery = {}): Promise<BudgetProgressItem[]> {
    const { timezone } = await this.getContext(userId);
    const period = resolveMonthPeriod(query.month, timezone);
    const budgets = await this.prisma.budget.findMany({
      where: {
        userId,
        periodStart: period.periodStart,
        ...(query.currency ? { currency: query.currency } : {}),
      },
      include: { category: true },
      orderBy: [{ categoryId: 'asc' }, { createdAt: 'asc' }],
    });
    const items = await this.progressFor(budgets, timezone);
    return items.sort(byAttention);
  }

  async getProgress(userId: string, id: string): Promise<BudgetProgressItem> {
    const timezone = await this.getTimezone(userId);
    const budget = await this.getOwnedWithCategory(userId, id);
    return this.buildProgress(budget, timezone);
  }

  async create(userId: string, dto: CreateBudgetDto) {
    if (!isPositiveMoney(dto.limitAmount)) {
      throw new BadRequestException('Hạn mức phải lớn hơn 0');
    }
    const { timezone, defaultCurrency } = await this.getContext(userId);
    const period = resolveMonthPeriod(dto.month, timezone);

    if (dto.categoryId) {
      await this.categoriesService.getAccessibleOrThrow(userId, dto.categoryId, 'EXPENSE');
    }

    return this.prisma.budget.create({
      data: {
        userId,
        name: dto.name.trim(),
        categoryId: dto.categoryId ?? null,
        // The limit only counts spending in its own currency, so the code is
        // stored with the budget instead of being assumed at read time.
        currency: dto.currency ?? defaultCurrency,
        scopeKey: dto.categoryId ?? 'ALL',
        periodStart: period.periodStart,
        periodEnd: period.periodEnd,
        limitAmount: toDecimal(dto.limitAmount),
        warningThresholds: dto.warningThresholds ?? [80, 100],
      },
      include: { category: true },
    });
  }

  async update(userId: string, id: string, dto: UpdateBudgetDto) {
    await this.getOwnedWithCategory(userId, id);
    if (dto.limitAmount !== undefined && !isPositiveMoney(dto.limitAmount)) {
      throw new BadRequestException('Hạn mức phải lớn hơn 0');
    }
    // The currency is immutable: changing it would silently reinterpret the
    // limit and repoint the budget at a different set of transactions.
    return this.prisma.budget.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.limitAmount !== undefined ? { limitAmount: toDecimal(dto.limitAmount) } : {}),
        ...(dto.warningThresholds !== undefined
          ? { warningThresholds: [...dto.warningThresholds].sort((a, b) => a - b) }
          : {}),
      },
      include: { category: true },
    });
  }

  async remove(userId: string, id: string): Promise<void> {
    await this.getOwnedWithCategory(userId, id);
    await this.prisma.budget.delete({ where: { id } });
  }

  async buildProgress(budget: BudgetWithCategory, timezone: string): Promise<BudgetProgressItem> {
    const [item] = await this.progressFor([budget], timezone);
    return item;
  }

  /**
   * Builds progress for a set of budgets with one aggregate per (currency,
   * month) instead of one query per budget. Spending is always filtered by the
   * budget's own currency, so a VND limit never counts USD transactions.
   */
  private async progressFor(
    budgets: BudgetWithCategory[],
    timezone: string,
  ): Promise<BudgetProgressItem[]> {
    if (budgets.length === 0) return [];

    const buckets = new Map<string, PeriodBucket>();
    const bucketKey = new Map<string, string>();
    for (const budget of budgets) {
      const month = budget.periodStart.toISOString().slice(0, 7);
      const key = `${budget.currency}:${month}`;
      bucketKey.set(budget.id, key);
      if (!buckets.has(key)) {
        const period = resolveMonthPeriod(month, timezone);
        buckets.set(key, {
          currency: budget.currency,
          start: period.start,
          endExclusive: period.endExclusive,
          byCategory: new Map(),
        });
      }
    }

    await Promise.all(
      [...buckets.values()].map(async (bucket) => {
        const grouped = await this.prisma.transaction.groupBy({
          by: ['categoryId'],
          where: {
            userId: budgets[0].userId,
            currency: bucket.currency,
            type: 'EXPENSE',
            occurredAt: { gte: bucket.start, lt: bucket.endExclusive },
          },
          _sum: { amount: true },
        });
        let total = new Prisma.Decimal(0);
        for (const row of grouped) {
          const amount = row._sum.amount ?? new Prisma.Decimal(0);
          total = total.plus(amount);
          if (row.categoryId !== null) bucket.byCategory.set(row.categoryId, amount);
        }
        bucket.byCategory.set(null, total);
      }),
    );

    const alertRows: Prisma.BudgetAlertCreateManyInput[] = [];
    const items = budgets.map((budget): BudgetProgressItem => {
      const bucket = buckets.get(bucketKey.get(budget.id)!)!;
      const spent = budget.categoryId
        ? (bucket.byCategory.get(budget.categoryId) ?? new Prisma.Decimal(0))
        : (bucket.byCategory.get(null) ?? new Prisma.Decimal(0));
      const limit = budget.limitAmount;
      const pct = percentage(spent, limit);
      const remaining = limit.minus(spent);

      const thresholds = [...budget.warningThresholds].sort((a, b) => a - b);
      const crossed = thresholds.filter((threshold) => pct >= threshold);
      for (const threshold of crossed) {
        // Unique (budgetId, threshold, periodStart) makes this idempotent: the
        // same threshold is recorded at most once per period.
        alertRows.push({
          budgetId: budget.id,
          threshold,
          periodStart: budget.periodStart,
        });
      }

      const status: BudgetStatus = pct >= 100 ? 'EXCEEDED' : crossed.length > 0 ? 'WARNING' : 'OK';
      return {
        id: budget.id,
        name: budget.name,
        categoryId: budget.categoryId,
        categoryName: budget.category?.name ?? null,
        currency: budget.currency,
        periodStart: budget.periodStart.toISOString().slice(0, 10),
        periodEnd: budget.periodEnd.toISOString().slice(0, 10),
        limitAmount: moneyString(limit),
        spent: moneyString(spent),
        remaining: moneyString(remaining),
        percentage: pct,
        status,
        alerts: crossed.map((threshold) => ({
          threshold,
          message:
            threshold >= 100
              ? `Đã vượt ${threshold}% ngân sách "${budget.name}"`
              : `Đã dùng ${threshold}% ngân sách "${budget.name}"`,
        })),
      };
    });

    if (alertRows.length > 0) {
      await this.prisma.budgetAlert.createMany({ data: alertRows, skipDuplicates: true });
    }

    return items;
  }

  private async getOwnedWithCategory(userId: string, id: string): Promise<BudgetWithCategory> {
    const budget = await this.prisma.budget.findFirst({
      where: { id, userId },
      include: { category: true },
    });
    if (!budget) throw new NotFoundException('Không tìm thấy ngân sách');
    return budget;
  }

  private async getContext(
    userId: string,
  ): Promise<{ timezone: string; defaultCurrency: string }> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { timezone: true, defaultCurrency: true },
    });
    return {
      timezone: user?.timezone ?? 'Asia/Ho_Chi_Minh',
      defaultCurrency: normalizeCurrency(user?.defaultCurrency),
    };
  }

  async getTimezone(userId: string): Promise<string> {
    const { timezone } = await this.getContext(userId);
    return timezone;
  }
}
