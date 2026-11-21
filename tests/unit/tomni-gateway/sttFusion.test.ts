import { describe, expect, it } from 'vitest';

import {
  applyFusion,
  correctionBGuarded,
  emptyFusionMemory,
  filterLoopsV2,
  learnFusion,
  recordFusionAnswer,
  suggestFusion,
} from '@process/services/telegram/sttFusion';

describe('sttFusion A+C word-level memory', () => {
  it('does not ask from a single observation in an unfamiliar context', () => {
    const memory = emptyFusionMemory();
    learnFusion(memory, 'mở tôm ni lên', 'mở tomni lên');
    expect(suggestFusion(memory, 'xem lỗi của tôm ni').filter(s => s.decision === 'ask')).toHaveLength(0);
  });

  it('asks in a longer sentence once the word was confirmed twice and a stored neighbour matches', () => {
    const memory = emptyFusionMemory();
    learnFusion(memory, 'mở tôm ni lên', 'mở tomni lên');
    learnFusion(memory, 'chạy kiểm thử tôm ni', 'chạy kiểm thử tomni');
    const asked = suggestFusion(memory, 'xem lỗi của kiểm thử tôm ni nhé').filter(s => s.decision === 'ask');
    expect(asked).toHaveLength(1);
    expect(applyFusion('xem lỗi của kiểm thử tôm ni nhé', asked)).toBe('xem lỗi của kiểm thử tomni nhé');
  });

  it('does not ask for the same heard word when none of the learned neighbours match', () => {
    const memory = emptyFusionMemory();
    learnFusion(memory, 'mở tôm ni lên', 'mở tomni lên');
    learnFusion(memory, 'chạy kiểm thử tôm ni', 'chạy kiểm thử tomni');
    expect(suggestFusion(memory, 'xem lỗi của tôm ni')).toHaveLength(0);
  });

  it('asks for on -> ăn between the learned neighbours but not in an unrelated sentence', () => {
    const memory = emptyFusionMemory();
    learnFusion(memory, 'tôi on cơm', 'tôi ăn cơm');
    learnFusion(memory, 'tôi on cơm', 'tôi ăn cơm');
    const asks = (text: string) => suggestFusion(memory, text).filter(s => s.decision === 'ask');
    expect(asks('hôm nay tôi on cơm với bạn')).toHaveLength(1);
    expect(asks('bạn on cơm chưa')).toHaveLength(1);
    expect(asks('bật nút on lên')).toHaveLength(0);
    expect(asks('cái on này hỏng')).toHaveLength(0);
  });

  it('keeps the old behaviour for a one-word entry that has no neighbour', () => {
    const memory = emptyFusionMemory();
    learnFusion(memory, 'tôm ni', 'tomni');
    learnFusion(memory, 'tôm ni', 'tomni');
    expect(suggestFusion(memory, 'xem lỗi của tôm ni').filter(s => s.decision === 'ask')).toHaveLength(1);
  });

  it('lets "một" become "mục" only when the learned neighbour matches', () => {
    const memory = emptyFusionMemory();
    learnFusion(memory, 'mở thư một', 'mở thư mục');
    const sug = (text: string) => suggestFusion(memory, text);
    expect(sug('tạo thư một mới').filter(s => s.decision === 'ask')).toHaveLength(1); // learned neighbour "thư" matches
    expect(sug('mở cửa một mới')).toHaveLength(0);
    const ok = suggestFusion(memory, 'hãy mở thư một').filter(s => s.decision === 'ask');
    expect(ok).toHaveLength(1);
    expect(applyFusion('hãy mở thư một', ok)).toBe('hãy mở thư mục');
    expect(sug('tăng lên một')).toHaveLength(0);
    expect(sug('lúc một giờ')).toHaveLength(0);
    expect(sug('tăng âm lượng lên một mức')).toHaveLength(0);
  });

  it('never replaces a spoken number with another number or touches real digits', () => {
    const memory = emptyFusionMemory();
    learnFusion(memory, 'mở thư một', 'mở thư hai');
    expect(suggestFusion(memory, 'hãy mở thư một')).toHaveLength(0);
    learnFusion(memory, 'đặt 5 phút', 'đặt 6 phút');
    expect(suggestFusion(memory, 'đặt 5 phút')).toHaveLength(0);
  });

  it('stops asking about a common word that is usually right', () => {
    const memory = emptyFusionMemory();
    learnFusion(memory, 'xem tháng này', 'xem trang này');
    for (let i = 0; i < 6; i++) learnFusion(memory, 'báo cáo tháng này', 'báo cáo tháng này');
    expect(suggestFusion(memory, 'doanh thu tháng này').filter(s => s.decision === 'ask')).toHaveLength(0);
  });

  it('weakens a correction after rejections', () => {
    const memory = emptyFusionMemory();
    learnFusion(memory, 'mở tôm ni lên', 'mở tomni lên');
    learnFusion(memory, 'chạy tôm ni', 'chạy tomni');
    const [first] = suggestFusion(memory, 'xem chạy tôm ni');
    expect(first.decision).toBe('ask');
    recordFusionAnswer(memory, first, false);
    recordFusionAnswer(memory, first, false);
    expect(suggestFusion(memory, 'xem chạy tôm ni').filter(s => s.decision === 'ask')).toHaveLength(0);
  });
});

describe('sttFusion D2 loop filter', () => {
  it('removes an edge loop entirely and keeps legitimate repeats', () => {
    expect(filterLoopsV2('eo eoe eo eoe eo eoe mở trình duyệt').text).toBe('mở trình duyệt');
    expect(filterLoopsV2('mở trình duyệt eo eo eo eo eo').text).toBe('mở trình duyệt');
    for (const legit of ['rồi rồi tôi hiểu', 'ha ha ha', 'mở chrome mở chrome', 'tăng 1 1 1 đơn vị', 'xin chào xin chào các bạn']) {
      expect(filterLoopsV2(legit).changed).toBe(false);
    }
  });

  it('drops a stock sign-off only when it is the trailing phrase', () => {
    expect(filterLoopsV2('mở thư mục cảm ơn các bạn đã theo dõi').text).toBe('mở thư mục');
    expect(filterLoopsV2('cảm ơn bạn').changed).toBe(false);
  });
});

describe('sttFusion B guard', () => {
  const history = ['nhắc tôi họp lúc bảy giờ', 'mở thư mục dự án alpha'];
  it('keeps mishearing-sized repairs and blocks changed parameters', () => {
    expect(correctionBGuarded('nhắc tôi họp lúc bảy giờ nhé', history)?.text).toBe('nhắc tôi họp lúc bảy giờ');
    expect(correctionBGuarded('nhắc tôi họp lúc tám giờ', history)).toBeUndefined();
    expect(correctionBGuarded('mở thư mục dự án beta', history)).toBeUndefined();
  });
});
