import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CategoryDto } from '@smart-finance/shared-types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CategoriesPage } from './CategoriesPage';

const FOOD: CategoryDto = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Ăn uống',
  slug: 'food',
  type: 'EXPENSE',
  isSystem: true,
  isArchived: false,
};
const TRANSPORT: CategoryDto = {
  id: '22222222-2222-4222-8222-222222222222',
  name: 'Đi lại',
  slug: 'transport',
  type: 'EXPENSE',
  isSystem: false,
  isArchived: false,
};
const INCOME: CategoryDto = {
  id: '33333333-3333-4333-8333-333333333333',
  name: 'Lương',
  slug: 'salary',
  type: 'INCOME',
  isSystem: true,
  isArchived: false,
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function installFetch() {
  const mock = vi.fn(async (input: RequestInfo | URL) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : (input as Request).url;
    if (url.includes('type=INCOME')) return json({ items: [INCOME] });
    return json({ items: [FOOD, TRANSPORT] });
  });
  vi.stubGlobal('fetch', mock);
  return mock;
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <CategoriesPage />
    </QueryClientProvider>,
  );
}

function requestedUrls(mock: ReturnType<typeof installFetch>): string[] {
  return mock.mock.calls.map(([input]) => String(input));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('CategoriesPage — search', () => {
  it('filters the list by name and can clear the search', async () => {
    const user = userEvent.setup();
    installFetch();
    renderPage();

    expect(await screen.findByText('Ăn uống')).toBeInTheDocument();
    expect(screen.getByText('Đi lại')).toBeInTheDocument();
    expect(screen.getByText('2/2 danh mục')).toBeInTheDocument();

    const search = screen.getByLabelText('Tìm danh mục');
    await user.type(search, 'ăn');

    expect(screen.getByText('Ăn uống')).toBeInTheDocument();
    expect(screen.queryByText('Đi lại')).not.toBeInTheDocument();
    expect(screen.getByText('1/2 danh mục')).toBeInTheDocument();

    await user.clear(search);
    expect(screen.getByText('Đi lại')).toBeInTheDocument();
  });

  it('explains that no category matches and offers to clear the search', async () => {
    const user = userEvent.setup();
    installFetch();
    renderPage();
    await screen.findByText('Ăn uống');

    await user.type(screen.getByLabelText('Tìm danh mục'), 'zzz');

    expect(screen.getByText('Không có danh mục phù hợp với “zzz”.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Xoá tìm kiếm' }));

    expect(screen.getByText('Ăn uống')).toBeInTheDocument();
    expect(screen.getByText('Đi lại')).toBeInTheDocument();
  });
});

describe('CategoriesPage — tabs', () => {
  it('loads the categories of the selected type', async () => {
    const user = userEvent.setup();
    const fetchMock = installFetch();
    renderPage();
    await screen.findByText('Ăn uống');

    await user.click(screen.getByRole('tab', { name: 'Thu nhập' }));

    expect(await screen.findByText('Lương')).toBeInTheDocument();
    expect(within(screen.getByRole('tabpanel')).queryByText('Ăn uống')).not.toBeInTheDocument();
    await waitFor(() =>
      expect(requestedUrls(fetchMock).some((url) => url.includes('type=INCOME'))).toBe(true),
    );
  });
});
