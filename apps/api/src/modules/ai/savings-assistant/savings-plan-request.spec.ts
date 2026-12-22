import { extractPurpose, interpretScenario } from './savings-intent';
import {
  asksAboutFinancialHealth,
  asksToSpendLess,
  confirmationMessage,
  readPlanTurn,
  spendingCategoryAsked,
} from './savings-plan-request';

const TODAY = '2026-12-23';
const GOALS = [{ id: 'fund', name: 'Quỹ dự phòng', status: 'ACTIVE' }];

/** Plays the user's side of a conversation; the last message is the current one. */
function turn(...messages: string[]) {
  const history = messages.slice(0, -1).flatMap((content) => [
    { role: 'user' as const, content },
    // What the assistant said must never be read as the user's own words.
    { role: 'assistant' as const, content: 'Bạn muốn có 99 triệu trong 9 tháng để mua ô tô?' },
  ]);
  return readPlanTurn(messages[messages.length - 1], history, GOALS, TODAY);
}

describe('readPlanTurn', () => {
  const ASK = 'Tôi muốn tiết kiệm 20 triệu để mua laptop trong 6 tháng';
  const LAPTOP = { targetAmount: 20_000_000, months: 6, targetDate: null, name: 'Mua laptop' };

  it('asks for a yes before planning anything', () => {
    expect(turn(ASK)).toEqual({ kind: 'confirm', reading: LAPTOP });
  });

  it.each(['Đúng', 'đúng rồi', 'Đúng rồi!', 'dung roi', 'Ok', 'Vâng ạ', 'Đồng ý.', 'Xác nhận'])(
    'takes "%s" as a yes',
    (answer) => {
      expect(turn(ASK, answer)).toEqual({ kind: 'confirmed', reading: LAPTOP });
    },
  );

  // "Dừng" (stop) and "đừng" (don't) lose their accents to the same letters.
  it.each(['Dừng lại', 'Đừng', 'dung lai', 'Không', 'Đúng là tôi chưa biết', 'xin chào'])(
    'does not take "%s" as a yes',
    (answer) => {
      expect(turn(ASK, answer)).toBeNull();
    },
  );

  it('does not treat a yes without a question as a plan', () => {
    expect(turn('Đúng')).toBeNull();
    expect(turn(ASK, 'Mục tiêu nào nên ưu tiên nhất?', 'Đúng')).toBeNull();
  });

  it('asks for the missing deadline and merges the answer', () => {
    const open = 'Tôi muốn tiết kiệm 20 triệu để mua laptop';
    expect(turn(open)).toEqual({
      kind: 'ask_deadline',
      reading: { ...LAPTOP, months: null },
    });
    expect(turn(open, '6 tháng')).toEqual({ kind: 'confirm', reading: LAPTOP });
    expect(turn(open, 'khoảng nửa năm', 'đúng')).toEqual({ kind: 'confirmed', reading: LAPTOP });
    expect(turn(open, 'trước 30/06/2027')).toEqual({
      kind: 'confirm',
      reading: { ...LAPTOP, months: null, targetDate: '2027-06-30' },
    });
    // A yes does not fill the gap.
    expect(turn(open, 'đúng')).toMatchObject({ kind: 'ask_deadline' });
  });

  it('corrects the amount or the deadline and asks again', () => {
    expect(turn(ASK, '15 triệu thôi')).toEqual({
      kind: 'confirm',
      reading: { ...LAPTOP, targetAmount: 15_000_000 },
    });
    expect(turn(ASK, '15 triệu trong 8 tháng')).toEqual({
      kind: 'confirm',
      reading: { ...LAPTOP, targetAmount: 15_000_000, months: 8 },
    });
  });

  it('answers a variation of a confirmed plan at once', () => {
    expect(turn(ASK, 'Đúng', 'Còn 8 tháng thì sao?')).toEqual({
      kind: 'confirmed',
      reading: { ...LAPTOP, months: 8 },
    });
  });

  it('leaves a monthly amount to the simulator', () => {
    expect(turn(ASK, 'Nếu góp 2 triệu mỗi tháng thì sao?')).toBeNull();
    expect(turn('Nếu tôi góp 3 triệu mỗi tháng thì sao?')).toBeNull();
  });

  it.each([
    LAPTOP,
    { ...LAPTOP, name: null },
    { ...LAPTOP, months: null, targetDate: '2027-06-30' },
    { targetAmount: 1_500_000, months: 1, targetDate: null, name: 'Quỹ khẩn cấp' },
    { targetAmount: 350_000_000, months: 60, targetDate: null, name: 'Sửa nhà cho bố mẹ' },
  ])('reads its own confirmation sentence back: %j', (reading) => {
    const sentence = confirmationMessage(reading, 'VND');
    expect(turn(sentence)).toEqual({ kind: 'confirmed', reading });
  });
});

