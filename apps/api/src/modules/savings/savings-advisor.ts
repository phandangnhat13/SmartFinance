import type {
  SavingsCapacityDto,
  SavingsPlanCapacityDto,
  SavingsPlanCutDto,
  SavingsPlanDto,
  SavingsPlanOptionDto,
  SavingsPlanOptionKind,
  SavingsPlanResult,
  SpendingClass,
  SpendingProfileCategoryDto,
  SpendingProfileDto,
} from '@smart-finance/shared-types';
import { Prisma } from '@prisma/client';
import { DateTime } from 'luxon';
import { moneyString, percentage, sumDecimals, toDecimal } from '../../common/utils/money';
import { lowerQuartile } from '../alerts/detectors/stats';
import { monthsRemaining } from '../goals/goal.mapper';
import { SAFETY_BUFFER_PERCENT } from '../insights/savings-recommendation';
import { MIN_PROFILE_MONTHS } from '../insights/spending-profile';

/**
 * Savings advisor: judges a target against the measured cash flow and finds
 * spending that could give way.
 *
 * Pure and deterministic. The language model only words the result, so every
 * figure it may mention has to be produced here.
 */

/** Product rules, not research findings. Kept together so they can be reviewed. */
export const ADVISOR_RULES = {
  /** Largest cut, as a share of typical spending without recurring payments. */
  capPercent: { discretionary: 30, mixed: 15, essential: 0, unclassified: 0 } satisfies Record<
    SpendingClass,
    number
  >,
  /** Above this, an average income is not safe to plan with (health score limit). */
  maxIncomeVariationPercent: 35,
  /** From this share on, category advice would rest on guesses. */
  maxUncategorisedPercent: 30,
  uncategorisedNoticePercent: 10,
  /** No alternative reaches further into the future than ten years. */
  maxAlternativeMonths: 120,
} as const;

/** Longest deadline a request may ask for (50 years). */
export const MAX_PLAN_MONTHS = 600;

const ZERO = new Prisma.Decimal(0);
const SAFE_RATE = new Prisma.Decimal(100 - SAFETY_BUFFER_PERCENT).dividedBy(100);
const VI_NUMBER = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 });

export interface SavingsPlanTarget {
  name: string | null;
  targetAmount: string;
  /** Exactly one of `months` and `targetDate`. */
  months?: number;
  targetDate?: string;
}

export type SavingsPlanProfile = Pick<
  SpendingProfileDto,
  'status' | 'reason' | 'analyzedMonths' | 'categories'
>;

export interface SavingsPlanInput {
  currency: string;
  /** Today's calendar date in the user's timezone (YYYY-MM-DD). */
  today: string;
  /** Null when the user only asks where to spend less. */
  request: SavingsPlanTarget | null;
  capacity: Pick<
    SavingsCapacityDto,
    'status' | 'reason' | 'averageMonthlyExpense' | 'monthsAnalyzed' | 'confidence'
  >;
  /** Income of every analysed month. */
  monthlyIncomes: string[];
  /** What the active goals with a deadline need each month. */
  committedMonthly: string;
  profile: SavingsPlanProfile;
  /** Categories the user does not want to touch. */
  fixedCategoryIds: readonly string[];
}

export type SavingsPlanFigures = Omit<SavingsPlanDto, 'timezone' | 'generatedAt'>;

/** Free money each month, seen from the most careful to the least careful side. */
interface Room {
  net: Prisma.Decimal;
  committed: Prisma.Decimal;
  /** Without touching any spending; the buffer stays. */
  now: Prisma.Decimal;
  /** After every cut; the buffer stays. */
  afterCuts: Prisma.Decimal;
  /** After every cut and with the whole buffer. */
  maximum: Prisma.Decimal;
}

/* ------------------------------- rounding ------------------------------- */

/** 0 for VND, 2 for USD: amounts nobody can pay should not appear in a plan. */
function fractionDigits(currency: string): number {
  return (
    new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
      .maximumFractionDigits ?? 2
  );
}

interface Rounding {
  up(value: Prisma.Decimal): Prisma.Decimal;
  down(value: Prisma.Decimal): Prisma.Decimal;
}

function roundingFor(currency: string): Rounding {
  const digits = fractionDigits(currency);
  return {
    up: (value) => value.toDecimalPlaces(digits, Prisma.Decimal.ROUND_CEIL),
    down: (value) => value.toDecimalPlaces(digits, Prisma.Decimal.ROUND_FLOOR),
  };
}

function positive(value: Prisma.Decimal): Prisma.Decimal {
  return Prisma.Decimal.max(value, ZERO);
}

