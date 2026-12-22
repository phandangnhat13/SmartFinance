/**
 * Deterministic demo transactions: several completed months plus the current
 * month up to today.
 *
 * Forecasting, the savings capacity and the health score all read completed
 * months only, so a demo user needs a real history. Amounts come from fixed
 * tables, never from a random source: the same date gives the same data.
 */

/** Completed months before the current one. */
export const DEMO_HISTORY_MONTHS = 7;
export const DEMO_CASH_OPENING = 3_000_000;
export const DEMO_BANK_OPENING = 20_000_000;

/** The demo user lives in Asia/Ho_Chi_Minh, which has no daylight saving time. */
const UTC_OFFSET_HOURS = 7;
/** Late morning local time, safely inside the calendar day in UTC as well. */
const LOCAL_HOUR = 11;

export interface DemoTransaction {
  account: 'bank' | 'cash';
  slug: string;
  type: 'INCOME' | 'EXPENSE';
  amount: number;
  description: string;
  occurredAt: Date;
}

export interface DemoContribution {
  amount: number;
  note: string;
  contributedAt: Date;
}

export interface DemoData {
  /** UTC midnight of the first and last day of the current local month. */
  currentMonthStart: Date;
  currentMonthEnd: Date;
  /** UTC midnight of the first day of the oldest demo month. */
  historyStart: Date;
  transactions: DemoTransaction[];
  contributions: DemoContribution[];
}

interface Template extends Omit<DemoTransaction, 'occurredAt'> {
  /** Day of the month, at most 28 so it exists in every month. */
  day: number;
}

/** Same day, same amount every month: what a recurring payment looks like. */
const RECURRING: Template[] = [
  expense(2, 'housing', 6_000_000, 'Tiền thuê nhà'),
  expense(5, 'housing', 250_000, 'Cước internet'),
  expense(10, 'entertainment', 59_000, 'Gói nghe nhạc'),
  expense(12, 'education', 500_000, 'Học phí tiếng Anh'),
];

/** Everyday spending, scaled per month by `LIFESTYLE`. */
const VARIABLE: Template[] = [
  expense(3, 'food', 420_000, 'Đi chợ đầu tuần'),
  expense(4, 'transport', 120_000, 'Đổ xăng xe máy'),
  expense(6, 'food', 95_000, 'Ăn sáng và cà phê', 'cash'),
  expense(9, 'food', 310_000, 'Ăn tối với bạn'),
  expense(11, 'food', 460_000, 'Đi siêu thị'),
  expense(14, 'shopping', 450_000, 'Mua quần áo'),
  expense(16, 'entertainment', 180_000, 'Vé xem phim'),
  expense(18, 'food', 430_000, 'Đi chợ giữa tháng'),
  expense(19, 'transport', 120_000, 'Đổ xăng xe máy'),
  expense(21, 'health', 160_000, 'Mua thuốc'),
  expense(23, 'food', 105_000, 'Ăn trưa văn phòng', 'cash'),
  expense(25, 'food', 440_000, 'Đi chợ cuối tháng'),
  expense(27, 'shopping', 280_000, 'Đồ dùng gia đình'),
];

/** Per month, oldest first; the last entry is the current month. */
const LIFESTYLE = [1, 1.04, 0.95, 1.08, 1.1, 1.18, 1.27, 1.2];

/** Irregular items, keyed by how many months ago they happened. */
const ONE_OFF: Record<number, Template[]> = {
  5: [
    {
      day: 20,
      account: 'bank',
      slug: 'income_other',
      type: 'INCOME',
      amount: 3_000_000,
      description: 'Thu nhập làm thêm',
    },
  ],
  3: [expense(17, 'transport', 2_400_000, 'Sửa xe máy')],
  1: [expense(15, 'health', 1_350_000, 'Khám răng')],
};

const SALARY = 25_000_000;
const MONTHLY_CONTRIBUTION = 1_500_000;

function expense(
  day: number,
  slug: string,
  amount: number,
  description: string,
  account: 'bank' | 'cash' = 'bank',
): Template {
  return { day, account, slug, type: 'EXPENSE', amount, description };
}

export function buildDemoData(now: Date): DemoData {
  const local = new Date(now.getTime() + UTC_OFFSET_HOURS * 3_600_000);
  const year = local.getUTCFullYear();
  const month = local.getUTCMonth();
  const at = (monthsAgo: number, day: number) =>
    new Date(Date.UTC(year, month - monthsAgo, day, LOCAL_HOUR - UTC_OFFSET_HOURS));

  const transactions: DemoTransaction[] = [];
  const contributions: DemoContribution[] = [];

  for (let monthsAgo = DEMO_HISTORY_MONTHS; monthsAgo >= 0; monthsAgo -= 1) {
    const factor = LIFESTYLE[DEMO_HISTORY_MONTHS - monthsAgo];
    const period = at(monthsAgo, 1);
    const label = `${String(period.getUTCMonth() + 1).padStart(2, '0')}/${period.getUTCFullYear()}`;
    const templates: Template[] = [
      {
        day: 1,
        account: 'bank',
        slug: 'salary',
        type: 'INCOME',
        amount: SALARY,
        description: `Lương tháng ${label}`,
      },
      ...RECURRING,
      ...VARIABLE.map((item) => ({
        ...item,
        amount: Math.round((item.amount * factor) / 1_000) * 1_000,
      })),
      ...(ONE_OFF[monthsAgo] ?? []),
    ];
    templates
      .sort((left, right) => left.day - right.day)
      .forEach(({ day, ...item }) =>
        transactions.push({ ...item, occurredAt: at(monthsAgo, day) }),
      );
    contributions.push({
      amount: MONTHLY_CONTRIBUTION,
      note: `Góp tháng ${label}`,
      contributedAt: at(monthsAgo, 5),
    });
  }

  return {
    currentMonthStart: new Date(Date.UTC(year, month, 1)),
    currentMonthEnd: new Date(Date.UTC(year, month + 1, 0)),
    historyStart: new Date(Date.UTC(year, month - DEMO_HISTORY_MONTHS, 1)),
    // Nothing is recorded before it happens.
    transactions: transactions.filter((item) => item.occurredAt <= now),
    contributions: contributions.filter((item) => item.contributedAt <= now),
  };
}