describe('extractPurpose', () => {
  it.each([
    ['Tôi muốn tiết kiệm 20 triệu để mua laptop trong 6 tháng', 'Mua laptop'],
    ['Tôi muốn mua laptop 20 triệu trong 6 tháng', 'Mua laptop'],
    ['toi muon mua xe may gia 40 trieu', 'Mua xe may'],
    ['Để dành 30 triệu đi du lịch Đà Lạt trước 30/06/2027', 'Đi du lịch Đà Lạt'],
    ['Cần 50 triệu cho quỹ khẩn cấp trong 1 năm', 'Quỹ khẩn cấp'],
    ['Lập kế hoạch cho tôi có 20 triệu trong 6 tháng', null],
    ['Tôi muốn có 20 triệu trong 6 tháng', null],
    ['Tôi cần 2 tỷ để mua nhà cho gia đình trong 5 năm', 'Mua nhà cho gia đình'],
  ])('reads "%s" as %s', (message, name) => {
    expect(extractPurpose(message)).toBe(name);
  });
});

describe('asksToSpendLess', () => {
  it.each([
    'Làm sao để giảm chi tiêu tháng sau?',
    'Khoản nào đang chi quá tay?',
    'Tháng sau tôi nên giảm chi ở đâu?',
    'Tôi có nên cắt giảm chi tiêu không?',
    'Tôi muốn chi ít hơn vào tháng tới',
    'Toi muon tieu it lai',
  ])('recognises "%s"', (message) => {
    expect(asksToSpendLess(message)).toBe(true);
  });

  it.each([
    'Tôi nên tiết kiệm bao nhiêu mỗi tháng?',
    'Giảm mục tiêu Du lịch xuống 10 triệu',
    'Mục tiêu nào nên ưu tiên nhất?',
  ])('leaves "%s" alone', (message) => {
    expect(asksToSpendLess(message)).toBe(false);
  });
});

describe('spendingCategoryAsked', () => {
  // The names the user sees, which differ from the classifier's own labels.
  const CATEGORIES = [
    { categoryId: '1', categoryName: 'Ăn uống', categorySlug: 'food' },
    { categoryId: '2', categoryName: 'Di chuyển', categorySlug: 'transport' },
    { categoryId: '3', categoryName: 'Nhà ở/Hóa đơn', categorySlug: 'housing' },
    { categoryId: '4', categoryName: 'Khác', categorySlug: 'other' },
    { categoryId: '5', categoryName: 'Thú cưng', categorySlug: null },
    { categoryId: null, categoryName: 'Chưa phân loại', categorySlug: null },
  ];

  it.each([
    ['Tại sao lại là ăn uống?', '1'],
    ['Vì sao nên giảm Di chuyển?', '2'],
    ['tai sao khong giam hoa don', '3'],
    ['Vì sao không giảm Thú cưng?', '5'],
    ['Tại sao hệ thống đề xuất mức tiết kiệm này?', null],
    ['Vì sao không chọn cách khác?', null],
    ['Tại sao mục tiêu Ăn uống lành mạnh bị chậm?', null],
    ['Ăn uống tháng này bao nhiêu?', null],
  ])('finds the category in "%s"', (message, id) => {
    expect(spendingCategoryAsked(message, CATEGORIES)?.categoryId ?? null).toBe(id);
  });
});

describe('asksAboutFinancialHealth', () => {
  it.each([
    ['Tình hình sức khỏe tài chính của tôi thế nào?', true],
    ['Tài chính của tôi có ổn không?', true],
    ['Điểm sức khoẻ của tôi là bao nhiêu?', true],
    // "Sức khỏe" on its own is a spending category.
    ['Tại sao nên giảm chi cho sức khỏe?', false],
    ['Tôi muốn tiết kiệm 20 triệu trong 6 tháng', false],
  ])('reads "%s" as %s', (message, expected) => {
    expect(asksAboutFinancialHealth(message)).toBe(expected);
  });
});

describe('interpretScenario', () => {
  it('reports a new goal only when it refuses to simulate one', () => {
    const reading = interpretScenario('Tôi muốn có 20 triệu trước 30/06/2027', GOALS, TODAY);
    expect(reading.scenario).toBeNull();
    expect(reading.newGoal).toEqual({
      targetAmount: 20_000_000,
      months: null,
      targetDate: '2027-06-30',
      name: null,
    });
    expect(interpretScenario('Góp 3 triệu mỗi tháng', GOALS, TODAY).newGoal).toBeNull();
  });
});
