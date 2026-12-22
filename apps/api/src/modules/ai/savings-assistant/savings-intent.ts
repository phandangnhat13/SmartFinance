import type { SimulationScenario } from '@smart-finance/shared-types';
import { foldText } from '../../../common/utils/text';
import { MAX_PLAN_MONTHS } from '../../savings/savings-advisor';

/**
 * Deterministic Vietnamese scenario parser (M2e phase 3).
 *
 * The LLM is never asked to interpret the user's numbers: the backend parses
 * the message with plain rules, validates the result, and only then calls the
 * existing M2d simulation service. Anything the parser cannot pin down becomes
 * a clarification question instead of a guess.
 */

export interface ScenarioGoalOption {
  id: string;
  name: string;
  status: string;
}

/** A goal that does not exist yet, as read from one sentence. */
export interface NewGoalReading {
  targetAmount: number;
  months: number | null;
  /** YYYY-MM-DD; only set when the user named a date instead of a duration. */
  targetDate: string | null;
  name: string | null;
}

export interface ScenarioInterpretation {
  scenario: SimulationScenario | null;
  goalId: string | null;
  goalName: string | null;
  monthlyAmount: string | null;
  targetAmount: string | null;
  targetDate: string | null;
  budget: string | null;
  confidence: 'high' | 'medium' | 'low';
  /** Question to ask when a field is missing or ambiguous. */
  clarification: string | null;
  /** True when the message looks like a scenario but could not be parsed. */
  looksLikeScenario: boolean;
  /** Set when the amount is the total of a new goal, which has no scenario. */
  newGoal: NewGoalReading | null;
}

const EMPTY: ScenarioInterpretation = {
  scenario: null,
  goalId: null,
  goalName: null,
  monthlyAmount: null,
  targetAmount: null,
  targetDate: null,
  budget: null,
  confidence: 'low',
  clarification: null,
  looksLikeScenario: false,
  newGoal: null,
};

/** Name used by both assistants for the shared accent-folding helper. */
export const normalizeText = foldText;

/** Money candidates in a Vietnamese sentence, in the order they appear. */
export function extractAmounts(message: string): number[] {
  const text = normalizeText(message);
  const amounts: number[] = [];
  const push = (value: number) => {
    if (Number.isFinite(value) && value > 0 && value <= 999_999_999_999_999) {
      amounts.push(Math.round(value * 100) / 100);
    }
  };

  // Scale words first, so "3 triệu" is not also read as the bare number 3.
  const scaled = /(\d+(?:[.,]\d+)?)\s*(trieu|tr|million|nghin|ngan|k)\b/g;
  let match: RegExpExecArray | null;
  while ((match = scaled.exec(text)) !== null) {
    const unit = match[2];
    const base = Number(match[1].replace(',', '.'));
    const multiplier = ['trieu', 'tr', 'million'].includes(unit) ? 1_000_000 : 1_000;
    push(base * multiplier);
  }

  // Explicit currency amounts with thousands separators: 2.000.000đ, 15.000.000 VND.
  // The suffix is optional because "thành 15.000.000" is a common way to write it.
  const grouped = /(?<![\d.])(\d{1,3}(?:[.,]\d{3})+)(?![.,]\d)/g;
  while ((match = grouped.exec(text)) !== null) {
    push(Number(match[1].replace(/[.,]/g, '')));
  }

  const suffixed = /\b(\d{4,})(?:\s*(?:d|vnd|dong|₫))\b/g;
  while ((match = suffixed.exec(text)) !== null) {
    push(Number(match[1]));
  }

  // Bare large numbers ("góp 2000000") are treated as an amount.
  const bare = /\b(\d{5,})\b/g;
  while ((match = bare.exec(text)) !== null) {
    push(Number(match[1]));
  }

  // De-duplicate while keeping the first occurrence order.
  return amounts.filter((value, index) => amounts.indexOf(value) === index);
}

