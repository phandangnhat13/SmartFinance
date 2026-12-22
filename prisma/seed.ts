/**
 * Seed script.
 *
 * - System categories are always upserted (required by the AI taxonomy and by
 *   every user's default category list).
 * - Demo users/transactions are created ONLY when SEED_DEMO=true is passed
 *   explicitly. Nothing is deleted or overwritten.
 */
import { PrismaClient, CategoryType } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { AI_TAXONOMY } from '@smart-finance/shared-types';
import { buildDemoData, DEMO_BANK_OPENING, DEMO_CASH_OPENING } from './demo-data';

const prisma = new PrismaClient();

const SYSTEM_CATEGORY_NAMES: Record<string, string> = {
  food: 'Ăn uống',
  transport: 'Di chuyển',
  shopping: 'Mua sắm',
  housing: 'Nhà ở',
  health: 'Sức khỏe',
  entertainment: 'Giải trí',
  education: 'Giáo dục',
  transfer_fee: 'Phí chuyển khoản',
  other: 'Khác',
  salary: 'Lương',
  income_other: 'Thu nhập khác',
};

async function seedSystemCategories(): Promise<void> {
  for (const item of AI_TAXONOMY) {
    const type = item.type === 'INCOME' ? CategoryType.INCOME : CategoryType.EXPENSE;
    await prisma.category.upsert({
      where: { slug: item.slug },
      update: {
        name: SYSTEM_CATEGORY_NAMES[item.slug] ?? item.name,
        type,
        isSystem: true,
        userId: null,
      },
      create: {
        slug: item.slug,
        name: SYSTEM_CATEGORY_NAMES[item.slug] ?? item.name,
        type,
        isSystem: true,
        userId: null,
      },
    });
  }
  console.log(`Seeded ${AI_TAXONOMY.length} system categories.`);
}

async function seedDemo(): Promise<void> {
  const email = process.env.DEMO_EMAIL ?? 'demo@smartfinance.local';
  const password = process.env.DEMO_PASSWORD ?? 'Demo1234!';
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    console.log(`Demo user ${email} already exists - nothing changed.`);
    return;
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const user = await prisma.user.create({
    data: {
      email,
      passwordHash,
      displayName: 'Người dùng Demo',
      defaultCurrency: 'VND',
      timezone: 'Asia/Ho_Chi_Minh',
    },
  });

  const cash = await prisma.account.create({
    data: {
      userId: user.id,
      name: 'Tiền mặt',
      type: 'CASH',
      initialBalance: DEMO_CASH_OPENING,
      currency: 'VND',
    },
  });
  const bank = await prisma.account.create({
    data: {
      userId: user.id,
      name: 'Tài khoản ngân hàng',
      type: 'BANK',
      initialBalance: DEMO_BANK_OPENING,
      currency: 'VND',
    },
  });

  const categories = await prisma.category.findMany({ where: { isSystem: true } });
  const bySlug = new Map(categories.map((category) => [category.slug, category.id]));

  const demo = buildDemoData(new Date());
  const accountIds = { cash: cash.id, bank: bank.id };
  await prisma.transaction.createMany({
    data: demo.transactions.map(({ account, slug, ...transaction }) => ({
      ...transaction,
      userId: user.id,
      accountId: accountIds[account],
      categoryId: bySlug.get(slug) ?? null,
    })),
  });

  await prisma.budget.create({
    data: {
      userId: user.id,
      categoryId: bySlug.get('food') ?? null,
      scopeKey: bySlug.get('food') ?? 'ALL',
      name: 'Ngân sách ăn uống',
      periodStart: demo.currentMonthStart,
      periodEnd: demo.currentMonthEnd,
      limitAmount: 2_500_000,
      warningThresholds: [80, 100],
    },
  });
  await prisma.savingsGoal.create({
    data: {
      userId: user.id,
      name: 'Quỹ dự phòng',
      targetAmount: 50_000_000,
      startDate: demo.historyStart,
      targetDate: new Date(Date.UTC(demo.currentMonthStart.getUTCFullYear() + 1, 5, 30)),
      contributions: {
        create: demo.contributions.map((contribution) => ({ ...contribution, userId: user.id })),
      },
    },
  });

  console.log(`Demo data created for ${email} (password from DEMO_PASSWORD).`);
}

async function main(): Promise<void> {
  await seedSystemCategories();
  if (process.env.SEED_DEMO === 'true') {
    await seedDemo();
  } else {
    console.log('SEED_DEMO is not true - skipped demo data.');
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