/* --------------------------------- plan --------------------------------- */

export function buildSavingsPlan(input: SavingsPlanInput): SavingsPlanFigures {
  const { currency, today, profile } = input;
  const round = roundingFor(currency);

  const uncategorisedPercent = uncategorisedShare(profile.categories);
  const cutsWithheld =
    profile.status !== 'available'
      ? 'too_few_months'
      : uncategorisedPercent >= ADVISOR_RULES.maxUncategorisedPercent
        ? 'uncategorised'
        : null;
  const cuts =
    cutsWithheld === null ? findCuts(profile.categories, input.fixedCategoryIds, round) : [];
  const totalCut = sumDecimals(cuts.map((cut) => toDecimal(cut.cutMonthly)));

  const measured = measureCapacity(input, totalCut, round);
  const request = input.request === null ? null : resolveRequest(input.request, today);
  // Without a target the question is only about spending, so income is not needed.
  const insufficient = request === null ? profile.status !== 'available' : measured === null;

  return {
    currency,
    today,
    status: insufficient ? 'insufficient_data' : 'available',
    reason: !insufficient ? null : request === null ? profile.reason : input.capacity.reason,
    request:
      request === null ? null : { ...request, targetAmount: moneyString(request.targetAmount) },
    options: request === null ? [] : planOptions(request, measured?.room ?? null, totalCut, input),
    capacity: measured?.dto ?? null,
    cuts,
    totalCutMonthly: moneyString(totalCut),
    cutsWithheld,
    uncategorisedPercent,
    monthsAnalyzed: profile.analyzedMonths.length,
    warnings: planWarnings(measured?.dto ?? null, cutsWithheld, uncategorisedPercent),
    assumptions: planAssumptions(),
    limitations: planLimitations(currency),
  };
}

function resolveRequest(target: SavingsPlanTarget, today: string) {
  const targetDate = target.targetDate ?? addMonths(today, target.months ?? 1);
  return {
    name: target.name,
    targetAmount: toDecimal(target.targetAmount),
    targetDate,
    // Counted like the goal page counts them, so a saved goal shows the same.
    months: target.months ?? monthsRemaining(today, targetDate) ?? 1,
  };
}

function addMonths(today: string, months: number): string {
  return DateTime.fromISO(today, { zone: 'utc' }).plus({ months }).toFormat('yyyy-MM-dd');
}

/* ------------------------------- capacity ------------------------------- */

function measureCapacity(
  input: SavingsPlanInput,
  totalCut: Prisma.Decimal,
  round: Rounding,
): { room: Room; dto: SavingsPlanCapacityDto } | null {
  const { capacity } = input;
  if (capacity.status === 'insufficient_data' || capacity.averageMonthlyExpense === null) {
    return null;
  }

  const incomes = input.monthlyIncomes.map(toDecimal);
  const average = sumDecimals(incomes).dividedBy(incomes.length);
  const variation = variationPercent(incomes, average);
  const lowMonth = variation > ADVISOR_RULES.maxIncomeVariationPercent;
  const income = round.down(lowMonth ? lowerQuartile(incomes) : average);
  const net = income.minus(toDecimal(capacity.averageMonthlyExpense));
  const committed = toDecimal(input.committedMonthly);
  const netAfterCuts = net.plus(totalCut);

  const room: Room = {
    net,
    committed,
    now: round.down(withoutBuffer(net).minus(committed)),
    afterCuts: round.down(withoutBuffer(netAfterCuts).minus(committed)),
    maximum: round.down(netAfterCuts.minus(committed)),
  };
  return {
    room,
    dto: {
      incomeBasis: lowMonth ? 'low_month' : 'average',
      monthlyIncome: moneyString(income),
      averageMonthlyExpense: moneyString(capacity.averageMonthlyExpense),
      netCashFlow: moneyString(net),
      incomeVariationPercent: variation,
      safetyBufferPercent: SAFETY_BUFFER_PERCENT,
      committedMonthly: moneyString(committed),
      availableMonthly: moneyString(positive(room.now)),
      availableAfterCutsMonthly: moneyString(positive(room.afterCuts)),
      monthsAnalyzed: capacity.monthsAnalyzed,
      confidence: capacity.confidence,
    },
  };
}

/** A deficit has no buffer to keep: only a surplus is reduced. */
function withoutBuffer(net: Prisma.Decimal): Prisma.Decimal {
  return net.greaterThan(0) ? net.times(SAFE_RATE) : net;
}

