import {
  extractAmounts,
  extractDate,
  extractDurationMonths,
  interpretScenario,
  matchGoal,
  normalizeText,
} from './savings-intent';

const GOALS = [
  { id: 'g1', name: 'Du lịch', status: 'ACTIVE' },
  { id: 'g2', name: 'Mua laptop', status: 'ACTIVE' },
];
const TODAY = '2026-10-30';

describe('savings-intent', () => {
  describe('normalizeText', () => {
    it('strips Vietnamese diacritics and lower-cases', () => {
      expect(normalizeText('  Góp 3 TRIỆU  ')).toBe('gop 3 trieu');
      expect(normalizeText('Đổi mục tiêu')).toBe('doi muc tieu');
    });
  });

  describe('extractAmounts', () => {
    it('reads triệu and nghìn scales', () => {
      expect(extractAmounts('góp 3 triệu mỗi tháng')).toEqual([3_000_000]);
      expect(extractAmounts('để dành 500 nghìn')).toEqual([500_000]);
      expect(extractAmounts('góp 1,5 triệu')).toEqual([1_500_000]);
    });

    it('reads currency amounts with separators and bare large numbers', () => {
      expect(extractAmounts('góp 2.000.000đ mỗi tháng')).toEqual([2_000_000]);
      expect(extractAmounts('mục tiêu 15.000.000 VND')).toEqual([15_000_000]);
      expect(extractAmounts('góp 2000000')).toEqual([2_000_000]);
    });

    it('returns nothing when there is no amount', () => {
      expect(extractAmounts('tại sao mục tiêu này chậm?')).toEqual([]);
    });
  });

  describe('extractDate', () => {
    it('parses ISO and Vietnamese day-first dates in the future', () => {
      expect(extractDate('dời sang 2027-06-30', TODAY)).toBe('2027-06-30');
      expect(extractDate('dời sang 30/06/2027', TODAY)).toBe('2027-06-30');
    });

    it('rejects invalid or past dates instead of guessing', () => {
      expect(extractDate('dời sang 31/02/2027', TODAY)).toBeNull();
      expect(extractDate('dời sang 01/01/2025', TODAY)).toBeNull();
    });
  });

  describe('matchGoal', () => {
    it('matches the longest goal name and falls back to the only active goal', () => {
      expect(matchGoal('góp cho mục tiêu Mua laptop', GOALS).goal?.id).toBe('g2');
      expect(
        matchGoal('góp thêm', [{ id: 'only', name: 'Quỹ khẩn cấp', status: 'ACTIVE' }]).goal?.id,
      ).toBe('only');
      expect(matchGoal('góp thêm', GOALS).goal).toBeNull();
    });
  });

  describe('interpretScenario', () => {
    it('understands a monthly amount for a named goal', () => {
      const result = interpretScenario(
        'Nếu tôi góp 3 triệu mỗi tháng cho mục tiêu Du lịch thì sao?',
        GOALS,
        TODAY,
      );
      expect(result.scenario).toBe('MONTHLY_AMOUNT');
      expect(result.monthlyAmount).toBe('3000000');
      expect(result.goalId).toBe('g1');
      expect(result.confidence).toBe('high');
      expect(result.clarification).toBeNull();
    });

    it('understands a new deadline', () => {
      const result = interpretScenario('Dời hạn mục tiêu Du lịch sang 30/06/2027', GOALS, TODAY);
      expect(result.scenario).toBe('DEADLINE');
      expect(result.targetDate).toBe('2027-06-30');
      expect(result.goalId).toBe('g1');
    });

    it('understands a new target amount', () => {
      const result = interpretScenario('Đổi mục tiêu Mua laptop thành 15.000.000', GOALS, TODAY);
      expect(result.scenario).toBe('TARGET_AMOUNT');
      expect(result.targetAmount).toBe('15000000');
      expect(result.goalId).toBe('g2');
    });

    it('understands a multi-goal budget', () => {
      const result = interpretScenario(
        'Nếu mỗi tháng tôi có 5 triệu để phân bổ cho tất cả mục tiêu',
        GOALS,
        TODAY,
      );
      expect(result.scenario).toBe('MULTI_GOAL_BUDGET');
      expect(result.budget).toBe('5000000');
    });

    it('asks which goal when the goal is ambiguous', () => {
      const result = interpretScenario('Nếu góp 2.000.000 mỗi tháng thì sao?', GOALS, TODAY);
      expect(result.scenario).toBeNull();
      expect(result.clarification).toContain('mục tiêu nào');
      expect(result.looksLikeScenario).toBe(true);
    });

    it('asks for a date when the deadline is missing', () => {
      const result = interpretScenario('Dời hạn mục tiêu Du lịch', GOALS, TODAY);
      expect(result.scenario).toBeNull();
      expect(result.clarification).toContain('ngày');
    });

    it('asks for a concrete amount when none is present', () => {
      const result = interpretScenario('Nếu tôi tiết kiệm thêm thì sao?', GOALS, TODAY);
      expect(result.scenario).toBeNull();
      expect(result.clarification).toContain('số tiền');
    });

    it('treats a plain question as data, not a scenario', () => {
      const result = interpretScenario('Mục tiêu nào nên ưu tiên?', GOALS, TODAY);
      expect(result.scenario).toBeNull();
      expect(result.looksLikeScenario).toBe(false);
    });
  });

  describe('extractDurationMonths', () => {
    it.each([
      ['trong 6 tháng', 6],
      ['trong vòng 18 tháng', 18],
      ['sau 1 năm', 12],
      ['trong 1,5 năm', 18],
      ['trong 1 năm rưỡi', 18],
      ['trong nửa năm', 6],
      ['trong sáu tháng', 6],
      ['6 tháng nữa', 6],
    ])('reads "%s" as %d months', (text, months) => {
      expect(extractDurationMonths(`Tôi muốn tiết kiệm 20 triệu ${text}`)).toBe(months);
    });

    it.each([
      'Trong 6 tháng qua tôi tiết kiệm được 20 triệu',
      'Chi tiêu trong 3 tháng gần nhất',
      'Góp 3 triệu mỗi tháng',
      'Tiết kiệm từ tháng 6',
    ])('does not read a plan length from "%s"', (text) => {
      expect(extractDurationMonths(text)).toBeNull();
    });
  });

  describe('new goals', () => {
    const ONE_GOAL = [{ id: 'fund', name: 'Quỹ dự phòng', status: 'ACTIVE' }];

    it.each([
      'Tôi muốn tiết kiệm 20 triệu để mua laptop trong 6 tháng',
      'Tôi muốn mua laptop 20 triệu trong 6 tháng',
      'Tôi muốn tiết kiệm 20 triệu để mua laptop',
      'Tôi muốn có 20 triệu trước 30/06/2027',
      'Đặt mục tiêu tiết kiệm 20 triệu trong 6 tháng',
      'Tôi nên tiết kiệm bao nhiêu mỗi tháng để mua laptop 20 triệu trong 6 tháng?',
    ])('never assigns "%s" to the only active goal', (message) => {
      const result = interpretScenario(message, ONE_GOAL, TODAY);
      expect(result.scenario).toBeNull();
      expect(result.monthlyAmount).toBeNull();
      expect(result.goalId).toBeNull();
      expect(result.looksLikeScenario).toBe(true);
      expect(result.clarification).toContain('20.000.000');
      expect(result.clarification).toContain('mục tiêu mới');
    });

    it('repeats the duration it understood', () => {
      const result = interpretScenario(
        'Tôi muốn tiết kiệm 20 triệu để mua laptop trong 6 tháng',
        ONE_GOAL,
        TODAY,
      );
      expect(result.clarification).toContain('6 tháng');
    });

    it('does not ask "which goal" when the user has none', () => {
      const result = interpretScenario(
        'Tôi muốn tiết kiệm 20 triệu để mua laptop trong 6 tháng',
        [],
        TODAY,
      );
      expect(result.scenario).toBeNull();
      expect(result.clarification).not.toContain('mục tiêu nào');
      expect(result.clarification).toContain('mục tiêu mới');
    });

    it('asks whether a total over a period is a total or a monthly amount for a named goal', () => {
      const result = interpretScenario(
        'Tiết kiệm 20 triệu trong 6 tháng cho mục tiêu Du lịch',
        GOALS,
        TODAY,
      );
      expect(result.scenario).toBeNull();
      expect(result.goalId).toBe('g1');
      expect(result.clarification).toContain('mỗi tháng');
    });

    it.each([
      ['Góp 3 triệu mỗi tháng trong 6 tháng', '3000000'],
      ['Nếu góp 3 triệu mỗi tháng trong 12 tháng thì được bao nhiêu?', '3000000'],
      ['Nếu mỗi tháng tôi để dành 2 triệu thì sao?', '2000000'],
      ['Góp 2.000.000đ/tháng', '2000000'],
      ['Tôi muốn góp 3 triệu', '3000000'],
      ['Tôi muốn góp định kỳ 3 triệu', '3000000'],
      // "tháng tôi" (I, per month) must not be read as "tháng tới" (next month).
      ['Một tháng tôi góp 3 triệu', '3000000'],
    ])('still reads "%s" as a monthly amount for the only goal', (message, amount) => {
      const result = interpretScenario(message, ONE_GOAL, TODAY);
      expect(result.scenario).toBe('MONTHLY_AMOUNT');
      expect(result.monthlyAmount).toBe(amount);
      expect(result.goalId).toBe('fund');
    });

    it('still changes the target of the only goal when asked to', () => {
      const result = interpretScenario(
        'Tôi muốn đổi mục tiêu tiết kiệm thành 20 triệu',
        ONE_GOAL,
        TODAY,
      );
      expect(result.scenario).toBe('TARGET_AMOUNT');
      expect(result.goalId).toBe('fund');
    });
  });

  describe('advice questions', () => {
    it.each([
      'Tôi nên tiết kiệm bao nhiêu mỗi tháng?',
      'Làm sao để tiết kiệm nhiều hơn?',
      'Vì sao chưa đủ dữ liệu?',
      'Tôi có nên để dành nhiều hơn không?',
      'Tôi có 5 triệu thì nên làm gì?',
      'Tiết kiệm được 5 triệu rồi thì làm gì tiếp?',
    ])('does not mistake "%s" for an incomplete scenario', (message) => {
      const result = interpretScenario(message, [GOALS[0]], TODAY);
      expect(result.scenario).toBeNull();
      expect(result.looksLikeScenario).toBe(false);
    });
  });
});
