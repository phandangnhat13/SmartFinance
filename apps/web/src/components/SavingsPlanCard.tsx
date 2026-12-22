import type {
  SavingsPlanCutDto,
  SavingsPlanDto,
  SavingsPlanOptionDto,
  SavingsPlanOptionKind,
  SavingsPlanResult,
  SpendingClass,
} from '@smart-finance/shared-types';
import { SAVINGS_PLAN_RESULT_LABELS } from '@smart-finance/shared-types';
import { formatDateOnly, formatMoney, formatPercentMagnitude } from '../lib/format';
import { nextMonth } from '../lib/date';
import type { BudgetPrefill, GoalPrefill } from '../lib/prefill';
import { Badge, cn } from './ui';

const RESULT_TONES: Record<SavingsPlanResult, 'emerald' | 'sky' | 'amber' | 'rose'> = {
  ACHIEVABLE: 'emerald',
  ACHIEVABLE_WITH_CUTS: 'sky',
  TIGHT: 'amber',
  NOT_REALISTIC: 'rose',
};

const OPTION_LABELS: Record<SavingsPlanOptionKind, string> = {
  REQUESTED: 'Theo yêu cầu',
  LONGER_WITH_CUTS: 'Lâu hơn, có giảm chi',
  LONGER_WITHOUT_CUTS: 'Lâu hơn, không giảm chi',
  SMALLER_TARGET: 'Giữ hạn, giảm số tiền',
};

const CLASS_LABELS: Record<SpendingClass, string> = {
  essential: 'thiết yếu',
  mixed: 'hỗn hợp',
  discretionary: 'linh hoạt',
  unclassified: 'chưa phân nhóm',
};

function optionNote(option: SavingsPlanOptionDto, currency: string): string | null {
  switch (option.result) {
    case 'ACHIEVABLE':
      return 'Không cần giảm chi, vẫn giữ khoản dự phòng.';
    case 'ACHIEVABLE_WITH_CUTS':
      return `Cần giảm chi khoảng ${formatMoney(option.cutNeededMonthly, currency)}/tháng.`;
    case 'TIGHT':
      return `Giảm hết mức gợi ý mà vẫn phải lấy ${formatMoney(option.bufferUsedMonthly, currency)}/tháng từ dự phòng.`;
    case 'NOT_REALISTIC':
      return `Giảm hết mức gợi ý và dùng cả dự phòng vẫn thiếu ${formatMoney(option.shortfallMonthly, currency)}/tháng.`;
    default:
      return null;
  }
}

function cutReason(cut: SavingsPlanCutDto, currency: string): string {
  const recurring =
    Number(cut.recurringMonthly) > 0
      ? ` (không tính ${formatMoney(cut.recurringMonthly, currency)} định kỳ)`
      : '';
  return cut.limitedBy === 'CAP'
    ? `Nhóm ${CLASS_LABELS[cut.spendingClass]}: tối đa ${cut.capPercent}% mức thường chi${recurring}.`
    : `Dừng ở ${formatMoney(cut.lowerQuartileMonthly, currency)}, mức một tháng chi thấp bạn từng có.`;
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-surface-muted p-3">
      <p className="text-xs text-ink-muted">{label}</p>
      <p className="mt-0.5 text-sm font-semibold text-ink">{value}</p>
    </div>
  );
}

/**
 * One savings plan, exactly as the backend calculated it. The card derives no
 * figure of its own, and its buttons only open a pre-filled form.
 */
