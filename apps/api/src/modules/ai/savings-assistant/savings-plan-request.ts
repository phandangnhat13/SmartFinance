import type { SpendingProfileCategoryDto } from '@smart-finance/shared-types';
import {
  extractAmounts,
  extractDate,
  extractDurationMonths,
  formatPlainAmount,
  interpretScenario,
  normalizeText,
  type NewGoalReading,
  type ScenarioGoalOption,
} from './savings-intent';

/**
 * Reads what the user wants from the savings advisor.
 *
 * A plan starts from the user's own numbers, so they are read by rules and
 * repeated back before anything is calculated. The state lives only in the
 * conversation: every turn is read again from the user's messages.
 */

export interface PlanTurn {
  kind: 'ask_deadline' | 'confirm' | 'confirmed';
  reading: NewGoalReading;
}

interface PendingPlan {
  reading: NewGoalReading;
  confirmed: boolean;
}

const YES = '(?:đúng(?: rồi| vậy)?|phải rồi|chính xác|chuẩn|đồng ý|vâng|ừ|ok|oke|okay|xác nhận)';
const POLITE = '(?: ạ| nhé| nha| bạn)?';
const YES_THEN = `^${YES}${POLITE} ?(?:,|$)`;
const ONLY_YES = `^${YES}${POLITE}(?:,? lập kế hoạch(?: đi| nhé| giúp tôi)?)? ?[.!]?$`;
/** Longer messages say something new instead of correcting one figure. */
const MAX_CORRECTION_LENGTH = 40;

/**
 * Accents decide whenever the user typed any: "dừng" (stop) and "đúng" (right)
 * are the same letters without them.
 */
function matches(pattern: string, message: string): boolean {
  const accented = message.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
  const plain = normalizeText(message);
  return accented === plain
    ? new RegExp(normalizeText(pattern)).test(plain)
    : new RegExp(pattern).test(accented);
}

function hasDeadline(reading: NewGoalReading): boolean {
  return reading.months !== null || reading.targetDate !== null;
}

/** "15 triệu thôi", "8 tháng thì sao?", "trước 30/06/2027": one changed figure. */
function correctReading(
  reading: NewGoalReading,
  message: string,
  today: string,
): NewGoalReading | null {
  if (message.length > MAX_CORRECTION_LENGTH) return null;
  const text = normalizeText(message).replace(/^(?:con|the|vay|neu|thu|trong)\s+/, '');
  if (/\b(?:gop|moi thang|hang thang)\b/.test(text)) return null;

  const amounts = extractAmounts(message);
  const months = extractDurationMonths(`trong ${text}`);
  const targetDate = months === null ? extractDate(message, today) : null;
  if (amounts.length !== 1 && months === null && targetDate === null) return null;
  return {
    ...reading,
    ...(amounts.length === 1 ? { targetAmount: amounts[0] } : {}),
    ...(months !== null || targetDate !== null ? { months, targetDate } : {}),
  };
}

function nextPending(
  pending: PendingPlan | null,
  message: string,
  goals: ScenarioGoalOption[],
  today: string,
): PendingPlan | null {
  const own = interpretScenario(message, goals, today).newGoal;
  if (own) {
    return {
      reading: { ...own, name: own.name ?? pending?.reading.name ?? null },
      confirmed: matches(YES_THEN, message),
    };
  }
  if (!pending) return null;
  if (matches(ONLY_YES, message)) {
    // A second yes has nothing left to confirm.
    return pending.confirmed
      ? null
      : { reading: pending.reading, confirmed: hasDeadline(pending.reading) };
  }
  const corrected = correctReading(pending.reading, message, today);
  return corrected && { reading: corrected, confirmed: pending.confirmed };
}

/** Null when the message is not about planning a new goal. */
export function readPlanTurn(
  message: string,
  history: ReadonlyArray<{ role: 'user' | 'assistant'; content: string }>,
  goals: ScenarioGoalOption[],
  today: string,
): PlanTurn | null {
  const pending = [...history.filter((item) => item.role === 'user'), { content: message }].reduce(
    (state: PendingPlan | null, item) => nextPending(state, item.content, goals, today),
    null,
  );
  if (!pending) return null;
  const { reading } = pending;
  if (!hasDeadline(reading)) return { kind: 'ask_deadline', reading };
  return { kind: pending.confirmed ? 'confirmed' : 'confirm', reading };
}

/** The sentence behind the "yes" button. `readPlanTurn` reads it back unchanged. */
export function confirmationMessage(reading: NewGoalReading, currency: string): string {
  const deadline =
    reading.targetDate !== null
      ? `trước ${reading.targetDate.split('-').reverse().join('/')}`
      : `trong ${reading.months} tháng`;
  const unit = currency === 'VND' ? '₫' : currency;
  return (
    `Đúng, lập kế hoạch có ${formatPlainAmount(reading.targetAmount)} ${unit} ${deadline}` +
    (reading.name === null ? '' : ` cho ${reading.name}`)
  );
}

export function asksToSpendLess(message: string): boolean {
  return /\b(?:cat giam|giam (?:bot |bot cac khoan )?chi|chi (?:tieu )?it|tieu (?:pha )?it|bot (?:chi|tieu)|giam tieu|chi (?:tieu )?qua|qua tay|chi (?:tieu )?nhieu|tieu nhieu|lang phi|that lung)\b/.test(
    normalizeText(message),
  );
}

/** "Why …?", except about a goal, whose name may contain a category. */
export function asksWhy(message: string): boolean {
  const text = normalizeText(message);
  return /\b(?:tai sao|vi sao|sao lai|giai thich)\b/.test(text) && !/\bmuc tieu\b/.test(text);
}

/** The category of the user's own profile that a "why this one?" question names. */
export function spendingCategoryAsked<
  T extends Pick<SpendingProfileCategoryDto, 'categoryId' | 'categoryName' | 'categorySlug'>,
>(message: string, categories: readonly T[]): T | null {
  if (!asksWhy(message)) return null;
  const words = ` ${normalizeText(message).replace(/[^a-z0-9]+/g, ' ')} `;
  return (
    categories
      // "Khác" (other) is an everyday word, not a sign that the category is meant.
      .filter((item) => item.categoryId !== null && item.categorySlug !== 'other')
      .find((item) =>
        item.categoryName.split('/').some((part) => {
          const name = normalizeText(part)
            .replace(/[^a-z0-9]+/g, ' ')
            .trim();
          return name !== '' && words.includes(` ${name} `);
        }),
      ) ?? null
  );
}

/** Answered by the financial analyst, which owns the health score. */
export function asksAboutFinancialHealth(message: string): boolean {
  return /\bsuc khoe tai chinh\b|\bdiem (?:suc khoe|tai chinh)\b|\btai chinh\b.*\b(?:on|khoe|tot|lanh manh)\b/.test(
    normalizeText(message),
  );
}
