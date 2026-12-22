import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BudgetProgressDto, CategoryDto } from '@smart-finance/shared-types';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { currentMonthRange } from '../lib/date';
import type { BudgetPrefill, PrefillState } from '../lib/prefill';
import { BudgetsPage } from './BudgetsPage';

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'user-1', timezone: 'Asia/Ho_Chi_Minh', defaultCurrency: 'VND' },
    loading: false,
    login: vi.fn(),
    register: vi.fn(),
    logout: vi.fn(),
    refresh: vi.fn(),
  }),
}));

function makeBudget(overrides: Partial<BudgetProgressDto> = {}): BudgetProgressDto {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Ngân sách ăn uống',
    categoryId: '22222222-2222-4222-8222-222222222222',
    categoryName: 'Ăn uống',
    currency: 'VND',
    periodStart: '2026-10-01',
    periodEnd: '2026-10-31',
    limitAmount: '5000000.00',
    spent: '5500000.00',
    remaining: '-500000.00',
    percentage: 110,
    status: 'EXCEEDED',
    alerts: [
      { threshold: 80, message: 'Bạn đã dùng 80% hạn mức.' },
      { threshold: 100, message: 'Bạn đã vượt hạn mức chi tiêu.' },
    ],
    ...overrides,
  };
}

const EXCEEDED = makeBudget();
const WARNING = makeBudget({
  id: '33333333-3333-4333-8333-333333333333',
  name: 'Ngân sách đi lại',
  categoryName: 'Đi lại',
  limitAmount: '2000000.00',
  spent: '1700000.00',
  remaining: '300000.00',
  percentage: 85,
  status: 'WARNING',
  alerts: [{ threshold: 80, message: 'Bạn đã dùng 80% hạn mức.' }],
});
const OK = makeBudget({
  id: '44444444-4444-4444-8444-444444444444',
  name: 'Ngân sách mua sắm',
  categoryName: 'Mua sắm',
  limitAmount: '3000000.00',
  spent: '1000000.00',
  remaining: '2000000.00',
  percentage: 33,
  status: 'OK',
  alerts: [],
});

const CATEGORY: CategoryDto = {
  id: '22222222-2222-4222-8222-222222222222',
  name: 'Ăn uống',
  slug: 'food',
  type: 'EXPENSE',
  isSystem: true,
  isArchived: false,
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function installFetch(items: BudgetProgressDto[]) {
  const calls: Array<{ method: string; body?: unknown }> = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push({ method, ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) });
      if (method === 'POST') return json({}, 201);
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : (input as Request).url;
      if (url.includes('/budgets?')) return json({ items });
      if (url.includes('/categories?')) return json({ items: [CATEGORY] });
      throw new Error(`Unexpected request: ${url}`);
    }),
  );
  return calls;
}

