import { describe, expect, it } from 'vitest';
import {
  correctionA,
  correctionB,
  correctionC,
  preservesSttAction,
  proposeSttCorrection,
  traceSttCorrection,
} from '@process/services/telegram/sttCorrection';

const common = ['Chrome', 'browser', 'GitHub', 'Visual Studio Code', 'VS Code', 'YouTube', 'Spotify', 'lofi'];
describe('Telegram deterministic correction: A (VC), B and C retired from the live chain', () => {
  it('trace proposes nothing: A, B and C are all skipped even when vocabulary and history exist', () => {
    const context = {
      vocabulary: common,
      verifiedCommands: ['hãy mở chrome'],
      confirmedMishearings: [{ heard: 'hãy mở cơm', corrected: 'hãy mở Firefox' }],
    };
    const trace = traceSttCorrection('hãy mở cơm', context);
    expect(trace).toEqual({
      selected: undefined,
      C: { status: 'skipped' },
      A: { status: 'skipped' },
      B: { status: 'skipped' },
    });
    expect(proposeSttCorrection('hãy mở cơm', context)).toBeUndefined();
    // The retired functions still work when called directly.
    expect(correctionA('hãy mở cơm', common)).toMatchObject({ source: 'A', text: 'hãy mở chrome' });
  });

  it('retired C is not used live; it still replays an exact confirmed mishearing when called directly', () => {
    const history = [{ heard: 'Hãy mở cơm', corrected: 'Hãy mở Chrome' }];
    expect(correctionC('hãy mở cơm.', history)).toMatchObject({ source: 'C', text: 'Hãy mở Chrome' });
    expect(correctionC('hãy mở crom của mẹ', history)).toBeUndefined();
    expect(
      proposeSttCorrection('hãy mở cơm.', {
        confirmedMishearings: history,
        vocabulary: ['Firefox'],
        verifiedCommands: ['hãy mở Firefox'],
      })
    ).toBeUndefined();
  });

  it('A uses phonetic transcription of English words and Vietnamese hearing with context', () => {
    expect(correctionA('hãy mở cơm', common)).toMatchObject({ text: 'hãy mở chrome', source: 'A' });
    expect(correctionA('mở kìm vị trơm.', common)).toMatchObject({ text: 'mở kìm vị chrome.', source: 'A' });
    expect(correctionA('ăn cơm', common)).toBeUndefined();
    expect(correctionA('khóa màn hình', common)).toBeUndefined();
    expect(correctionA('mở Chrome', common)).toBeUndefined();
  });

  it('A does not invent or alter action verbs or negation', () => {
    expect(preservesSttAction('hãy mở chrome', 'hãy đóng chrome')).toBe(false);
    expect(preservesSttAction('không xóa chrome', 'xóa chrome')).toBe(false);
    expect(correctionA('đừng mở cơm', common)?.text).not.toEqual('mở chrome');
  });

  it('B compares entire prior command, can use phonetic distance, and rejects changed action', () => {
    expect(correctionB('hãy mở cơm', ['hãy mở chrome'])).toMatchObject({ source: 'B', text: 'hãy mở chrome' });
    expect(correctionB('hãy đóng chrome', ['hãy mở chrome'])).toBeUndefined();
    expect(correctionB('hãy không mở chrome', ['hãy mở chrome'])).toBeUndefined();
  });

  it('B abstains when two different commands are equally plausible', () => {
    expect(correctionB('mở cơm', ['mở Chrome', 'mở com'])).toBeUndefined();
  });

  it('complete Chrome mishearing: A, B and C work directly but none is live', () => {
    const heard = 'mở kìm vị cơm';
    const command = 'mở trình duyệt Chrome';
    const vocabulary = ['Chrome', 'browser'];
    const withConfirmed = {
      vocabulary,
      verifiedCommands: [command],
      confirmedMishearings: [{ heard, corrected: command }],
    };
    // A successful command alone does not create C's exact (misheard -> corrected) mapping.
    expect(correctionC(heard, [])).toBeUndefined();
    expect(correctionA(heard, vocabulary)).toMatchObject({ source: 'A', text: 'mở kìm vị chrome' });
    // B cannot robustly recover both Vietnamese words at once.
    expect(correctionB(heard, [command])).toBeUndefined();
    expect(correctionC(heard, withConfirmed.confirmedMishearings)).toMatchObject({ source: 'C', text: command });
    // The live trace ignores all of them.
    const live = traceSttCorrection(heard, withConfirmed);
    expect(live.selected).toBeUndefined();
    expect(live.A).toEqual({ status: 'skipped' });
    expect(live.B).toEqual({ status: 'skipped' });
    expect(live.C).toEqual({ status: 'skipped' });
  });

  it('B matches directly but a verified command never produces a live proposal', () => {
    expect(correctionB('hãy mở cơm', ['hãy mở Chrome'])).toMatchObject({ source: 'B' });
    expect(
      proposeSttCorrection('hãy mở cơm', {
        vocabulary: common,
        verifiedCommands: ['hãy mở Chrome'],
        confirmedMishearings: [{ heard: 'hãy mở cơm', corrected: 'hãy mở Chrome' }],
      })
    ).toBeUndefined();
  });
});
