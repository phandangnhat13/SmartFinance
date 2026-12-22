import type {
  RecurringPaymentDto,
  SpendingClass,
  SpendingProfileCategoryDto,
  SpendingProfileDto,
  SpendingTrendDto,
} from '@smart-finance/shared-types';
import { Prisma } from '@prisma/client';
import { DateTime } from 'luxon';
import { changePercent, moneyString, sumDecimals, toDecimal } from '../../common/utils/money';
import { foldText } from '../../common/utils/text';
import { lowerQuartile, median } from '../alerts/detectors/stats';
import { monthsAfter } from '../analytics-forecast/forecast-engine';

/**
 * Spending profile per category over the last completed months.
 *
 * Pure and deterministic: no database, no clock, no LLM. The savings advisor
 * builds its cuts on these figures, so each one must be easy to check by hand.
 */

/** Below this many months with data no figure is returned at all. */
export const MIN_PROFILE_MONTHS = 3;

/** The trend compares this many recent months with as many before them. */
export const TREND_MONTHS_PER_SIDE = 3;
/** Smaller movements are called stable. A product rule, not a statistical test. */
export const TREND_THRESHOLD_PERCENT = 10;

export const RECURRING_RULES = {
  /** Payments needed at one price before it counts as recurring. */
  minOccurrences: 3,
  /** Days between two payments: one month, give or take a week. */
  minIntervalDays: 23,
  maxIntervalDays: 37,
  /** How far an amount may be from the first payment at the same price. */
  amountTolerancePercent: 5,
  /** The price may change once within the window. */
  maxPriceLevels: 2,
} as const;

/**
 * How easily each system category can be reduced. Categories the user created
 * have no slug and stay unclassified until the user says what they are.
 */
export const SPENDING_CLASS_BY_SLUG: Readonly<Record<string, SpendingClass>> = {
  housing: 'essential',
  health: 'essential',
  education: 'essential',
  transfer_fee: 'essential',
  food: 'mixed',
  transport: 'mixed',
  shopping: 'discretionary',
  entertainment: 'discretionary',
  other: 'unclassified',
};

const DAY_MS = 86_400_000;

/** One stored INCOME or EXPENSE row; transfers must be left out by the query. */
export interface ProfileTransaction {
  type: 'INCOME' | 'EXPENSE';
  amount: Prisma.Decimal | string;
  description: string;
  occurredAt: Date;
  categoryId: string | null;
  category: { name: string; slug: string | null } | null;
}

export interface SpendingProfileOptions {
  /** Consecutive completed months, oldest first (YYYY-MM). */
  months: string[];
  timezone: string;
}

export type SpendingProfile = Pick<
  SpendingProfileDto,
  'status' | 'reason' | 'windowMonths' | 'analyzedMonths' | 'categories'
>;

interface DatedExpense {
  /** Calendar date in the user's timezone (YYYY-MM-DD). */
  date: string;
  amount: Prisma.Decimal;
  description: string;
}

interface CategoryGroup {
  categoryId: string | null;
  category: ProfileTransaction['category'];
  expenses: DatedExpense[];
}

function monthOfDate(date: string): string {
  return date.slice(0, 7);
}

export function buildSpendingProfile(
  transactions: readonly ProfileTransaction[],
  { months, timezone }: SpendingProfileOptions,
): SpendingProfile {
  const window = new Set(months);
  const active = new Set<string>();
  const groups = new Map<string | null, CategoryGroup>();

  const ordered = [...transactions].sort(
    (left, right) =>
      left.occurredAt.getTime() - right.occurredAt.getTime() ||
      left.description.localeCompare(right.description),
  );
  for (const row of ordered) {
    const date = DateTime.fromJSDate(row.occurredAt).setZone(timezone).toFormat('yyyy-MM-dd');
    const month = monthOfDate(date);
    if (!window.has(month)) continue;
    // Any income or expense proves the month was recorded, exactly as the
    // savings capacity counts it.
    active.add(month);
    if (row.type !== 'EXPENSE') continue;
    const group = groups.get(row.categoryId) ?? {
      categoryId: row.categoryId,
      category: row.category,
      expenses: [],
    };
    group.expenses.push({ date, amount: toDecimal(row.amount), description: row.description });
    groups.set(row.categoryId, group);
  }

  const analyzedMonths = months.filter((month) => active.has(month));
  if (analyzedMonths.length < MIN_PROFILE_MONTHS) {
    return {
      status: 'insufficient_data',
      reason: analyzedMonths.length === 0 ? 'no_complete_months' : 'too_few_months',
      windowMonths: months,
      analyzedMonths,
      categories: [],
    };
  }

  const missingMonths = months.filter((month) => !active.has(month));
  const windowEnd = `${monthsAfter(months[months.length - 1], 1)[0]}-01`;
  const categories = [...groups.values()]
    .map((group) => categoryProfile(group, analyzedMonths, missingMonths, windowEnd))
    .sort(
      (left, right) =>
        toDecimal(right.typicalMonthly).comparedTo(left.typicalMonthly) ||
        left.categoryName.localeCompare(right.categoryName, 'vi'),
    );

  return {
    status: 'available',
    reason: null,
    windowMonths: months,
    analyzedMonths,
    categories,
  };
}

