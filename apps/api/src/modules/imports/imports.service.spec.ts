import { BadRequestException, ConflictException } from '@nestjs/common';
import type { PrismaService } from '../../common/prisma/prisma.service';
import { ImportsService } from './imports.service';

describe('ImportsService.purgeExpiredPreviews', () => {
  const deleteMany = jest.fn();
  const prisma = {
    importBatch: { deleteMany },
  } as unknown as PrismaService;
  const service = new ImportsService(prisma);

  beforeEach(() => {
    deleteMany.mockReset();
  });

  it('deletes only stale PREVIEW_READY batches before the cutoff', async () => {
    deleteMany.mockResolvedValue({ count: 3 });
    const now = new Date('2026-10-30T00:00:00.000Z');

    await expect(service.purgeExpiredPreviews(30, now)).resolves.toBe(3);

    expect(deleteMany).toHaveBeenCalledWith({
      where: {
        status: 'PREVIEW_READY',
        createdAt: { lt: new Date('2026-09-30T00:00:00.000Z') },
      },
    });
  });

  it('rejects a non-positive retention window without touching the database', async () => {
    await expect(service.purgeExpiredPreviews(0)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.purgeExpiredPreviews(Number.NaN)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(deleteMany).not.toHaveBeenCalled();
  });
});

describe('ImportsService.commit', () => {
  function makeBatch() {
    return {
      id: 'batch-1',
      userId: 'user-1',
      fileName: 'thang-10.csv',
      status: 'PREVIEW_READY',
      totalRows: 1,
      validRows: 1,
      invalidRows: 0,
      importedRows: 0,
      duplicateRows: 0,
      errorMessage: null,
      createdAt: new Date('2026-10-30T00:00:00.000Z'),
      completedAt: null,
      rows: [
        {
          rowNumber: 1,
          status: 'VALID',
          parsedData: {
            accountId: 'account-1',
            categoryId: 'category-1',
            type: 'EXPENSE',
            amount: '25000.00',
            currency: 'VND',
            description: 'Cà phê',
            note: null,
            occurredAt: '2026-10-29T03:00:00.000Z',
            importHash: 'hash-1',
          },
        },
      ],
    };
  }

  function makePrisma(options: { claimed: number; created?: number }) {
    const tx = {
      importBatch: {
        updateMany: jest.fn(async () => ({ count: options.claimed })),
        update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({
          ...makeBatch(),
          status: 'COMPLETED',
          importedRows: options.created ?? 1,
          duplicateRows: Number(data.duplicateRows ?? 0),
          completedAt: new Date('2026-10-30T01:00:00.000Z'),
        })),
      },
      transaction: { createMany: jest.fn(async () => ({ count: options.created ?? 1 })) },
      importRow: { updateMany: jest.fn(async () => ({ count: 1 })) },
    };
    const prisma = {
      importBatch: {
        findFirst: jest.fn(async () => makeBatch()),
        updateMany: jest.fn(async () => ({ count: options.claimed })),
        update: jest.fn(),
      },
      $transaction: jest.fn(async (callback: (client: typeof tx) => unknown) => callback(tx)),
    } as unknown as PrismaService;
    return { prisma, tx };
  }

  it('claims the batch conditionally before writing any transaction', async () => {
    const { prisma, tx } = makePrisma({ claimed: 1 });
    const service = new ImportsService(prisma);

    await service.commit('user-1', 'batch-1');

    expect(tx.importBatch.updateMany).toHaveBeenCalledWith({
      where: { id: 'batch-1', userId: 'user-1', status: 'PREVIEW_READY' },
      data: { status: 'IMPORTING' },
    });
    expect(tx.transaction.createMany).toHaveBeenCalledTimes(1);
    expect(tx.importRow.updateMany).toHaveBeenCalledWith({
      where: { batchId: 'batch-1', status: 'VALID' },
      data: { status: 'IMPORTED' },
    });
    expect(prisma.importBatch.updateMany).not.toHaveBeenCalled();
  });

  it('rejects a concurrent commit without touching the completed batch', async () => {
    const { prisma, tx } = makePrisma({ claimed: 0 });
    const service = new ImportsService(prisma);

    await expect(service.commit('user-1', 'batch-1')).rejects.toBeInstanceOf(ConflictException);

    expect(tx.transaction.createMany).not.toHaveBeenCalled();
    // The failure marker is itself conditional: a batch another request
    // already completed must keep its status and counts.
    expect(prisma.importBatch.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'batch-1',
        userId: 'user-1',
        status: { in: ['PREVIEW_READY', 'IMPORTING'] },
      },
      data: expect.objectContaining({ status: 'FAILED' }),
    });
  });
});