/** Population standard deviation ÷ mean, as in the financial health score. */
function variationPercent(values: Prisma.Decimal[], mean: Prisma.Decimal): number {
  if (mean.lessThanOrEqualTo(0)) return 0;
  const variance = sumDecimals(values.map((value) => value.minus(mean).pow(2))).dividedBy(
    values.length,
  );
  return percentage(variance.sqrt(), mean);
}

/* --------------------------------- cuts --------------------------------- */

function findCuts(
  categories: readonly SpendingProfileCategoryDto[],
  fixedCategoryIds: readonly string[],
  round: Rounding,
): SavingsPlanCutDto[] {
  return categories
    .flatMap((category) => {
      if (category.categoryId === null || fixedCategoryIds.includes(category.categoryId)) return [];
      const capPercent = ADVISOR_RULES.capPercent[category.spendingClass];
      const typical = toDecimal(category.typicalMonthly);
      const flexible = positive(typical.minus(category.recurringMonthly));
      const cap = flexible.times(capPercent).dividedBy(100);
      const floor = positive(typical.minus(category.lowerQuartileMonthly));
      const cut = round.down(Prisma.Decimal.min(cap, floor));
      if (cut.lessThanOrEqualTo(0)) return [];
      return [
        {
          categoryId: category.categoryId,
          categoryName: category.categoryName,
          spendingClass: category.spendingClass,
          typicalMonthly: category.typicalMonthly,
          recurringMonthly: category.recurringMonthly,
          lowerQuartileMonthly: category.lowerQuartileMonthly,
          capPercent,
          cutMonthly: moneyString(cut),
          limitMonthly: moneyString(round.up(typical.minus(cut))),
          limitedBy: cap.lessThanOrEqualTo(floor) ? ('CAP' as const) : ('LOWER_QUARTILE' as const),
          trend: category.trend,
        },
      ];
    })
    .sort(
      (left, right) =>
        toDecimal(right.cutMonthly).comparedTo(left.cutMonthly) ||
        left.categoryName.localeCompare(right.categoryName, 'vi'),
    );
}

function uncategorisedShare(categories: readonly SpendingProfileCategoryDto[]): number {
  const totalOf = (items: readonly SpendingProfileCategoryDto[]) =>
    sumDecimals(
      items.flatMap((item) => item.monthlyTotals.map((month) => toDecimal(month.amount))),
    );
  return percentage(
    totalOf(categories.filter((category) => category.categoryId === null)),
    totalOf(categories),
  );
}

/* -------------------------------- options -------------------------------- */

function planOptions(
  request: { targetAmount: Prisma.Decimal; targetDate: string; months: number },
  room: Room | null,
  totalCut: Prisma.Decimal,
  input: SavingsPlanInput,
): SavingsPlanOptionDto[] {
  const round = roundingFor(input.currency);
  const option = (
    kind: SavingsPlanOptionKind,
    target: Prisma.Decimal,
    months: number,
    targetDate = addMonths(input.today, months),
  ): SavingsPlanOptionDto => {
    const required = round.up(target.dividedBy(months));
    return {
      kind,
      targetAmount: moneyString(target),
      targetDate,
      months,
      requiredMonthly: moneyString(required),
      ...judge(required, room, totalCut, round),
    };
  };

  const requested = option('REQUESTED', request.targetAmount, request.months, request.targetDate);
  if (room === null || requested.result === 'ACHIEVABLE') return [requested];

  const longer = (kind: SavingsPlanOptionKind, monthly: Prisma.Decimal) => {
    if (monthly.lessThanOrEqualTo(0)) return [];
    const months = request.targetAmount.dividedBy(monthly).ceil().toNumber();
    return months > request.months && months <= ADVISOR_RULES.maxAlternativeMonths
      ? [option(kind, request.targetAmount, months)]
      : [];
  };

  const withoutCuts = longer('LONGER_WITHOUT_CUTS', room.now);
  if (requested.result === 'ACHIEVABLE_WITH_CUTS') return [requested, ...withoutCuts];

  const smallerTarget = positive(room.afterCuts).times(request.months);
  return [
    requested,
    // Cuts are only worth offering when they bring the deadline forward.
    ...longer('LONGER_WITH_CUTS', room.afterCuts).filter(
      (withCuts) => withCuts.months !== withoutCuts[0]?.months,
    ),
    ...withoutCuts,
    ...(smallerTarget.greaterThan(0)
      ? [option('SMALLER_TARGET', smallerTarget, request.months, request.targetDate)]
      : []),
  ];
}

function judge(
  required: Prisma.Decimal,
  room: Room | null,
  totalCut: Prisma.Decimal,
  round: Rounding,
): Pick<
  SavingsPlanOptionDto,
  'result' | 'cutNeededMonthly' | 'bufferUsedMonthly' | 'shortfallMonthly'