function categoryProfile(
  group: CategoryGroup,
  analyzedMonths: string[],
  missingMonths: string[],
  windowEnd: string,
): SpendingProfileCategoryDto {
  // A recorded month without this category is a measured zero, so it stays in.
  const totals = analyzedMonths.map((month) =>
    sumDecimals(
      group.expenses
        .filter((expense) => monthOfDate(expense.date) === month)
        .map((expense) => expense.amount),
    ),
  );
  const recurringPayments = findRecurringPayments(group.expenses, missingMonths, windowEnd);

  return {
    categoryId: group.categoryId,
    categoryName: group.category?.name ?? 'Chưa phân loại',
    categorySlug: group.category?.slug ?? null,
    spendingClass: SPENDING_CLASS_BY_SLUG[group.category?.slug ?? ''] ?? 'unclassified',
    typicalMonthly: moneyString(median(totals)),
    lowerQuartileMonthly: moneyString(lowerQuartile(totals)),
    monthsWithSpending: totals.filter((total) => total.greaterThan(0)).length,
    monthlyTotals: analyzedMonths.map((month, index) => ({
      month,
      amount: moneyString(totals[index]),
    })),
    trend: spendingTrend(totals),
    recurringMonthly: moneyString(
      sumDecimals(recurringPayments.map((payment) => toDecimal(payment.amount))),
    ),
    recurringPayments,
  };
}

/** Medians of the two halves; null when either half misses a month. */
function spendingTrend(totals: Prisma.Decimal[]): SpendingTrendDto | null {
  if (totals.length < TREND_MONTHS_PER_SIDE * 2) return null;
  const recent = median(totals.slice(-TREND_MONTHS_PER_SIDE));
  const previous = median(totals.slice(-TREND_MONTHS_PER_SIDE * 2, -TREND_MONTHS_PER_SIDE));
  const change = recent.minus(previous);
  const percent = changePercent(recent, previous);

  let direction: SpendingTrendDto['direction'] = 'stable';
  if (percent === null) {
    if (change.greaterThan(0)) direction = 'up';
  } else if (Math.abs(percent) >= TREND_THRESHOLD_PERCENT) {
    direction = percent > 0 ? 'up' : 'down';
  }

  return {
    previousMonthly: moneyString(previous),
    recentMonthly: moneyString(recent),
    changeAmount: moneyString(change),
    changePercent: percent,
    direction,
  };
}

/**
 * The words that identify a payee. Tokens with digits are dates, invoice
 * numbers or bank references: they change every month and would split a stream.
 */
