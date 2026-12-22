import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SavingsPlanDto } from '@smart-finance/shared-types';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { nextMonth } from '../lib/date';
import { makePlan } from '../test/savings-plan.fixture';
import { SavingsPlanner } from './SavingsPlanner';

const TIMEZONE = 'Asia/Ho_Chi_Minh';

function setup(plan: SavingsPlanDto = makePlan()) {
  const bodies: Array<Record<string, unknown>> = [];
  const urls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      urls.push(`${init?.method ?? 'GET'} ${String(input)}`);
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return new Response(JSON.stringify(plan), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }),
  );
  const onCreateGoal = vi.fn();
  function Budgets() {
    return <pre data-testid="budget-state">{JSON.stringify(useLocation().state)}</pre>;
  }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/goals']}>
        <Routes>
          <Route
            path="/goals"
            element={<SavingsPlanner currency="VND" onCreateGoal={onCreateGoal} />}
          />
          <Route path="/budgets" element={<Budgets />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { bodies, urls, onCreateGoal, user: userEvent.setup() };
}

async function askForPlan(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText('Để làm gì (tuỳ chọn)'), 'Mua laptop');
  await user.type(screen.getByLabelText('Số tiền cần có (VND)'), '20000000');
  await user.click(screen.getByRole('button', { name: 'Xem kế hoạch' }));
  return screen.findByTestId('savings-plan-card');
}

afterEach(() => vi.unstubAllGlobals());

describe('SavingsPlanner', () => {
  it('asks the server and shows its figures, options and cuts', async () => {
    const { bodies, urls, user } = setup();
    const card = await askForPlan(user);

    expect(urls).toEqual(['POST /api/v1/savings/plans/preview']);
    expect(bodies).toEqual([
      { targetAmount: '20000000', months: 6, currency: 'VND', name: 'Mua laptop' },
    ]);
    expect(within(card).getByText('Chưa lưu')).toBeInTheDocument();

    const options = within(within(card).getByLabelText('Các phương án')).getAllByRole('listitem');
    expect(options).toHaveLength(2);
    expect(options[0]).toHaveTextContent('Phải dùng khoản dự phòng');
    expect(options[0]).toHaveTextContent('213.334');
    expect(options[1]).toHaveTextContent('Được nếu giảm chi');
    expect(options[1]).toHaveTextContent('1.071.429');

    const cuts = within(within(card).getByLabelText('Khoản có thể giảm')).getAllByRole('listitem');
    expect(cuts[0]).toHaveTextContent('Nhóm hỗn hợp: tối đa 15% mức thường chi');
    expect(cuts[1]).toHaveTextContent('mức một tháng chi thấp bạn từng có');
  });

  it('hands the chosen option to the goal form without saving anything', async () => {
    const { urls, onCreateGoal, user } = setup();
    await askForPlan(user);

    await user.click(screen.getByRole('button', { name: 'Tạo mục tiêu: Lâu hơn, có giảm chi' }));

    expect(onCreateGoal).toHaveBeenCalledWith({
      name: 'Mua laptop',
      targetAmount: '20000000.00',
      targetDate: '2027-07-23',
      currency: 'VND',
    });
    expect(urls).toHaveLength(1);
  });

  it('opens the budget page with the suggested limit for next month', async () => {
    const { urls, user } = setup();
    await askForPlan(user);

    await user.click(screen.getByRole('button', { name: 'Đặt ngân sách Ăn uống' }));

    const state = JSON.parse((await screen.findByTestId('budget-state')).textContent ?? '');
    expect(state).toEqual({
      budgetPrefill: {
        categoryId: 'food-id',
        categoryName: 'Ăn uống',
        limitAmount: '3400000.00',
        currency: 'VND',
        month: nextMonth(TIMEZONE),
      },
    });
    expect(urls).toHaveLength(1);
  });

  it('recalculates with a category kept as it is, and back again', async () => {
    const { bodies, user } = setup();
    await askForPlan(user);

    await user.click(screen.getByRole('button', { name: 'Giữ nguyên Ăn uống' }));
    expect(bodies[1]).toMatchObject({ targetAmount: '20000000', fixedCategoryIds: ['food-id'] });

    await user.click(await screen.findByRole('button', { name: 'Cho phép giảm Ăn uống' }));
    expect(bodies[2]).not.toHaveProperty('fixedCategoryIds');
  });

  it('refuses unusable input before calling the server', async () => {
    const { urls, user } = setup();

    await user.click(screen.getByRole('button', { name: 'Xem kế hoạch' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Nhập số tiền lớn hơn 0');

    await user.type(screen.getByLabelText('Số tiền cần có (VND)'), '1000');
    await user.clear(screen.getByLabelText('Số tháng'));
    await user.type(screen.getByLabelText('Số tháng'), '0');
    await user.click(screen.getByRole('button', { name: 'Xem kế hoạch' }));
    expect(screen.getByRole('alert')).toHaveTextContent('từ 1 đến 600');
    expect(urls).toEqual([]);
  });

  it('gives no verdict when there is no income to judge by', async () => {
    const plan = makePlan({
      status: 'insufficient_data',
      reason: 'no_income',
      capacity: null,
      cuts: [],
      warnings: ['Cần ít nhất 3 tháng đã kết thúc có giao dịch.'],
    });
    plan.options = [{ ...plan.options[0]!, result: null }];
    const { user } = setup(plan);
    const card = await askForPlan(user);

    expect(card).toHaveTextContent('Chưa đủ dữ liệu thu nhập');
    expect(card).toHaveTextContent('Cần ít nhất 3 tháng');
    expect(card).not.toHaveTextContent('Khả năng hiện tại');
  });
});
