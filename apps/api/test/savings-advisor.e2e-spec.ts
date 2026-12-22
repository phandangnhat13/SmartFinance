import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import {
  AI_TAXONOMY,
  type AiMessageDto,
  type AiMessageListDto,
  type AiStoredSavingsReplyDto,
  type SavingsPlanDto,
  type SendAiMessageResponseDto,
} from '@smart-finance/shared-types';
import { DateTime } from 'luxon';
import request from 'supertest';
import type { SuperAgentTest } from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { ACCESS_TOKEN_COOKIE } from '../src/common/guards/jwt-auth.guard';
import { AuthService } from '../src/modules/auth/auth.service';
import { LLM_PROVIDER } from '../src/modules/ai/llm/llm.types';

const TIMEZONE = 'Asia/Ho_Chi_Minh';
const PREVIEW = '/api/v1/savings/plans/preview';
const LAPTOP = 'Tôi muốn tiết kiệm 20 triệu để mua laptop trong 6 tháng';

const fakeLlm = {
  name: 'anthropic',
  model: 'claude-opus-5-5',
  enabled: false,
  complete: jest.fn(),
};

interface UserState {
  id: string;
  agent: SuperAgentTest;
  accountId: string;
}

function localMonth(monthsAgo: number): DateTime {
  return DateTime.now().setZone(TIMEZONE).startOf('month').minus({ months: monthsAgo });
}

function inMonths(months: number): string {
  return DateTime.now().setZone(TIMEZONE).plus({ months }).toFormat('yyyy-MM-dd');
}

/**
 * Alice's data reproduces the worked example of the feasibility report: income
 * 15.0m, spending 12.5m, and room for cuts of 0.6 + 0.5 + 0.3 = 1.4m a month.
 */