export function SavingsPlanCard({
  plan,
  compact = false,
  onCreateGoal,
  onCreateBudget,
  onKeepCategory,
}: {
  plan: SavingsPlanDto;
  /** Single column for the narrow chat window. */
  compact?: boolean;
  onCreateGoal: (prefill: GoalPrefill) => void;
  onCreateBudget: (prefill: BudgetPrefill) => void;
  /** Offered only where the plan can be recalculated without the category. */
  onKeepCategory?: (category: { id: string; name: string }) => void;
}) {
  const { currency, request, capacity } = plan;
  const requested = plan.options[0];
  const money = (value: string) => formatMoney(value, currency);

  return (
    <div
      className="mt-2 min-w-0 rounded-xl border border-line bg-surface p-3"
      data-testid="savings-plan-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 break-words text-sm font-semibold text-ink">
          {request ? (request.name ?? 'Mục tiêu mới') : 'Khoản có thể giảm chi'}
        </p>
        <div className="flex flex-wrap items-center gap-1">
          <Badge tone="slate">Chưa lưu</Badge>
          {requested?.result ? (
            <Badge tone={RESULT_TONES[requested.result]}>
              {SAVINGS_PLAN_RESULT_LABELS[requested.result]}
            </Badge>
          ) : null}
        </div>
      </div>

      {request ? (
        <p className="mt-1 text-xs text-ink-muted">
          {money(request.targetAmount)} trong {request.months} tháng, đến{' '}
          {formatDateOnly(request.targetDate)}
        </p>
      ) : null}

      {requested ? (
        <div className={cn('mt-3 grid gap-2', !compact && 'sm:grid-cols-3')}>
          <Figure label="Cần góp mỗi tháng" value={money(requested.requiredMonthly)} />
          {capacity ? (
            <>
              <Figure label="Khả năng hiện tại" value={money(capacity.availableMonthly)} />
              {plan.cuts.length > 0 ? (
                <Figure
                  label="Nếu giảm chi theo gợi ý"
                  value={money(capacity.availableAfterCutsMonthly)}
                />
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}

      {request && capacity === null ? (
        <p className="mt-2 text-sm text-ink-secondary">
          Chưa đủ dữ liệu thu nhập của các tháng đã kết thúc để đánh giá mức góp này có vừa sức hay
          không.
        </p>
      ) : null}

      {plan.options.length > 0 && request ? (
        <div className="mt-3">
          <p className="section-title">
            {plan.options.length > 1 ? 'So sánh phương án' : 'Phương án'}
          </p>
          <ul
            className={cn('mt-1 grid gap-2', !compact && 'sm:grid-cols-2')}
            aria-label="Các phương án"
          >
            {plan.options.map((option) => (
              <li key={option.kind} className="flex flex-col rounded-xl border border-line p-3">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <p className="text-sm font-medium text-ink">{OPTION_LABELS[option.kind]}</p>
                  {option.result ? (
                    <Badge tone={RESULT_TONES[option.result]}>
                      {SAVINGS_PLAN_RESULT_LABELS[option.result]}
                    </Badge>
                  ) : null}
                </div>
                <p className="mt-1 text-sm text-ink-secondary">
                  {money(option.targetAmount)} trong {option.months} tháng
                </p>
                <p className="text-sm font-semibold text-ink">
                  {money(option.requiredMonthly)}/tháng
                </p>
                {optionNote(option, currency) ? (
                  <p className="mt-1 text-xs text-ink-muted">{optionNote(option, currency)}</p>
                ) : null}
                <button
                  type="button"
                  className="btn-secondary btn-sm mt-2 self-start"
                  onClick={() =>
                    onCreateGoal({
                      name: request.name ?? '',
                      targetAmount: option.targetAmount,
                      targetDate: option.targetDate,
                      currency,
                    })
                  }
                  aria-label={`Tạo mục tiêu: ${OPTION_LABELS[option.kind]}`}
                >
                  Tạo mục tiêu
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {plan.cuts.length > 0 ? (
        <div className="mt-3">
          <p className="section-title">Có thể giảm tối đa {money(plan.totalCutMonthly)}/tháng</p>
          <ul
            className="mt-1 divide-y divide-line rounded-xl border border-line"
            aria-label="Khoản có thể giảm"
          >
            {plan.cuts.map((cut) => (
              <li key={cut.categoryId} className="p-3">
                <div className="flex flex-wrap items-baseline justify-between gap-1">
                  <p className="text-sm font-medium text-ink">{cut.categoryName}</p>
                  <p className="text-sm font-semibold text-ink">−{money(cut.cutMonthly)}</p>
                </div>
                <p className="text-sm text-ink-secondary">
                  Thường chi {money(cut.typicalMonthly)} → giữ ở {money(cut.limitMonthly)}
                </p>
                <p className="mt-0.5 text-xs text-ink-muted">
                  {cutReason(cut, currency)}
                  {cut.trend && cut.trend.changePercent !== null && cut.trend.direction !== 'stable'
                    ? ` 3 tháng gần nhất ${cut.trend.direction === 'up' ? 'tăng' : 'giảm'} ${formatPercentMagnitude(cut.trend.changePercent)}.`
                    : ''}
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    className="btn-secondary btn-sm"
                    onClick={() =>
                      onCreateBudget({
                        categoryId: cut.categoryId,
                        categoryName: cut.categoryName,
                        limitAmount: cut.limitMonthly,
                        currency,
                        month: nextMonth(plan.timezone),
                      })
                    }
                    aria-label={`Đặt ngân sách ${cut.categoryName}`}
                  >
                    Đặt ngân sách
                  </button>
                  {onKeepCategory ? (
                    <button
                      type="button"
                      className="btn-ghost btn-sm"
                      onClick={() => onKeepCategory({ id: cut.categoryId, name: cut.categoryName })}
                      aria-label={`Giữ nguyên ${cut.categoryName}`}
                    >
                      Giữ nguyên khoản này
                    </button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {plan.warnings.length > 0 ? (
        <ul className="mt-3 space-y-1 rounded-lg border border-warning-border bg-warning-soft p-2 text-xs text-warning-strong">
          {plan.warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      ) : null}

      <p className="mt-3 text-xs text-ink-muted">
        Ước tính từ {plan.monthsAnalyzed} tháng đã kết thúc, không phải cam kết. Các nút chỉ mở biểu
        mẫu điền sẵn; bạn tự lưu nếu đồng ý.
      </p>
      <details className="mt-1 text-xs text-ink-secondary">
        <summary className="cursor-pointer font-medium">Cách tính và giới hạn</summary>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          {plan.assumptions.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-ink-muted">
          {plan.limitations.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </details>
    </div>
  );
}