/** One date from the message as YYYY-MM-DD, or null when absent/invalid. */
export function extractDate(message: string, today: string): string | null {
  const iso = message.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
  if (iso) {
    const candidate = `${iso[1]}-${iso[2]}-${iso[3]}`;
    return isValidDate(candidate) ? candidate : null;
  }
  const dayFirst = message.match(/\b(\d{1,2})[/-](\d{1,2})[/-](20\d{2})\b/);
  if (dayFirst) {
    const candidate = `${dayFirst[3]}-${dayFirst[2].padStart(2, '0')}-${dayFirst[1].padStart(2, '0')}`;
    return isValidDate(candidate) && candidate > today ? candidate : null;
  }
  return null;
}

function isValidDate(value: string): boolean {
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

const NUMBER_WORDS: Record<string, number> = {
  mot: 1,
  hai: 2,
  ba: 3,
  bon: 4,
  nam: 5,
  sau: 6,
  bay: 7,
  tam: 8,
  chin: 9,
  muoi: 10,
};

/**
 * Length of a plan in months ("trong 6 tháng", "sau 1 năm rưỡi", "6 tháng nữa"),
 * or null. A look back ("trong 6 tháng qua") is history, not a plan.
 */
export function extractDurationMonths(message: string): number | null {
  const text = normalizeText(message);
  const quantity = `(\\d+(?:[.,]\\d+)?|nua|${Object.keys(NUMBER_WORDS).join('|')})`;
  const unit = '(thang|nam)\\b( ruoi\\b)?';
  const history = '(?! (?:qua|gan day|gan nhat|vua roi|vua qua|truoc)\\b)';
  const match =
    text.match(new RegExp(`\\b(?:trong|sau)(?: vong| khoang)? ${quantity} ?${unit}${history}`)) ??
    text.match(new RegExp(`\\b${quantity} ?${unit} nua\\b`));
  if (!match) return null;

  const [, amount, period, half] = match;
  const base = amount === 'nua' ? 0.5 : (NUMBER_WORDS[amount] ?? Number(amount.replace(',', '.')));
  const months = Math.round((base + (half ? 0.5 : 0)) * (period === 'nam' ? 12 : 1));
  return months >= 1 && months <= MAX_PLAN_MONTHS ? months : null;
}

/** True when the amount in the text is stated per month, not as a total. */
function statesMonthlyAmount(text: string): boolean {
  // "3 triệu mỗi tháng", "2.000.000đ/tháng", "500k 1 tháng".
  if (/(?:\d|trieu|tr|nghin|ngan|k|d|vnd|dong)\s*(?:\/|moi |hang |mot |1 )\s*thang\b/.test(text)) {
    return true;
  }
  // "Mỗi tháng tôi góp 2 triệu" does, "bao nhiêu mỗi tháng để có 20 triệu" does not.
  return /(?:\b(?:moi|hang) |\/\s*)thang\b/.test(text) && !/bao nhieu/.test(text);
}

/** Best matching goal by name; falls back to the only active goal. */
export function matchGoal(
  message: string,
  goals: ScenarioGoalOption[],
): { goal: ScenarioGoalOption | null; byName: boolean } {
  const text = normalizeText(message);
  const active = goals.filter((goal) => goal.status === 'ACTIVE');
  const candidates = active.length > 0 ? active : goals;
  const byName = [...candidates]
    .filter((goal) => normalizeText(goal.name).length >= 3)
    .filter((goal) => text.includes(normalizeText(goal.name)))
    .sort((left, right) => right.name.length - left.name.length);
  if (byName.length > 0) return { goal: byName[0], byName: true };
  if (active.length === 1) return { goal: active[0], byName: false };
  return { goal: null, byName: false };
}

export function formatPlainAmount(amount: number): string {
  return new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 }).format(amount);
}

const PURPOSE_VERB =
  /(?<!\p{L})(?:mua|sắm|sam|đi|di|du lịch|du lich|xây|xay|sửa|sua|cưới|cuoi|học|hoc|đặt cọc|dat coc)\s+\p{L}/iu;