describe('Savings advisor (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let alice: UserState;
  let bob: UserState;
  const categoryIds: Record<string, string> = {};
  const stamp = `${Date.now()}.${Math.floor(Math.random() * 1e6)}`;

  async function createUser(name: string): Promise<UserState> {
    const auth = app.get(AuthService);
    const user = await auth.register({
      email: `advisor.${name}.${stamp}@example.com`,
      password: 'Password123!',
      displayName: name,
    });
    const agent = request.agent(app.getHttpServer()) as unknown as SuperAgentTest;
    const jar = (agent as unknown as { jar: { setCookie(cookie: string): void } }).jar;
    jar.setCookie(`${ACCESS_TOKEN_COOKIE}=${await auth.issueAccessToken(user)}; Path=/`);
    const account = await prisma.account.create({
      data: { userId: user.id, name: 'Tiền mặt', type: 'CASH', currency: 'VND' },
    });
    return { id: user.id, agent, accountId: account.id };
  }

  function row(
    user: UserState,
    monthsAgo: number,
    day: number,
    amount: number,
    slug: string | null,
    description: string,
  ): Prisma.TransactionCreateManyInput {
    return {
      userId: user.id,
      accountId: user.accountId,
      type: slug === null ? 'INCOME' : 'EXPENSE',
      amount: new Prisma.Decimal(amount),
      currency: 'VND',
      categoryId: slug === null ? null : categoryIds[slug],
      description,
      occurredAt: localMonth(monthsAgo).set({ day, hour: 12 }).toJSDate(),
    };
  }

  async function startChat(user: UserState) {
    const created = await user.agent
      .post('/api/v1/ai/conversations')
      .send({ assistantType: 'SAVINGS' })
      .expect(201);
    const { id } = created.body as { id: string };
    return {
      id,
      async say(content: string): Promise<AiMessageDto> {
        const sent = await user.agent
          .post(`/api/v1/ai/conversations/${id}/messages`)
          .send({ content })
          .expect(200);
        return (sent.body as SendAiMessageResponseDto).assistantMessage;
      },
    };
  }

  const savingsReply = (message: AiMessageDto) =>
    message.metadata?.reply as AiStoredSavingsReplyDto;

  /** Everything a plan must never write. */
  const savedRows = (userId: string) =>
    Promise.all([
      prisma.savingsGoal.count({ where: { userId } }),
      prisma.budget.count({ where: { userId } }),
      prisma.transaction.count({ where: { userId } }),
    ]);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(LLM_PROVIDER)
      .useValue(fakeLlm)
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false });
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);

    for (const slug of ['food', 'shopping', 'entertainment', 'housing']) {
      const item = AI_TAXONOMY.find((entry) => entry.slug === slug)!;
      const category = await prisma.category.upsert({
        where: { slug },
        update: { name: item.name, type: item.type, isSystem: true, isArchived: false },
        create: { slug, name: item.name, type: item.type, isSystem: true },
      });
      categoryIds[slug] = category.id;
    }
    alice = await createUser('alice');
    bob = await createUser('bob');

    // Oldest to newest, in thousands. Medians 4,000 / 2,000 / 1,000 equal the
    // averages, so the category figures and the cash flow agree.
    const food = [3_000, 3_000, 4_000, 4_000, 5_000, 5_000];
    const shopping = [1_500, 1_500, 2_000, 2_000, 2_500, 2_500];
    const fun = [500, 500, 1_000, 1_000, 1_500, 1_500];
    const rows = food.flatMap((_, index) => {
      const ago = 6 - index;
      return [
        row(alice, ago, 1, 15_000_000, null, 'Lương'),
        row(alice, ago, 2, 5_500_000, 'housing', 'Tiền nhà'),
        row(alice, ago, 5, food[index] * 1_000, 'food', 'Đi chợ'),
        row(alice, ago, 12, shopping[index] * 1_000, 'shopping', 'Quần áo'),
        row(alice, ago, 20, fun[index] * 1_000, 'entertainment', 'Xem phim'),
      ];
    });
    rows.push(
      // The running month is not finished, so it must not count.
      row(alice, 0, 1, 90_000_000, 'shopping', 'Quần áo'),
      row(bob, 1, 5, 70_000_000, 'food', 'Tiệc'),
    );
    await prisma.transaction.createMany({ data: rows });
  });

  beforeEach(() => {
    fakeLlm.enabled = false;
    fakeLlm.complete.mockReset();
  });

  afterAll(async () => {
    await app.close();
  });

  describe('POST /savings/plans/preview', () => {
    it('reproduces the worked example and saves nothing', async () => {
      const before = await savedRows(alice.id);
      const response = await alice.agent
        .post(PREVIEW)
        .send({ targetAmount: '20000000', months: 6, name: 'Mua laptop' })
        .expect(200);
      const plan = response.body as SavingsPlanDto;

      expect(plan).toMatchObject({
        currency: 'VND',
        timezone: TIMEZONE,
        status: 'available',
        request: { name: 'Mua laptop', months: 6, targetDate: inMonths(6) },
        capacity: {
          monthlyIncome: '15000000.00',
          averageMonthlyExpense: '12500000.00',
          availableMonthly: '2000000.00',
          availableAfterCutsMonthly: '3120000.00',
          committedMonthly: '0.00',
        },
        totalCutMonthly: '1400000.00',
        uncategorisedPercent: 0,
      });
      expect(plan.cuts.map((cut) => [cut.categoryId, cut.cutMonthly, cut.limitMonthly])).toEqual([
        [categoryIds.food, '600000.00', '3400000.00'],
        [categoryIds.shopping, '500000.00', '1500000.00'],
        [categoryIds.entertainment, '300000.00', '700000.00'],
      ]);
      expect(
        plan.options.map((option) => [option.kind, option.months, option.requiredMonthly]),
      ).toEqual([
        ['REQUESTED', 6, '3333334.00'],
        ['LONGER_WITH_CUTS', 7, '2857143.00'],
        ['LONGER_WITHOUT_CUTS', 10, '2000000.00'],
        ['SMALLER_TARGET', 6, '3120000.00'],
      ]);
      expect(plan.options[0]).toMatchObject({ result: 'TIGHT', bufferUsedMonthly: '213334.00' });
      expect(await savedRows(alice.id)).toEqual(before);
    });

    it('recalculates without a category the user keeps', async () => {
      const response = await alice.agent
        .post(PREVIEW)
        .send({ targetAmount: '20000000', months: 6, fixedCategoryIds: [categoryIds.food] })
        .expect(200);

      expect(response.body).toMatchObject({ totalCutMonthly: '800000.00' });
    });

    it('sets aside what an active goal already needs', async () => {
      const goal = await prisma.savingsGoal.create({
        data: {
          userId: alice.id,
          name: 'Du lịch',
          targetAmount: new Prisma.Decimal(3_000_000),
          currency: 'VND',
          targetDate: new Date(`${inMonths(3)}T00:00:00.000Z`),
        },
      });
      try {
        const response = await alice.agent
          .post(PREVIEW)
          .send({ targetAmount: '6000000', months: 6 })
          .expect(200);
        // 3,000,000 over three months; 2,000,000 − 1,000,000 stays free.
        expect(response.body).toMatchObject({
          capacity: { committedMonthly: '1000000.00', availableMonthly: '1000000.00' },
        });
      } finally {
        await prisma.savingsGoal.delete({ where: { id: goal.id } });
      }
    });

    it('never uses another user and withholds what it cannot support', async () => {
      const response = await bob.agent
        .post(PREVIEW)
        .send({ targetAmount: '20000000', months: 6 })
        .expect(200);

      expect(response.body).toMatchObject({
        status: 'insufficient_data',
        reason: 'no_income',
        capacity: null,
        cuts: [],
        cutsWithheld: 'too_few_months',
        options: [{ requiredMonthly: '3333334.00', result: null }],
      });
    });

    it.each([
      {},
      { targetAmount: '0', months: 6 },
      { targetAmount: '20000000' },
      { targetAmount: '20000000', months: 0 },
      { targetAmount: '20000000', months: 601 },
      { targetAmount: '20000000', months: 6, targetDate: '2099-01-01' },
      { targetAmount: '20000000', targetDate: '2020-01-01' },
      { targetAmount: '20000000', months: 6, fixedCategoryIds: ['x'] },
      { targetAmount: '20000000', months: 6, userId: 'someone-else' },
    ])('rejects %j', async (body) => {
      await alice.agent.post(PREVIEW).send(body).expect(400);
    });

    it('requires a signed-in user', async () => {
      await request(app.getHttpServer()).post(PREVIEW).send({}).expect(401);
    });
  });

  describe.each([false, true])('chat with the model %s', (enabled) => {
    beforeEach(() => {
      fakeLlm.enabled = enabled;
    });
    const source = enabled ? 'AI' : 'FALLBACK';
    const modelSays = (text: string) =>
      fakeLlm.complete.mockResolvedValue({
        text: JSON.stringify({ reply: text, referenceKeys: ['capacity'] }),
        model: 'claude-opus-5-5',
      });

    it('scenario 1: plans a new goal after a yes and keeps the card', async () => {
      const before = await savedRows(alice.id);
      const chat = await startChat(alice);

      const reading = await chat.say(LAPTOP);
      expect(reading.content).toContain('20.000.000 VND cho “Mua laptop” trong 6 tháng');
      expect(savingsReply(reading)).toMatchObject({
        intent: 'PLAN',
        plan: null,
        planConfirmation: { months: 6, targetDate: inMonths(6) },
      });
      expect(fakeLlm.complete).not.toHaveBeenCalled();

      modelSays('Bạn cần 3.333.334 VND mỗi tháng, và 7 tháng thì an toàn hơn.');
      const answer = await chat.say('Đúng rồi');
      const reply = savingsReply(answer);
      expect(reply).toMatchObject({ intent: 'PLAN', source });
      expect(answer.content).toContain('3.333.334 VND');
      expect(reply.plan?.options[0]).toMatchObject({
        result: 'TIGHT',
        bufferUsedMonthly: '213334.00',
      });

      const history = await alice.agent
        .get(`/api/v1/ai/conversations/${chat.id}/messages`)
        .expect(200);
      const stored = (history.body as AiMessageListDto).items.at(-1)!;
      expect(savingsReply(stored).plan).toEqual(reply.plan);
      expect(await savedRows(alice.id)).toEqual(before);

      // A follow-up reuses the confirmed goal.
      const longer = savingsReply(await chat.say('Còn 7 tháng thì sao?'));
      expect(longer.plan?.options[0]).toMatchObject({
        months: 7,
        result: 'ACHIEVABLE_WITH_CUTS',
      });
    });

    it('scenario 2: shows where to spend less and explains one category', async () => {
      const chat = await startChat(alice);
      modelSays('Bạn có thể giảm tối đa 1.400.000 VND mỗi tháng.');

      const answer = await chat.say('Tháng sau tôi nên giảm chi ở đâu?');
      expect(savingsReply(answer)).toMatchObject({
        intent: 'REDUCE_SPENDING',
        source,
        plan: { request: null, totalCutMonthly: '1400000.00' },
      });
      expect(answer.content).toContain('1.400.000 VND');

      modelSays('Ăn uống thường ở mức 4.000.000 VND, tháng thấp 3.000.000 VND.');
      const why = await chat.say('Tại sao lại là ăn uống?');
      expect(savingsReply(why)).toMatchObject({ intent: 'REDUCE_SPENDING', source, plan: null });
      expect(why.content).toContain('4.000.000 VND');
      expect(why.content).toContain('3.000.000 VND');
    });

    it('scenario 3: lets the analyst answer a health question', async () => {
      const chat = await startChat(alice);
      modelSays('Đây là nhận xét về sức khỏe tài chính.');

      const answer = await chat.say('Tình hình sức khỏe tài chính của tôi thế nào?');
      expect(answer.metadata).toMatchObject({
        assistantType: 'ANALYTICS',
        reply: { intent: 'HEALTH' },
      });
      expect(answer.content.length).toBeGreaterThan(0);
    });
  });

  it('drops a model answer with a figure that is not in the plan', async () => {
    fakeLlm.enabled = true;
    fakeLlm.complete.mockResolvedValue({
      text: JSON.stringify({ reply: 'Chỉ cần góp 2.500.001 VND mỗi tháng.', referenceKeys: [] }),
      model: 'claude-opus-5-5',
    });
    const chat = await startChat(alice);
    await chat.say(LAPTOP);

    const answer = await chat.say('Đúng');
    expect(answer.content).not.toContain('2.500.001');
    expect(savingsReply(answer)).toMatchObject({
      source: 'FALLBACK',
      disclosure: { fallbackReason: 'invalid_response' },
    });
    expect(savingsReply(answer).plan?.options[0].requiredMonthly).toBe('3333334.00');
  });
});
