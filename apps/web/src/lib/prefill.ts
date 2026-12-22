import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

/**
 * Lets a suggestion open the goal or budget form with its figures filled in.
 * The values travel in the navigation state, never in the URL, and nothing is
 * saved until the user submits the form.
 */
export interface GoalPrefill {
  name: string;
  targetAmount: string;
  targetDate: string;
  currency: string;
}

export interface BudgetPrefill {
  categoryId: string;
  categoryName: string;
  limitAmount: string;
  currency: string;
  /** YYYY-MM the budget is for. */
  month: string;
}

export interface PrefillState {
  goalPrefill?: GoalPrefill;
  budgetPrefill?: BudgetPrefill;
}

/** Hands over the values once, then forgets them so a reload stays clean. */
export function useNavigationPrefill<K extends keyof PrefillState>(
  key: K,
  open: (prefill: NonNullable<PrefillState[K]>) => void,
): void {
  const { pathname, search, state } = useLocation();
  const navigate = useNavigate();
  const prefill = (state as PrefillState | null)?.[key];
  const openRef = useRef(open);
  openRef.current = open;

  useEffect(() => {
    if (!prefill) return;
    openRef.current(prefill);
    navigate({ pathname, search }, { replace: true, state: null });
  }, [prefill, navigate, pathname, search]);
}