> {
  const figures = (
    result: SavingsPlanResult | null,
    cutNeeded: Prisma.Decimal,
    bufferUsed = ZERO,
    shortfall = ZERO,
  ) => ({
    result,
    cutNeededMonthly: moneyString(cutNeeded),
    bufferUsedMonthly: moneyString(bufferUsed),
    shortfallMonthly: moneyString(shortfall),
  });

  if (room === null) return figures(null, ZERO);
  if (required.lessThanOrEqualTo(room.now)) return figures('ACHIEVABLE', ZERO);
  if (required.lessThanOrEqualTo(room.afterCuts)) {
    const needed = round.up(required.plus(room.committed).dividedBy(SAFE_RATE).minus(room.net));
    return figures('ACHIEVABLE_WITH_CUTS', Prisma.Decimal.min(needed, totalCut));
  }
  const buffer = room.maximum.minus(room.afterCuts);
  if (required.lessThanOrEqualTo(room.maximum)) {
    return figures('TIGHT', totalCut, Prisma.Decimal.min(required.minus(room.afterCuts), buffer));
  }
  return figures(
    'NOT_REALISTIC',
    totalCut,
    room.maximum.greaterThan(0) ? buffer : ZERO,
    required.minus(room.maximum),
  );
}

/* ------------------------------ explanations ------------------------------ */

function planWarnings(
  capacity: SavingsPlanCapacityDto | null,
  cutsWithheld: SavingsPlanDto['cutsWithheld'],
  uncategorisedPercent: number,
): string[] {
  const warnings: string[] = [];
  if (capacity?.incomeBasis === 'low_month') {
    warnings.push(
      `Thu nhập dao động ${VI_NUMBER.format(capacity.incomeVariationPercent)}% giữa các tháng, nên kế hoạch tính theo một tháng thu nhập thấp thay vì mức trung bình.`,
    );
  }
  if (capacity?.confidence === 'low') {
    warnings.push('Mới có rất ít tháng dữ liệu nên kết quả có độ tin cậy thấp.');
  }
  if (cutsWithheld === 'too_few_months') {
    warnings.push(
      `Cần ít nhất ${MIN_PROFILE_MONTHS} tháng đã kết thúc có giao dịch để gợi ý giảm chi theo danh mục.`,
    );
  }
  if (uncategorisedPercent >= ADVISOR_RULES.uncategorisedNoticePercent) {
    warnings.push(
      `${VI_NUMBER.format(uncategorisedPercent)}% chi tiêu chưa được phân loại` +
        (cutsWithheld === 'uncategorised'
          ? ', nên chưa thể gợi ý giảm chi. Hãy phân loại các giao dịch này trước.'
          : ', nên gợi ý giảm chi có thể thiếu.'),
    );
  }
  return warnings;
}

function planAssumptions(): string[] {
  const { capPercent } = ADVISOR_RULES;
  return [
    `Khả năng tiết kiệm = thu nhập trừ chi tiêu trung bình của các tháng đã kết thúc, giữ lại ${SAFETY_BUFFER_PERCENT}% dự phòng, rồi trừ mức cần góp của các mục tiêu đang có hạn chót.`,
    `Mức giảm tối đa là ${capPercent.discretionary}% với nhóm linh hoạt và ${capPercent.mixed}% với nhóm hỗn hợp, không tính các khoản định kỳ; nhóm thiết yếu và danh mục chưa phân nhóm không bị giảm.`,
    'Không gợi ý chi thấp hơn mức chi thấp đã có thật trong các tháng gần đây của bạn.',
    `Nếu thu nhập dao động trên ${ADVISOR_RULES.maxIncomeVariationPercent}%, kế hoạch dùng một tháng thu nhập thấp thay cho mức trung bình.`,
  ];
}

function planLimitations(currency: string): string[] {
  return [
    'Đây là ước tính từ giao dịch đã ghi nhận, không phải cam kết; chưa tính lãi suất, lạm phát hay khoản chi sắp tới.',
    'Tiền chuyển sang tài khoản không được theo dõi trong ứng dụng có thể đang bị tính là chi tiêu.',
    'Mục tiêu đang có nhưng không đặt hạn chót, hoặc đã quá hạn, chưa được trừ vào khả năng tiết kiệm.',
    `Chỉ tính các khoản bằng ${currency}, không quy đổi tiền tệ.`,
    'Chưa có gì được lưu: bạn tự tạo mục tiêu và ngân sách nếu muốn làm theo.',
  ];
}
