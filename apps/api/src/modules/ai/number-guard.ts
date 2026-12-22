/**
 * "No invented numbers" check shared by both AI assistants.
 *
 * Every number the model writes is read together with its unit and compared
 * with the figures the backend sent. A bare small integer ("6 tháng", "ưu tiên
 * 1") is a count and needs no source, but the same digits followed by a scale
 * word, a currency or a percent sign are a financial claim and must exist in
 * the backend data: "50" may be a count, "50 triệu" and "50%" never are.
 */

/** Groups of three may be separated by a dot, a comma or a (non-breaking) space. */
const NUMBER = /\d{1,3}(?:[., \u00a0\u202f]\d{3})+(?!\d)(?:[.,]\d{1,2}(?!\d))?|\d+(?:[.,]\d+)?/g;
const GROUPED = /^\d{1,3}(?:[., \u00a0\u202f]\d{3})+(?:[.,](\d{1,2}))?$/;

const SCALES: ReadonlyArray<{ pattern: RegExp; factor: number }> = [
  { pattern: /^\s*(?:tỷ|tỉ|ty|billion)(?!\p{L})/iu, factor: 1_000_000_000 },
  { pattern: /^\s*(?:triệu|trieu|trđ|tr|million)(?!\p{L})/iu, factor: 1_000_000 },
  { pattern: /^\s*(?:nghìn|nghin|ngàn|ngan|thousand|kđ|k)(?!\p{L})/iu, factor: 1_000 },
];
const HALF = /^\s*rưỡi(?!\p{L})/iu;
const PERCENT = /^\s*(?:điểm\s*)?(?:%|phần trăm|phan tram|percent)/iu;
const CURRENCY_AFTER = /^\s*(?:[₫$€£]|(?:đồng|vnđ|vnd|usd|eur|đ)(?!\p{L}))/iu;
/** Any other ISO code ("50 GBP"); upper case only, so ordinary words never match. */
const CURRENCY_CODE_AFTER = /^\s*[A-Z]{3}(?![\p{L}\d])/u;
const CURRENCY_BEFORE = /(?:[₫$€£]|(?<!\p{L})(?:VNĐ|VND|USD|EUR))\s*$/u;
/** An amount written in words cannot be compared with the data, so it never passes. */
const SPELLED_AMOUNT =
  /(?<!\p{L})(?:một|mốt|hai|ba|bốn|tư|năm|lăm|sáu|bảy|tám|chín|mười|mươi|trăm)\s+(?:nghìn|ngàn|triệu|tỷ|tỉ)(?!\p{L})/giu;

const MAX_FREE_COUNT = 120;
const FIRST_FREE_YEAR = 2000;
const LAST_FREE_YEAR = 2100;

/** Backend fields that hold a percentage as a plain number. */
const PERCENT_FIELD = /(?:percent|percentage|rate|weight)$/i;
/** Identifiers are not figures; the digits of a UUID must not become allowed. */
const ID_FIELD = /(?:^id|Id)$/;
const ISO_DATE = /\b\d{4}-\d{2}(?:-\d{2})?(?:T[\d:.]+Z?)?\b/g;

