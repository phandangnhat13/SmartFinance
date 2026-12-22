import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { AI_TAXONOMY, type SpendingProfileDto } from '@smart-finance/shared-types';
import { DateTime } from 'luxon';
import request from 'supertest';
import type { SuperAgentTest } from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { ACCESS_TOKEN_COOKIE } from '../src/common/guards/jwt-auth.guard';
import { AuthService } from '../src/modules/auth/auth.service';

const TIMEZONE = 'Asia/Ho_Chi_Minh';
const URL = '/api/v1/insights/spending-profile';

interface UserState {
  id: string;
  agent: SuperAgentTest;
  vndAccountId: string;
  usdAccountId: string;
}

function localMonth(monthsAgo: number): DateTime {
  return DateTime.now().setZone(TIMEZONE).startOf('month').minus({ months: monthsAgo });
}

/** Local noon on a day of a past month; 0 is the running month. */
function inMonth(monthsAgo: number, day: number): Date {
  return localMonth(monthsAgo).set({ day, hour: 12 }).toJSDate();
}

/**
 * The fixture is dated relative to today, because the endpoint always looks at
 * the months just before the current one. Expected values are worked out by hand
 * next to the seed data.
 */
describe('Spending profile API (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let authService: AuthService;
  let alice: UserState;
  let bob: UserState;
  let foodId = '';
  let housingId = '';
  let petsId = '';
  const stamp = `${Date.now()}.${Math.floor(Math.random() * 1e6)}`;

  async function createUser(name: string): Promise<UserState> {
    const user = await authService.register({
      email: `profile.${name}.${stamp}@example.com`,
      password: 'Password123!',
      displayName: name,
    });
    const token = await authService.issueAccessToken(user);
    const agent = request.agent(app.getHttpServer()) as unknown as SuperAgentTest;
    const jar = (agent as unknown as { jar: { setCookie(cookie: string): void } }).jar;
    jar.setCookie(`${ACCESS_TOKEN_COOKIE}=${token}; Path=/`);
    const vnd = await prisma.account.create({
      data: { userId: user.id, name: 'Tiền mặt', type: 'CASH', currency: 'VND' },
    });
    const usd = await prisma.account.create({
      data: { userId: user.id, name: 'USD', type: 'BANK', currency: 'USD' },
    });
    return { id: user.id, agent, vndAccountId: vnd.id, usdAccountId: usd.id };
  }

  async function systemCategory(slug: string): Promise<string> {
    const item = AI_TAXONOMY.find((entry) => entry.slug === slug);
    if (!item) throw new Error(`AI_TAXONOMY is missing "${slug}"`);
    const category = await prisma.category.upsert({
      where: { slug },
      update: { name: item.name, type: item.type, isSystem: true, isArchived: false },
      create: { slug, name: item.name, type: item.type, isSystem: true },
    });
    return category.id;
  }

  function row(
    user: UserState,
    occurredAt: Date,
    amount: string,
    overrides: Partial<Prisma.TransactionCreateManyInput> = {},
  ): Prisma.TransactionCreateManyInput {
    return {
      userId: user.id,
      accountId: user.vndAccountId,
      type: 'EXPENSE',
      amount: new Prisma.Decimal(amount),
      currency: 'VND',
      description: 'Chi tiêu kiểm thử',
      occurredAt,
      ...overrides,
    };
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false });
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    authService = app.get(AuthService);

    foodId = await systemCategory('food');
    housingId = await systemCategory('housing');
    alice = await createUser('alice');
    bob = await createUser('bob');
    petsId = (
      await prisma.category.create({
        data: { userId: alice.id, name: 'Thú cưng', type: 'EXPENSE' },
      })
    ).id;

    // Oldest to newest: 3.0, 3.4, 2.6, 3.8, 4.0, 3.6 million, each month in two
    // parts. Median 3.5, second smallest 3.0, halves 3.0 → 3.8 (+26.67%).
    const food = [3_000_000, 3_400_000, 2_600_000, 3_800_000, 4_000_000, 3_600_000];
    const rows = food.flatMap((total, index) => {
      const monthsAgo = 6 - index;
      return [
        row(alice, inMonth(monthsAgo, 4), '1000000.00', { categoryId: foodId }),
        row(alice, inMonth(monthsAgo, 20), `${total - 1_000_000}.00`, { categoryId: foodId }),
        row(alice, inMonth(monthsAgo, 2), '6000000.00', {
          categoryId: housingId,
          description: `Tiền nhà tháng ${localMonth(monthsAgo).toFormat('MM/yyyy')}`,
        }),
      ];
    });
    rows.push(
      row(alice, inMonth(3, 15), '700000.00', { categoryId: petsId }),
      // None of the following may reach a VND figure.
      row(alice, inMonth(0, 1), '90000000.00', { categoryId: foodId }),
      row(alice, inMonth(7, 28), '90000000.00', { categoryId: foodId }),
      row(alice, inMonth(2, 10), '500.00', {
        categoryId: foodId,
        currency: 'USD',
        accountId: alice.usdAccountId,
      }),
      row(alice, inMonth(2, 11), '90000000.00', {
        type: 'TRANSFER',
        transferGroupId: '11111111-2222-4333-8444-666666666666',
        transferDirection: 'OUT',
      }),
      // Two months only, in the same shared category as Alice.
      row(bob, inMonth(1, 10), '80000000.00', { categoryId: foodId }),
      row(bob, inMonth(2, 10), '80000000.00', { categoryId: foodId }),
      // A transfer must not turn a month without data into a recorded one.
      row(bob, inMonth(3, 10), '1000000.00', {
        type: 'TRANSFER',
        transferGroupId: '11111111-2222-4333-8444-777777777777',
        transferDirection: 'OUT',
      }),
    );
    await prisma.transaction.createMany({ data: rows });
  });

  afterAll(async () => {
    await app.close();
  });

  it('returns the hand-calculated profile of the signed-in user', async () => {
    const response = await alice.agent.get(URL).expect(200);
    const body = response.body as SpendingProfileDto;
    const months = [6, 5, 4, 3, 2, 1].map((ago) => localMonth(ago).toFormat('yyyy-MM'));

    expect(body).toMatchObject({
      currency: 'VND',
      timezone: TIMEZONE,
      status: 'available',
      reason: null,
      windowMonths: months,
      analyzedMonths: months,
    });
    expect(body.categories).toEqual([
      {
        categoryId: housingId,
        categoryName: 'Nhà ở/Hóa đơn',
        categorySlug: 'housing',
        spendingClass: 'essential',
        typicalMonthly: '6000000.00',
        lowerQuartileMonthly: '6000000.00',
        monthsWithSpending: 6,
        monthlyTotals: months.map((month) => ({ month, amount: '6000000.00' })),
        trend: {
          previousMonthly: '6000000.00',
          recentMonthly: '6000000.00',
          changeAmount: '0.00',
          changePercent: 0,
          direction: 'stable',
        },
        recurringMonthly: '6000000.00',
        recurringPayments: [
          {
            description: `Tiền nhà tháng ${localMonth(1).toFormat('MM/yyyy')}`,
            amount: '6000000.00',
            previousAmount: null,
            occurrences: 6,
            firstPaidOn: `${months[0]}-02`,
            lastPaidOn: `${months[5]}-02`,
          },
        ],
      },
      {
        categoryId: foodId,
        categoryName: 'Ăn uống',
        categorySlug: 'food',
        spendingClass: 'mixed',
        typicalMonthly: '3500000.00',
        lowerQuartileMonthly: '3000000.00',
        monthsWithSpending: 6,
        monthlyTotals: [
          { month: months[0], amount: '3000000.00' },
          { month: months[1], amount: '3400000.00' },
          { month: months[2], amount: '2600000.00' },
          { month: months[3], amount: '3800000.00' },
          { month: months[4], amount: '4000000.00' },
          { month: months[5], amount: '3600000.00' },
        ],
        trend: {
          previousMonthly: '3000000.00',
          recentMonthly: '3800000.00',
          changeAmount: '800000.00',
          changePercent: 26.67,
          direction: 'up',
        },
        recurringMonthly: '0.00',
        recurringPayments: [],
      },
      {
        categoryId: petsId,
        categoryName: 'Thú cưng',
        categorySlug: null,
        spendingClass: 'unclassified',
        typicalMonthly: '0.00',
        lowerQuartileMonthly: '0.00',
        monthsWithSpending: 1,
        monthlyTotals: months.map((month, index) => ({
          month,
          amount: index === 3 ? '700000.00' : '0.00',
        })),
        trend: {
          previousMonthly: '0.00',
          recentMonthly: '0.00',
          changeAmount: '0.00',
          changePercent: null,
          direction: 'stable',
        },
        recurringMonthly: '0.00',
        recurringPayments: [],
      },
    ]);
  });

  it('withholds figures below three months and never shows another user', async () => {
    const response = await bob.agent.get(URL).expect(200);

    expect(response.body).toMatchObject({
      status: 'insufficient_data',
      reason: 'too_few_months',
      analyzedMonths: [2, 1].map((ago) => localMonth(ago).toFormat('yyyy-MM')),
      categories: [],
    });
  });

  it('analyses one currency at a time', async () => {
    const response = await alice.agent.get(`${URL}?currency=usd`).expect(200);

    expect(response.body).toMatchObject({
      currency: 'USD',
      status: 'insufficient_data',
      analyzedMonths: [localMonth(2).toFormat('yyyy-MM')],
      categories: [],
    });
  });

  it('accepts a shorter window', async () => {
    const response = await alice.agent.get(`${URL}?months=3`).expect(200);
    const body = response.body as SpendingProfileDto;

    expect(body.windowMonths).toHaveLength(3);
    // 3.8, 4.0, 3.6 → median 3.8, smallest 3.6; too short for a trend.
    expect(body.categories.find((item) => item.categoryId === foodId)).toMatchObject({
      typicalMonthly: '3800000.00',
      lowerQuartileMonthly: '3600000.00',
      trend: null,
    });
  });

  it.each(['months=2', 'months=7', 'months=3.5', 'months=abc', 'currency=VNDX'])(
    'rejects %s',
    async (query) => {
      await alice.agent.get(`${URL}?${query}`).expect(400);
    },
  );

  it('requires a signed-in user', async () => {
    await request(app.getHttpServer()).get(URL).expect(401);
  });
});
