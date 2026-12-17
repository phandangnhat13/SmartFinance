import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AccountDto } from '@smart-finance/shared-types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccountsPage } from './AccountsPage';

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

function makeAccount(overrides: Partial<AccountDto> = {}): AccountDto {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Ví tiền mặt',
    type: 'CASH',
    initialBalance: '0.00',
    balance: '1500000.00',
    currency: 'VND',
    isArchived: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

const VND_ACCOUNT = makeAccount();
const USD_ACCOUNT = makeAccount({
  id: '22222222-2222-4222-8222-222222222222',
  name: 'Tài khoản USD',
  type: 'BANK',
  balance: '100.00',
  currency: 'USD',
});

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function installFetch(items: AccountDto[]) {
  const mock = vi.fn(async (input: RequestInfo | URL) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : (input as Request).url;
    if (url.includes('/accounts')) {
      return json({
        items: url.includes('includeArchived=true')
          ? items
          : items.filter((item) => !item.isArchived),
      });
    }
    throw new Error(`Unexpected request: ${url}`);
  });
  vi.stubGlobal('fetch', mock);
  return mock;
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <AccountsPage />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('AccountsPage — currency totals', () => {
  it('shows one balance line per currency instead of adding currencies together', async () => {
    installFetch([VND_ACCOUNT, USD_ACCOUNT]);
    renderPage();

    const summary = await screen.findByRole('region', { name: 'Tổng quan tài khoản' });
    expect(await within(summary).findByText('Tổng số dư theo tiền tệ')).toBeInTheDocument();
    expect(within(summary).getByText(/1\.500\.000/)).toBeInTheDocument();
    expect(within(summary).getByText(/100,00/)).toBeInTheDocument();
    expect(within(summary).getByText(/không quy đổi giữa các tiền tệ/)).toBeInTheDocument();
    expect(within(summary).getByText(/2 tài khoản đang dùng/)).toBeInTheDocument();
  });

  it('names a single total when every account uses the same currency', async () => {
    installFetch([VND_ACCOUNT]);
    renderPage();

    const summary = await screen.findByRole('region', { name: 'Tổng quan tài khoản' });
    expect(
      await within(summary).findByText('Tổng số dư (tài khoản đang dùng)'),
    ).toBeInTheDocument();
    expect(within(summary).getByText(/1\.500\.000/)).toBeInTheDocument();
    expect(within(summary).queryByText(/không quy đổi giữa các tiền tệ/)).not.toBeInTheDocument();
  });

  it('asks the API for archived accounts when the toggle is enabled', async () => {
    const user = userEvent.setup();
    const fetchMock = installFetch([VND_ACCOUNT, { ...USD_ACCOUNT, isArchived: true }]);
    renderPage();
    await screen.findByText('Ví tiền mặt');
    expect(screen.queryByText('Tài khoản USD')).not.toBeInTheDocument();

    await user.click(screen.getByLabelText('Hiện tài khoản đã lưu trữ'));

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([input]) => String(input).includes('includeArchived=true')),
      ).toBe(true),
    );
    expect(await screen.findByText('Tài khoản USD')).toBeInTheDocument();
    expect(screen.getByText(/1 đã lưu trữ/)).toBeInTheDocument();
  });
});

describe('AccountsPage — form accessibility', () => {
  it('marks an invalid field and links its error message to the input', async () => {
    const user = userEvent.setup();
    installFetch([VND_ACCOUNT]);
    renderPage();
    await screen.findByText('Ví tiền mặt');

    await user.click(screen.getByRole('button', { name: 'Thêm tài khoản' }));
    const nameInput = screen.getByLabelText('Tên tài khoản');
    expect(nameInput).not.toHaveAttribute('aria-invalid');

    await user.click(screen.getByRole('button', { name: 'Lưu' }));

    expect(await screen.findByText('Nhập tên tài khoản')).toBeInTheDocument();
    expect(nameInput).toHaveAttribute('aria-invalid', 'true');
    const describedBy = nameInput.getAttribute('aria-describedby');
    expect(describedBy).toBe('accountName-error');
    expect(document.getElementById(describedBy as string)).toHaveTextContent('Nhập tên tài khoản');
  });
});
