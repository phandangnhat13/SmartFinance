import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type {
  AccountDto,
  CategoryDto,
  PaginatedDto,
  TransactionDto,
} from '@smart-finance/shared-types';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { currentMonthRange } from '../lib/date';
import { formatDateOnly } from '../lib/format';
import { TransactionsPage } from './TransactionsPage';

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

const ACCOUNT: AccountDto = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Ví tiền mặt',
  type: 'CASH',
  initialBalance: '0.00',
  balance: '1500000.00',
  currency: 'VND',
  isArchived: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const CATEGORY: CategoryDto = {
  id: '22222222-2222-4222-8222-222222222222',
  name: 'Ăn uống',
  slug: 'food',
  type: 'EXPENSE',
  isSystem: true,
  isArchived: false,
};

function makeTransaction(overrides: Partial<TransactionDto> = {}): TransactionDto {
  return {
    id: '33333333-3333-4333-8333-333333333333',
    accountId: ACCOUNT.id,
    accountName: ACCOUNT.name,
    categoryId: CATEGORY.id,
    categoryName: CATEGORY.name,
    type: 'EXPENSE',
    amount: '65000.00',
    currency: 'VND',
    description: 'Ăn trưa văn phòng',
    note: null,
    occurredAt: '2026-10-30T03:00:00.000Z',
    transferGroupId: null,
    transferDirection: null,
    createdAt: '2026-10-30T03:00:00.000Z',
    ...overrides,
  };
}

function paginated(items: TransactionDto[]): PaginatedDto<TransactionDto> {
  return { items, page: 1, limit: 20, total: items.length, totalPages: 1 };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

type FetchHandler = (url: string) => Response | Promise<Response>;

function installFetch(handler: FetchHandler) {
  const mock = vi.fn(async (input: RequestInfo | URL) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : (input as Request).url;
    return handler(url);
  });
  vi.stubGlobal('fetch', mock);
  return mock;
}

function installDataFetch(items: TransactionDto[] = [makeTransaction()]) {
  return installFetch((url) => {
    if (url.includes('/accounts')) return json({ items: [ACCOUNT] });
    if (url.includes('/categories')) return json({ items: [CATEGORY] });
    if (url.includes('/transactions?')) return json(paginated(items));
    throw new Error(`Unexpected request: ${url}`);
  });
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <TransactionsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function lastListUrl(mock: ReturnType<typeof installFetch>): string {
  const urls = mock.mock.calls
    .map(([input]) => String(input))
    .filter((url) => url.includes('/transactions?'));
  return urls.at(-1) ?? '';
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('TransactionsPage — list scanability', () => {
  it('labels every row with its transaction type', async () => {
    installDataFetch([
      makeTransaction({ id: 'a', type: 'INCOME', description: 'Lương tháng 10' }),
      makeTransaction({ id: 'b', type: 'EXPENSE', description: 'Ăn trưa văn phòng' }),
      makeTransaction({
        id: 'c',
        type: 'TRANSFER',
        description: 'Chuyển sang ví phụ',
        categoryId: null,
        categoryName: null,
        transferDirection: 'OUT',
      }),
    ]);
    renderPage();

    const table = await screen.findByRole('table', { name: 'Danh sách giao dịch' });
    expect(within(table).getByText('Thu nhập')).toBeInTheDocument();
    expect(within(table).getByText('Chi tiêu')).toBeInTheDocument();
    expect(within(table).getByText('Chuyển tiền')).toBeInTheDocument();
    expect(within(table).getByText('Chuyển đi')).toBeInTheDocument();
  });

  it('shows the empty state when no transaction matches', async () => {
    installDataFetch([]);
    renderPage();

    expect(await screen.findByText('Không có giao dịch phù hợp')).toBeInTheDocument();
  });
});

describe('TransactionsPage — filters', () => {
  it('keeps search visible and sends it to the API', async () => {
    const fetchMock = installDataFetch();
    renderPage();
    await screen.findByRole('table', { name: 'Danh sách giao dịch' });

    const search = screen.getByLabelText('Tìm kiếm');
    fireEvent.change(search, { target: { value: 'trưa' } });

    await waitFor(() => expect(lastListUrl(fetchMock)).toContain('q=tr%C6%B0a'));
    expect(screen.getByText('Tìm: “trưa”')).toBeInTheDocument();
  });

  it('reveals advanced filters and applies a quick date range and the type', async () => {
    const user = userEvent.setup();
    const fetchMock = installDataFetch();
    renderPage();
    await screen.findByRole('table', { name: 'Danh sách giao dịch' });

    const toggle = screen.getByRole('button', { name: /Bộ lọc khác/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    await user.click(screen.getByRole('button', { name: 'Tháng này' }));

    const { from, to } = currentMonthRange('Asia/Ho_Chi_Minh');
    await waitFor(() => expect(lastListUrl(fetchMock)).toContain(`from=${from}`));
    expect(lastListUrl(fetchMock)).toContain(`to=${to}`);
    expect(screen.getByText(`Từ ${formatDateOnly(from)}`)).toBeInTheDocument();
    expect(screen.getByText(`Đến ${formatDateOnly(to)}`)).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Loại'), 'INCOME');
    await waitFor(() => expect(lastListUrl(fetchMock)).toContain('type=INCOME'));
    expect(screen.getByText('Loại: Thu nhập')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Xoá bộ lọc' }));
    await waitFor(() => {
      const url = lastListUrl(fetchMock);
      expect(url).not.toContain('type=');
      expect(url).not.toContain('from=');
      expect(url).toContain('page=1');
    });
    expect(screen.getByText('Đang hiển thị tất cả giao dịch.')).toBeInTheDocument();
  });
});