export function recurringKey(description: string): string {
  return foldText(description)
    .replace(/(?:\bthang\s+)?\S*\d\S*/g, ' ')
    .replace(/[^\p{L}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Payments of one category that repeat monthly and are still running. */
function findRecurringPayments(
  expenses: DatedExpense[],
  missingMonths: string[],
  windowEnd: string,
): RecurringPaymentDto[] {
  const streams = new Map<string, DatedExpense[]>();
  for (const expense of expenses) {
    const key = recurringKey(expense.description);
    if (!key) continue;
    const payments = streams.get(key);
    if (payments) payments.push(expense);
    else streams.set(key, [expense]);
  }

  return [...streams.values()]
    .flatMap((payments) => recurringPayment(payments, missingMonths, windowEnd) ?? [])
    .sort(
      (left, right) =>
        toDecimal(right.amount).comparedTo(left.amount) ||
        left.description.localeCompare(right.description, 'vi'),
    );
}

function recurringPayment(
  payments: DatedExpense[],
  missingMonths: string[],
  windowEnd: string,
): RecurringPaymentDto | null {
  const { minOccurrences, minIntervalDays, maxIntervalDays, maxPriceLevels } = RECURRING_RULES;
  const last = payments[payments.length - 1];
  if (recordedDays(last.date, windowEnd, missingMonths) > maxIntervalDays) return null;

  // Walk back from the latest payment for as long as the monthly rhythm holds.
  let start = payments.length - 1;
  while (start > 0) {
    const interval = recordedDays(payments[start - 1].date, payments[start].date, missingMonths);
    if (interval < minIntervalDays || interval > maxIntervalDays) break;
    start -= 1;
  }
  const chain = payments.slice(start);

  const levels = priceLevels(chain.map((payment) => payment.amount));
  if (levels.length > maxPriceLevels) return null;
  if (!levels.some((level) => level.length >= minOccurrences)) return null;

  return {
    description: last.description,
    amount: moneyString(last.amount),
    previousAmount: levels.length > 1 ? moneyString(levels[0][levels[0].length - 1]) : null,
    occurrences: chain.length,
    firstPaidOn: chain[0].date,
    lastPaidOn: last.date,
  };
}

/**
 * Days between two dates, without the months in between that hold no data: a
 * payment nobody could have recorded is not a missed payment.
 */
function recordedDays(from: string, to: string, missingMonths: string[]): number {
  const missing = missingMonths
    .filter((month) => month > monthOfDate(from) && month < monthOfDate(to))
    .reduce((days, month) => days + (DateTime.fromISO(`${month}-01`).daysInMonth ?? 0), 0);
  return (Date.parse(to) - Date.parse(from)) / DAY_MS - missing;
}

/** Splits consecutive amounts into runs that stay close to their first one. */
function priceLevels(amounts: Prisma.Decimal[]): Prisma.Decimal[][] {
  const levels: Prisma.Decimal[][] = [];
  for (const amount of amounts) {
    const level = levels[levels.length - 1];
    const tolerance = level?.[0].times(RECURRING_RULES.amountTolerancePercent).dividedBy(100);
    if (level && amount.minus(level[0]).abs().lessThanOrEqualTo(tolerance)) level.push(amount);
    else levels.push([amount]);
  }
  return levels;
}

export function profileAssumptions(windowMonths: number): string[] {
  const { minOccurrences, minIntervalDays, maxIntervalDays, amountTolerancePercent } =
    RECURRING_RULES;
  return [
    `Phân tích ${windowMonths} tháng đã kết thúc gần nhất; tháng hiện tại đang diễn ra nên không được tính.`,
    'Tháng không có giao dịch nào là "không có dữ liệu" và bị bỏ qua; tháng có giao dịch khác nhưng không chi cho danh mục thì danh mục đó được tính là 0.',
    'Mức chi thường thấy là trung vị theo tháng, nên một khoản chi lớn bất thường không làm lệch kết quả.',
    'Mức chi thấp là tứ phân vị dưới, luôn bằng số tiền của một tháng có thật trong dữ liệu.',
    `Xu hướng so sánh trung vị ${TREND_MONTHS_PER_SIDE} tháng gần nhất với ${TREND_MONTHS_PER_SIDE} tháng trước đó; thay đổi dưới ${TREND_THRESHOLD_PERCENT}% được coi là ổn định.`,
    `Khoản định kỳ là các khoản chi cùng danh mục, cùng nội dung, cách nhau ${minIntervalDays}–${maxIntervalDays} ngày, có ít nhất ${minOccurrences} lần ở cùng mức giá (chênh tối đa ${amountTolerancePercent}%) và vẫn đang tiếp diễn.`,
    'Giao dịch chuyển tiền nội bộ (TRANSFER) và giao dịch bằng loại tiền khác không được tính.',
  ];
}

export function profileLimitations(): string[] {
  return [
    'Khoản định kỳ có nội dung ghi khác nhau, hoặc trả theo tuần, quý hay năm, sẽ không được nhận ra.',
    'Hóa đơn thay đổi theo mức sử dụng như điện, nước được tính là chi tiêu thường, không phải khoản định kỳ.',
    'Nhóm thiết yếu, hỗn hợp hay linh hoạt là quy tắc chung theo danh mục hệ thống; danh mục "Khác" và danh mục tự tạo chưa được phân nhóm.',
    'Tháng chỉ ghi chép một phần, ví dụ tháng đầu dùng ứng dụng, vẫn được tính nên có thể kéo mức chi xuống thấp hơn thực tế.',
  ];
}
