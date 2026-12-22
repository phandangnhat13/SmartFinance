import { useMutation } from '@tanstack/react-query';
import type { SavingsPlanDto } from '@smart-finance/shared-types';
import { Compass, X } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, errorMessage } from '../lib/api';
import type { GoalPrefill, PrefillState } from '../lib/prefill';
import { SavingsPlanCard } from './SavingsPlanCard';
import { ErrorAlert } from './ui';

const MONEY_REGEX = /^(?:0|[1-9]\d{0,14})(?:\.\d{1,2})?$/;
const MAX_MONTHS = 600;

interface PlanRequest {
  name: string;
  targetAmount: string;
  months: number;
  currency: string;
}

interface KeptCategory {
  id: string;
  name: string;
}

/**
 * "Can I afford this by then?" for a goal that does not exist yet. The server
 * judges it; the form keeps nothing and creates nothing.
 */
export function SavingsPlanner({
  currency,
  onCreateGoal,
}: {
  currency: string;
  onCreateGoal: (prefill: GoalPrefill) => void;
}) {
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [months, setMonths] = useState('6');
  const [inputError, setInputError] = useState<string | null>(null);
  const [kept, setKept] = useState<KeptCategory[]>([]);

  const preview = useMutation({
    mutationFn: ({ request, keep }: { request: PlanRequest; keep: KeptCategory[] }) =>
      api.post<SavingsPlanDto>('/savings/plans/preview', {
        targetAmount: request.targetAmount,
        months: request.months,
        currency: request.currency,
        ...(request.name ? { name: request.name } : {}),
        ...(keep.length > 0 ? { fixedCategoryIds: keep.map((item) => item.id) } : {}),
      }),
  });

  function submit() {
    const targetAmount = amount.trim();
    const count = Number(months);
    if (!MONEY_REGEX.test(targetAmount) || Number(targetAmount) <= 0) {
      setInputError('Nhập số tiền lớn hơn 0, tối đa 2 chữ số thập phân');
      return;
    }
    if (!Number.isInteger(count) || count < 1 || count > MAX_MONTHS) {
      setInputError(`Nhập số tháng từ 1 đến ${MAX_MONTHS}`);
      return;
    }
    setInputError(null);
    preview.mutate({
      request: { name: name.trim(), targetAmount, months: count, currency },
      keep: kept,
    });
  }

  /** Recalculates the plan that is on screen, not a half-edited form. */
  function changeKept(next: KeptCategory[]) {
    setKept(next);
    if (preview.variables) preview.mutate({ request: preview.variables.request, keep: next });
  }

  // A plan in another currency would sit under the wrong page filter.
  const plan = preview.data?.currency === currency ? preview.data : null;

  return (
    <section className="card mb-6" aria-label="Lập kế hoạch cho mục tiêu mới">
      <div className="flex items-center gap-2">
        <Compass className="h-4 w-4 text-brand" aria-hidden />
        <h2 className="text-sm font-semibold text-ink">Lập kế hoạch cho mục tiêu mới</h2>
      </div>
      <p className="mt-1 text-xs text-ink-muted">
        Xem số tiền cần góp có vừa sức không, có thể giảm chi ở đâu và nên kéo dài bao lâu.
      </p>

      <form
        className="mt-3 flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
        noValidate
      >
        <label className="flex min-w-44 flex-1 flex-col gap-1 text-sm text-ink-secondary">
          <span>Để làm gì (tuỳ chọn)</span>
          <input
            className="input"
            placeholder="Mua laptop"
            maxLength={80}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label className="flex min-w-40 flex-1 flex-col gap-1 text-sm text-ink-secondary">
          <span>Số tiền cần có ({currency})</span>
          <input
            className="input"
            inputMode="decimal"
            placeholder="20000000"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
          />
        </label>
        <label className="flex w-28 flex-col gap-1 text-sm text-ink-secondary">
          <span>Số tháng</span>
          <input
            className="input"
            inputMode="numeric"
            value={months}
            onChange={(event) => setMonths(event.target.value)}
          />
        </label>
        <button type="submit" className="btn-primary" disabled={preview.isPending}>
          {preview.isPending ? 'Đang tính...' : 'Xem kế hoạch'}
        </button>
      </form>
      {inputError ? (
        <p className="mt-1 text-xs text-expense" role="alert">
          {inputError}
        </p>
      ) : null}
      {preview.error ? (
        <div className="mt-3">
          <ErrorAlert message={errorMessage(preview.error)} />
        </div>
      ) : null}

      {kept.length > 0 ? (
        <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs text-ink-secondary">
          <span>Giữ nguyên:</span>
          {kept.map((item) => (
            <button
              key={item.id}
              type="button"
              className="inline-flex items-center gap-1 rounded-full bg-surface-muted px-2 py-0.5 ring-1 ring-inset ring-line hover:bg-brand-soft"
              onClick={() => changeKept(kept.filter((other) => other.id !== item.id))}
              aria-label={`Cho phép giảm ${item.name}`}
            >
              {item.name}
              <X className="h-3 w-3" aria-hidden />
            </button>
          ))}
        </div>
      ) : null}

      {plan ? (
        <SavingsPlanCard
          plan={plan}
          onCreateGoal={onCreateGoal}
          onCreateBudget={(budgetPrefill) =>
            navigate('/budgets', { state: { budgetPrefill } satisfies PrefillState })
          }
          onKeepCategory={(category) => changeKept([...kept, category])}
        />
      ) : null}
    </section>
  );
}