function renderPage(state?: PrefillState) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[{ pathname: '/budgets', state }]}>
        <BudgetsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function tableBodyRows() {
  const table = await screen.findByRole('table');
  return within(table).getAllByRole('row').slice(1);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('BudgetsPage — ordering and attention', () => {
  it('renders the order returned by the API and offers to focus on exceeded budgets', async () => {
    // The API sorts by status and utilization before responding, so the page
    // must preserve the returned order instead of re-sorting the rows.
    installFetch([EXCEEDED, WARNING, OK]);
    renderPage();

    const rows = await tableBodyRows();
    expect(rows[0]).toHaveTextContent('Ngân sách ăn uống');
    expect(rows[0]).toHaveTextContent('Vượt hạn mức');
    expect(rows[1]).toHaveTextContent('Ngân sách đi lại');
    expect(rows[1]).toHaveTextContent('Sắp chạm');
    expect(rows[2]).toHaveTextContent('Ngân sách mua sắm');
    expect(rows[2]).toHaveTextContent('Trong mức');

    expect(screen.getByText(/2 ngân sách cần chú ý/)).toBeInTheDocument();
    expect(
      screen.getByRole('progressbar', { name: 'Tiến độ Ngân sách ăn uống' }),
    ).toBeInTheDocument();
  });

  it('filters down to exceeded budgets from the attention strip', async () => {
    const user = userEvent.setup();
    installFetch([OK, EXCEEDED, WARNING]);
    renderPage();
    await tableBodyRows();

    await user.click(screen.getByRole('button', { name: 'Chỉ xem vượt hạn mức' }));

    const rows = await tableBodyRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent('Ngân sách ăn uống');
    expect(screen.getByText('Hiển thị 1/3 ngân sách')).toBeInTheDocument();
    expect(screen.getByLabelText('Trạng thái')).toHaveValue('EXCEEDED');
  });

  it('never mixes budgets of different currencies in one total', async () => {
    const user = userEvent.setup();
    const usdBudget = makeBudget({
      id: '55555555-5555-4555-8555-555555555555',
      name: 'Ngân sách du lịch',
      currency: 'USD',
      limitAmount: '1000.00',
      spent: '400.00',
      remaining: '600.00',
      percentage: 40,
      status: 'OK',
      alerts: [],
    });
    installFetch([EXCEEDED, usdBudget]);
    renderPage();
    await tableBodyRows();

    // The default currency is VND, so only the VND budget is listed and summed.
    expect(screen.getByLabelText('Tiền tệ')).toHaveValue('VND');
    expect(screen.getAllByText('Ngân sách ăn uống').length).toBeGreaterThan(0);
    expect(screen.queryByText('Ngân sách du lịch')).not.toBeInTheDocument();
    expect(screen.getByText(/1 ngân sách · VND/)).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Tiền tệ'), 'USD');

    expect(await screen.findByText('Ngân sách du lịch')).toBeInTheDocument();
    expect(screen.queryByText('Ngân sách ăn uống')).not.toBeInTheDocument();
    expect(screen.getByText(/1 ngân sách · USD/)).toBeInTheDocument();
  });

  it('explains an empty filtered list and can clear the filter', async () => {
    const user = userEvent.setup();
    installFetch([OK]);
    renderPage();
    await tableBodyRows();

    await user.selectOptions(screen.getByLabelText('Trạng thái'), 'EXCEEDED');

    const { month } = currentMonthRange('Asia/Ho_Chi_Minh');
    expect(
      screen.getByText(`Không có ngân sách ở trạng thái này trong tháng ${month}.`),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Xoá bộ lọc' }));
    const rows = await tableBodyRows();
    expect(rows).toHaveLength(1);
    expect(screen.getByText('Hiển thị 1/1 ngân sách')).toBeInTheDocument();
  });
});

describe('BudgetsPage — budget detail', () => {
  it('shows utilization, alerts and a contextual AI action without sending anything', async () => {
    const user = userEvent.setup();
    const listener = vi.fn();
    window.addEventListener('sf:open-ai-chat', listener);
    installFetch([OK, EXCEEDED, WARNING]);
    renderPage();
    await tableBodyRows();

    await user.click(screen.getByRole('button', { name: 'Chi tiết Ngân sách ăn uống' }));

    const dialog = screen.getByRole('dialog', { name: 'Chi tiết ngân sách' });
    expect(within(dialog).getByText('Ngân sách ăn uống')).toBeInTheDocument();
    expect(within(dialog).getByText('Đã dùng 110% hạn mức')).toBeInTheDocument();
    expect(within(dialog).getByText('Bạn đã dùng 80% hạn mức.')).toBeInTheDocument();
    expect(within(dialog).getByText('Bạn đã vượt hạn mức chi tiêu.')).toBeInTheDocument();
    expect(within(dialog).getByText('Hạn mức')).toBeInTheDocument();
    expect(within(dialog).getByText('Đã chi')).toBeInTheDocument();
    expect(within(dialog).getByText('Còn lại')).toBeInTheDocument();

    const askAi = within(dialog).getByRole('button', { name: 'Hỏi AI về ngân sách này' });
    expect(listener).not.toHaveBeenCalled();

    await user.click(askAi);
    expect(listener).toHaveBeenCalledTimes(1);
    window.removeEventListener('sf:open-ai-chat', listener);
  });
});

describe('BudgetsPage — suggested budget', () => {
  const PREFILL: BudgetPrefill = {
    categoryId: CATEGORY.id,
    categoryName: 'Ăn uống',
    limitAmount: '3400000.00',
    currency: 'VND',
    month: '2027-01',
  };

  it('opens a new budget for the suggested month and saves only on submit', async () => {
    const calls = installFetch([]);
    renderPage({ budgetPrefill: PREFILL });

    expect(await screen.findByText('Thêm ngân sách tháng 2027-01')).toBeInTheDocument();
    expect(screen.getByLabelText('Tên ngân sách')).toHaveValue('Ngân sách Ăn uống');
    expect(screen.getByLabelText('Danh mục (bỏ trống = tổng)')).toHaveValue(CATEGORY.id);
    expect(screen.getByLabelText('Hạn mức')).toHaveValue('3400000.00');
    expect(calls.filter((call) => call.method !== 'GET')).toEqual([]);

    await userEvent.setup().click(screen.getByRole('button', { name: 'Lưu' }));
    await waitFor(() => expect(calls.filter((call) => call.method === 'POST')).toHaveLength(1));
    expect(calls.find((call) => call.method === 'POST')?.body).toEqual({
      name: 'Ngân sách Ăn uống',
      categoryId: CATEGORY.id,
      currency: 'VND',
      limitAmount: '3400000.00',
      warningThresholds: [80, 100],
      month: '2027-01',
    });
  });

  it.each([
    ['5000000.00', '3400000.00'],
    // Already stricter than the suggestion: the user's own limit stays.
    ['3000000.00', '3000000.00'],
  ])('edits an existing limit of %s to %s', async (limitAmount, expected) => {
    installFetch([makeBudget({ limitAmount })]);
    renderPage({ budgetPrefill: PREFILL });

    expect(await screen.findByText('Sửa ngân sách')).toBeInTheDocument();
    expect(screen.getByLabelText('Tên ngân sách')).toHaveValue('Ngân sách ăn uống');
    expect(screen.getByLabelText('Hạn mức')).toHaveValue(expected);
  });
});
