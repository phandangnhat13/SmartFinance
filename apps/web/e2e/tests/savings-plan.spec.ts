import {
  expect,
  request as newRequest,
  test,
  type APIRequestContext,
  type APIResponse,
  type BrowserContext,
  type Page,
} from '@playwright/test';
import { E2E_API_ORIGIN, E2E_WEB_ORIGIN } from '../env.mjs';

/**
 * Browser E2E for the savings advisor.
 *
 * A question in the chat becomes a plan only after the user confirms how it was
 * read, and a plan becomes a goal or a budget only after the user submits the
 * pre-filled form. The figures come from three real months: income 10.0m,
 * spending 3.0m, 4.0m and 5.0m on food.
 */

const RUN = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;

/** Local noon (Asia/Ho_Chi_Minh) on a day of a past month, as a UTC instant. */
function hcmNoonInMonth(monthOffset: number, day: number): string {
  const now = new Date(Date.now() + 7 * 3_600_000);
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + monthOffset, day, 5),
  ).toISOString();
}

async function expectOk(response: APIResponse, label: string) {
  if (!response.ok()) {
    throw new Error(`${label} failed: ${response.status()} ${await response.text()}`);
  }
}

let api: APIRequestContext;
let browserContext: BrowserContext;
let page: Page;

async function items<T>(path: string): Promise<T[]> {
  const response = await api.get(path);
  await expectOk(response, path);
  return ((await response.json()) as { items: T[] }).items;
}

test.beforeAll(async ({ browser }) => {
  api = await newRequest.newContext({ baseURL: E2E_API_ORIGIN });
  await expectOk(
    await api.post('/api/v1/auth/register', {
      data: {
        email: `plan.e2e.${RUN}@example.com`,
        password: 'E2ePassword123!',
        displayName: 'Plan E2E',
      },
    }),
    'Register',
  );
  const account = await api.post('/api/v1/accounts', {
    data: { name: 'Ví VND', type: 'CASH', initialBalance: '0', currency: 'VND' },
  });
  await expectOk(account, 'Account');
  const accountId = ((await account.json()) as { account: { id: string } }).account.id;

  const categories = await items<{ id: string; slug: string | null }>('/api/v1/categories');
  const categoryId = (slug: string) => categories.find((item) => item.slug === slug)?.id;
  const rows = [3_000_000, 4_000_000, 5_000_000].flatMap((amount, index) => [
    { slug: 'salary', type: 'INCOME', amount: 10_000_000, month: index - 3, day: 5 },
    { slug: 'food', type: 'EXPENSE', amount, month: index - 3, day: 20 },
  ]);
  for (const row of rows) {
    await expectOk(
      await api.post('/api/v1/transactions', {
        data: {
          accountId,
          categoryId: categoryId(row.slug),
          type: row.type,
          amount: String(row.amount),
          occurredAt: hcmNoonInMonth(row.month, row.day),
          description: `E2E ${row.slug}`,
        },
      }),
      'Transaction',
    );
  }

  browserContext = await browser.newContext({
    storageState: await api.storageState(),
    baseURL: E2E_WEB_ORIGIN,
    locale: 'vi-VN',
    timezoneId: 'Asia/Ho_Chi_Minh',
  });
  page = await browserContext.newPage();
});

test.afterAll(async () => {
  await browserContext?.close();
  await api?.dispose();
});

test('plans a goal in the chat and saves it only after the form is submitted', async () => {
  await page.goto('/goals');
  await page.getByTestId('ai-chat-launcher').click();
  await page
    .getByTestId('ai-chat-input')
    .fill('Tôi muốn tiết kiệm 30 triệu để mua xe máy trong 6 tháng');
  await page.getByTestId('ai-chat-send').click();

  const reading = page.getByTestId('savings-plan-confirmation');
  await expect(reading).toContainText('30.000.000');
  await expect(reading).toContainText('Mua xe máy');
  await reading.getByRole('button', { name: 'Đúng, lập kế hoạch' }).click();

  // Free now 80% of 6.0m = 4.8m; after a food cut of 0.6m, 5.28m. Six months
  // need 5.0m, so the plan works with cuts and takes seven months without.
  const card = page.getByTestId('savings-plan-card');
  await expect(card).toContainText('Được nếu giảm chi');
  const options = card.getByRole('list', { name: 'Các phương án' }).getByRole('listitem');
  await expect(options).toHaveCount(2);
  await expect(options.nth(0)).toContainText('5.000.000');
  await expect(options.nth(1)).toContainText('trong 7 tháng');

  await card.getByRole('button', { name: 'Tạo mục tiêu: Theo yêu cầu' }).click();
  const dialog = page.getByRole('dialog', { name: 'Thêm mục tiêu' });
  await expect(dialog.getByLabel('Tên mục tiêu')).toHaveValue('Mua xe máy');
  await expect(dialog.getByLabel('Số tiền mục tiêu')).toHaveValue('30000000.00');
  expect(await items('/api/v1/goals')).toHaveLength(0);

  await dialog.getByRole('button', { name: 'Lưu' }).click();
  await expect(dialog).toBeHidden();
  expect(await items('/api/v1/goals')).toMatchObject([
    { name: 'Mua xe máy', targetAmount: '30000000.00' },
  ]);
});

test('suggests a budget from the goals page and writes nothing when cancelled', async () => {
  await page.goto('/goals');
  const planner = page.getByRole('region', { name: 'Lập kế hoạch cho mục tiêu mới' });
  await planner.getByLabel('Số tiền cần có (VND)').fill('90000000');
  await planner.getByRole('button', { name: 'Xem kế hoạch' }).click();
  await expect(planner.getByTestId('savings-plan-card')).toContainText('Chưa khả thi');

  await planner.getByRole('button', { name: 'Đặt ngân sách Ăn uống' }).click();
  await expect(page).toHaveURL(/\/budgets$/);
  const dialog = page.getByRole('dialog', { name: /Thêm ngân sách tháng/ });
  await expect(dialog.getByLabel('Hạn mức')).toHaveValue('3400000.00');
  await dialog.getByRole('button', { name: 'Huỷ' }).click();

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Ngân sách' })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await items('/api/v1/budgets')).toHaveLength(0);
});
