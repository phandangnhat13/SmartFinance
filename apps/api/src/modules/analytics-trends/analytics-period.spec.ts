import { resolveAnalyticsPeriod } from './analytics-period';

const TZ = 'Asia/Ho_Chi_Minh';

describe('resolveAnalyticsPeriod', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const at = (iso: string) => jest.setSystemTime(new Date(iso));

  it('compares a running month with the same days of the previous month', () => {
    at('2025-06-10T05:00:00.000Z');

    const { current, previous } = resolveAnalyticsPeriod({ period: 'month' }, TZ);

    expect(current).toMatchObject({ label: '2025-06', from: '2025-06-01', to: '2025-06-30' });
    expect(previous).toMatchObject({
      label: '2025-05',
      from: '2025-05-01',
      to: '2025-05-10',
      partial: true,
      // Local midnight after 10 May in UTC+7.
      endExclusive: new Date('2025-05-10T17:00:00.000Z'),
    });
  });

  it('uses the local day, not the UTC day', () => {
    // 18:00 UTC on 10 June is already 11 June in Ho Chi Minh City.
    at('2025-06-10T18:00:00.000Z');

    expect(resolveAnalyticsPeriod({ period: 'month' }, TZ).previous.to).toBe('2025-05-11');
  });

  it('stops at the end of a shorter previous month', () => {
    at('2025-03-31T05:00:00.000Z');

    expect(resolveAnalyticsPeriod({ period: 'month' }, TZ).previous).toMatchObject({
      from: '2025-02-01',
      to: '2025-02-28',
    });
  });

  it('keeps full calendar months when the requested month has ended', () => {
    at('2025-06-10T05:00:00.000Z');

    const { previous } = resolveAnalyticsPeriod({ period: 'month', month: '2025-05' }, TZ);

    expect(previous).toMatchObject({ from: '2025-04-01', to: '2025-04-30' });
    expect(previous).not.toHaveProperty('partial');
  });

  it('applies the same rule to a running quarter and a running year', () => {
    at('2025-05-20T05:00:00.000Z');

    expect(resolveAnalyticsPeriod({ period: 'quarter' }, TZ).previous).toMatchObject({
      label: '2025-Q1',
      from: '2025-01-01',
      to: '2025-02-20',
      partial: true,
    });
    expect(resolveAnalyticsPeriod({ period: 'year' }, TZ).previous).toMatchObject({
      label: '2024',
      from: '2024-01-01',
      to: '2024-05-20',
      partial: true,
    });
  });
});
