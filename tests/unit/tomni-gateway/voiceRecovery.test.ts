import { describe, expect, it } from 'vitest';
import { canRequestVoiceRecovery, safeVoiceRecoveryCandidates } from '@process/services/telegram/voiceRecovery';

describe('Telegram on-demand LLM STT recovery safety', () => {
  it('accepts reconstruction of a garbled phrase but never removes words instead', () => {
    expect(
      safeVoiceRecoveryCandidates(
        'Mở kìm vị cơm',
        JSON.stringify({
          suggestions: ['Mở Chrome', 'Mở trình duyệt Chrome', 'Mở trình duyệt Chrome'],
        })
      )
    ).toEqual(['Mở trình duyệt Chrome']);
    expect(safeVoiceRecoveryCandidates('Mở kìm vị Chrome', { suggestions: ['Mở Chrome'] })).toEqual([]);
  });

  it('rejects changed action verbs, negation, critical qualifiers and numbers', () => {
    expect(safeVoiceRecoveryCandidates('Không mở Chrome', { suggestions: ['Mở Chrome'] })).toEqual([]);
    expect(safeVoiceRecoveryCandidates('Mở Chrome ẩn danh', { suggestions: ['Mở Chrome thường'] })).toEqual([]);
    expect(safeVoiceRecoveryCandidates('Mở tab 3 Chrome', { suggestions: ['Mở tab 4 Chrome'] })).toEqual([]);
    expect(safeVoiceRecoveryCandidates('Mở Chrome', { suggestions: ['Đóng Chrome'] })).toEqual([]);
  });

  it('limits proposals to three unique short safe alternatives', () => {
    expect(
      safeVoiceRecoveryCandidates('Mở kìm vị cơm', {
        suggestions: [
          'Mở trình duyệt Chrome',
          'Mở trình duyệt Chrome',
          'Mở chương trình Chrome',
          'Mở giao diện Chrome',
          'Mở ứng dụng Chrome',
        ],
      })
    ).toEqual(['Mở trình duyệt Chrome', 'Mở chương trình Chrome', 'Mở giao diện Chrome']);
  });

  it('never sends sensitive transcripts to recovery and refuses sensitive proposals', () => {
    expect(canRequestVoiceRecovery('gửi OTP 123456')).toBe(false);
    expect(canRequestVoiceRecovery('Mở kìm vị cơm')).toBe(true);
    expect(safeVoiceRecoveryCandidates('Mở kìm vị cơm', { suggestions: ['Mở Chrome https://example.com'] })).toEqual(
      []
    );
    expect(safeVoiceRecoveryCandidates('gửi OTP 123456', { suggestions: ['gửi OTP 123456'] })).toEqual([]);
  });

  it('returns no candidates for invalid provider responses', () => {
    expect(safeVoiceRecoveryCandidates('Mở kìm vị cơm', 'not a JSON suggestion')).toEqual([]);
    expect(safeVoiceRecoveryCandidates('Mở kìm vị cơm', { suggestions: 'bad' })).toEqual([]);
    expect(safeVoiceRecoveryCandidates('Mở kìm vị cơm', '[]')).toEqual([]);
  });
});