const PURPOSE_FOR = /(?<!\p{L})cho\s+(?!(?:tôi|toi|mình|minh|em)(?!\p{L}))(?=\p{L})/iu;
/** Where the purpose ends and the amount, deadline or next clause begins. */
const PURPOSE_END =
  /\s+(?:trong|trước|truoc|sau|vào|vao|với|voi|hết|het|khoảng|khoang|giá|gia(?! đình| dinh)|thì|thi|là|nhưng|nhung|nên|cần|bao)(?!\p{L})|\s*\d|[,.;:?!()“”"]/iu;
const MAX_PURPOSE_LENGTH = 80;

/** What the money is for, in the user's own words: "Mua laptop", or null. */
export function extractPurpose(message: string): string | null {
  const text = message.normalize('NFC').replace(/\s+/g, ' ').trim();
  const verb = text.match(PURPOSE_VERB);
  const recipient = text.match(PURPOSE_FOR);
  const start = verb
    ? verb.index!
    : recipient
      ? recipient.index! + recipient[0].length
      : text.length;
  const rest = text.slice(start);
  const end = rest.search(PURPOSE_END);
  const purpose = (end === -1 ? rest : rest.slice(0, end)).trim();
  if (purpose.length < 3 || purpose.length > MAX_PURPOSE_LENGTH) return null;
  return purpose[0].toUpperCase() + purpose.slice(1);
}

function newGoalClarification(
  amount: number,
  duration: number | null,
  date: string | null,
): string {
  const end =
    duration !== null
      ? ` trong ${duration} tháng`
      : date !== null
        ? ` trước ngày ${date.split('-').reverse().join('/')}`
        : '';
  return (
    `Mình hiểu ${formatPlainAmount(amount)}${end} là tổng số tiền của một mục tiêu mới, ` +
    'nên mình không gán vào mục tiêu đang có. Bạn hãy dùng phần Lập kế hoạch cho mục tiêu mới, hoặc hỏi câu này trong ' +
    'khung chat tiết kiệm, để xem mức góp cần thiết. Nếu đây là mức góp hằng tháng, bạn hãy hỏi lại, ví dụ: “Nếu góp 2.000.000 ₫ mỗi tháng thì sao?”.'
  );
}

export function interpretScenario(
  message: string,
  goals: ScenarioGoalOption[],
  today: string,
): ScenarioInterpretation {
  const text = normalizeText(message);
  const amounts = extractAmounts(message);
  const amount = amounts[0] ?? null;
  const date = extractDate(message, today);
  const { goal, byName } = matchGoal(message, goals);

  const wantsTarget =
    /(doi|tang|giam|dat|chinh)\s+(muc tieu|muc tieu moi)|muc tieu\s+(moi|thanh|len)/.test(text);
  // Word boundaries matter here: "tháng" normalises to "thang", which would
  // otherwise match "han" and turn every monthly question into a deadline one.
  const wantsDeadline = /\b(han|deadline|ngay dich|gia han|doi han|tre han)\b/.test(text);
  const wantsBudget = /(ngan sach|tong so tien|phan bo|chia deu|tong gop)/.test(text);
  const wantsMonthly = /(moi thang|hang thang|\/thang|\bgop\b|tiet kiem|de danh|danh ra)/.test(
    text,
  );
  // "Liệu" only hints at a scenario next to an amount: alone it opens an advice
  // question, and it is also the second half of "dữ liệu".
  const looksLikeScenario =
    /(neu|gia su|thu xem|mo phong|thi sao)/.test(text) || (amount !== null && /lieu/.test(text));
  const asksForAdvice =
    /(bao nhieu|lam sao|lam the nao|lam gi|cach nao|the nao|co nen|toi nen|vi sao|tai sao|co the|goi y|hop ly)/.test(
      text,
    );

  const duration = extractDurationMonths(message);
  const changesExistingGoal =
    /(doi|tang|giam|chinh|sua)\s+muc tieu|muc tieu\s+(thanh|len|xuong)/.test(text);
  const statesTotal =
    amount !== null &&
    !changesExistingGoal &&
    !wantsDeadline &&
    !wantsBudget &&
    !statesMonthlyAmount(text);
  const hasPlanEnd = duration !== null || (date !== null && /\b(truoc|den|vao)\b/.test(text));
  const namesPurpose =
    /\b(muon|can|du dinh|dinh(?! ky)|ke hoach)\b.*\b(tiet kiem|de danh|mua|tich luy|gom)\b|\bde (mua|sam|di|xay|sua|cuoi|hoc|dat coc)\b/.test(
      text,
    );

  const base = {
    ...EMPTY,
    goalId: goal?.id ?? null,
    goalName: goal?.name ?? null,
    looksLikeScenario,
  };

  const needGoalClarification = (): ScenarioInterpretation => ({
    ...base,
    clarification: `Bạn muốn mô phỏng cho mục tiêu nào? Hiện có: ${
      goals.map((item) => item.name).join(', ') || 'chưa có mục tiêu nào'
    }.`,
  });

  // An amount over a period, or for a purpose, is the total of a plan. Reading it
  // as a monthly contribution to whichever goal happens to exist would simulate
  // something the user never said.
  if (statesTotal && !byName && (hasPlanEnd || namesPurpose)) {
    return {
      ...EMPTY,
      looksLikeScenario: true,
      clarification: newGoalClarification(amount, duration, date),
      newGoal: {
        targetAmount: amount,
        months: duration,
        targetDate: duration === null ? date : null,
        name: extractPurpose(message),
      },
    };
  }
  if (statesTotal && byName && duration !== null) {
    return {
      ...base,
      looksLikeScenario: true,
      clarification:
        `${formatPlainAmount(amount)} trong ${duration} tháng là tổng số tiền bạn muốn có, hay mức góp mỗi tháng ` +
        `cho mục tiêu ${goal?.name}? Nếu là mức góp, bạn hãy nói rõ “mỗi tháng”.`,
    };
  }

  if (wantsTarget && amount !== null) {
    if (!goal) return needGoalClarification();
    return {
      ...base,
      scenario: 'TARGET_AMOUNT',
      targetAmount: String(amount),
      confidence: byName ? 'high' : 'medium',
    };
  }

  if (wantsDeadline && date) {
    if (!goal) return needGoalClarification();
    return {
      ...base,
      scenario: 'DEADLINE',
      targetDate: date,
      confidence: byName ? 'high' : 'medium',
    };
  }
  if (wantsDeadline && !date) {
    return {
      ...base,
      clarification: 'Bạn muốn dời ngày đích sang ngày nào? Ví dụ: 30/06/2027.',
      looksLikeScenario: true,
    };
  }

  if (wantsBudget && amount !== null) {
    return { ...base, scenario: 'MULTI_GOAL_BUDGET', budget: String(amount), confidence: 'high' };
  }

  // "Tôi có 5 triệu thì nên làm gì?" mentions an amount but asks for advice.
  const onlyAsksForAdvice =
    asksForAdvice && !looksLikeScenario && !statesMonthlyAmount(text) && !/\bgop\b/.test(text);
  if (
    amount !== null &&
    !onlyAsksForAdvice &&
    (wantsMonthly || looksLikeScenario || amounts.length === 1)
  ) {
    if (!goal) return needGoalClarification();
    return {
      ...base,
      scenario: 'MONTHLY_AMOUNT',
      monthlyAmount: String(amount),
      confidence: byName && wantsMonthly ? 'high' : 'medium',
    };
  }

  if (amount === null) {
    const scenarioHint =
      looksLikeScenario || wantsMonthly || wantsDeadline || wantsBudget || wantsTarget;
    return {
      ...base,
      // "Tôi nên tiết kiệm bao nhiêu mỗi tháng?" asks for an answer; asking the
      // user for an amount in return would be backwards.
      looksLikeScenario: looksLikeScenario || wantsDeadline || (scenarioHint && !asksForAdvice),
      clarification: scenarioHint
        ? 'Mình chưa thấy số tiền hoặc ngày cụ thể. Bạn thử nói rõ hơn, ví dụ: “Nếu góp 2.000.000 ₫ mỗi tháng cho mục tiêu Du lịch thì sao?”'
        : null,
    };
  }

  return {
    ...base,
    clarification:
      'Bạn muốn mô phỏng điều gì? Ví dụ: góp thêm mỗi tháng, dời ngày đích, hoặc đổi số tiền mục tiêu.',
  };
}