interface NumberToken {
  raw: string;
  kind: 'plain' | 'percent' | 'money';
  /** Possible readings: "2.375" is 2375 in Vietnamese and 2,375 in English. */
  values: number[];
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

function readings(raw: string): number[] {
  const grouped = raw.match(GROUPED);
  if (!grouped) return [Number(raw.replace(',', '.'))];
  const decimals = grouped[1] ?? '';
  const integer = (decimals ? raw.slice(0, -decimals.length - 1) : raw).replace(/\D/g, '');
  const values = [Number(decimals ? `${integer}.${decimals}` : integer)];
  if (/^\d{1,3}[.,]\d{3}$/.test(raw)) values.push(Number(raw.replace(',', '.')));
  return values;
}

function scaleAt(text: string, index: number): { factor: number; end: number } | null {
  const rest = text.slice(index);
  for (const { pattern, factor } of SCALES) {
    const match = rest.match(pattern);
    if (match) return { factor, end: index + match[0].length };
  }
  return null;
}

/** Reads every number in the text with the unit that gives it its meaning. */
function scanNumbers(text: string): NumberToken[] {
  const matches = [...text.matchAll(NUMBER)];
  const tokens: NumberToken[] = [];

  for (let index = 0; index < matches.length; index += 1) {
    const raw = matches[index][0];
    const start = matches[index].index;
    let end = start + raw.length;
    let values = readings(raw);

    let scale = scaleAt(text, end);
    if (scale) {
      values = values.map((value) => value * scale!.factor);
      end = scale.end;
      // "1 tỷ 200 triệu" is one amount, not two.
      for (let next = matches[index + 1]; next; next = matches[index + 1]) {
        if (text.slice(end, next.index).trim() !== '') break;
        const nextScale = scaleAt(text, next.index + next[0].length);
        if (!nextScale || nextScale.factor >= scale.factor) break;
        const parts = readings(next[0]).map((value) => value * nextScale.factor);
        values = values.flatMap((value) => parts.map((part) => value + part));
        end = nextScale.end;
        scale = nextScale;
        index += 1;
      }
      const half = text.slice(end).match(HALF);
      if (half) {
        const extra = scale.factor / 2;
        values = values.map((value) => value + extra);
        end += half[0].length;
      }
      tokens.push({ raw: text.slice(start, end), kind: 'money', values: values.map(round) });
      continue;
    }

    const rest = text.slice(end);
    const kind = PERCENT.test(rest)
      ? 'percent'
      : CURRENCY_AFTER.test(rest) ||
          CURRENCY_CODE_AFTER.test(rest) ||
          CURRENCY_BEFORE.test(text.slice(0, start))
        ? 'money'
        : 'plain';
    tokens.push({ raw, kind, values: values.map(round) });
  }
  return tokens;
}

/** Dates, counts and rankings: harmless without a source, but only when bare. */
function isFreeCount(token: NumberToken): boolean {
  if (token.kind !== 'plain') return false;
  const value = token.values[0];
  if (/^\d{1,3}$/.test(token.raw)) return value <= MAX_FREE_COUNT;
  return /^\d{4}$/.test(token.raw) && value >= FIRST_FREE_YEAR && value <= LAST_FREE_YEAR;
}

/**
 * Every figure found in the backend objects. Amounts and percentages are kept
 * apart ("8" and "8%"), so a month count never justifies a percentage.
 */
export function collectNumbers(...sources: unknown[]): Set<string> {
  const allowed = new Set<string>();
  const addAmount = (value: number) => allowed.add(String(round(Math.abs(value))));
  const addPercent = (value: number) => {
    const size = Math.abs(value);
    // Showing 15.63% as 15.6% or 16% is rounding, not invention.
    [round(size), Number(size.toFixed(1)), Math.round(size)].forEach((item) =>
      allowed.add(`${item}%`),
    );
  };

  const walk = (value: unknown, field: string): void => {
    if (value === null || value === undefined || ID_FIELD.test(field)) return;
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) return;
      if (PERCENT_FIELD.test(field)) addPercent(value);
      else addAmount(value);
      return;
    }
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
        addAmount(Number(trimmed));
        return;
      }
      scanNumbers(trimmed.normalize('NFC').replace(ISO_DATE, ' ')).forEach((token) =>
        token.values.forEach(token.kind === 'percent' ? addPercent : addAmount),
      );
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((item) => walk(item, field));
      return;
    }
    if (typeof value === 'object') {
      Object.entries(value).forEach(([key, item]) => walk(item, key));
    }
  };
  sources.forEach((source) => walk(source, ''));
  return allowed;
}

/**
 * Figures written by the model that the backend never sent. A non-empty result
 * means the model invented a value, so the response is discarded and the
 * deterministic fallback is used instead.
 */
export function findInventedNumbers(text: string, allowed: Set<string>): string[] {
  const normalized = text.normalize('NFC');
  const invented = scanNumbers(normalized)
    .filter((token) => !isFreeCount(token))
    .filter((token) => {
      const suffix = token.kind === 'percent' ? '%' : '';
      return !token.values.some((value) => allowed.has(`${value}${suffix}`));
    })
    .map((token) => token.raw);
  return [...invented, ...(normalized.match(SPELLED_AMOUNT) ?? [])];
}
