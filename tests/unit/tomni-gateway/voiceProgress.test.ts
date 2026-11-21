import { describe, expect, it } from 'vitest';
import { localWhisperLanguageFor } from '@process/services/telegram/localWhisper';
import {
    renderVoiceProgress, renderVoiceCorrectionDetails, renderVoiceCorrectionStages, voiceCorrectionSourceLabel,
} from '@process/services/telegram/voiceProgress';

describe('Telegram voice progress with one message per stage', () => {
  it('identifies PhoWhisper Vietnamese forcing versus multilingual Whisper automatic language detection', () => {
    expect(localWhisperLanguageFor('pho-medium')).toBe('vi');
    expect(localWhisperLanguageFor('tiny')).toBeUndefined();
    expect(localWhisperLanguageFor('base')).toBeUndefined();
    expect(localWhisperLanguageFor('small')).toBeUndefined();
    expect(localWhisperLanguageFor('medium')).toBeUndefined();
  });
  it('renders one human-readable stage rather than repeating the entire checklist', () => {
    expect(renderVoiceProgress('queued')).toContain('Tiếp nhận tin nhắn thoại');
    expect(renderVoiceProgress('downloading')).toContain('⏳ Tải âm thanh');
    expect(renderVoiceProgress('transcribing')).toContain('⏳ Nhận dạng giọng nói');
    expect(renderVoiceProgress('correcting')).toContain('Đối chiếu và hiệu chỉnh phiên âm');
    expect(renderVoiceProgress('confirming')).toContain('Chờ xác nhận nội dung');
    expect(renderVoiceProgress('confirming')).toContain('Agent chưa nhận lệnh');
    expect(renderVoiceProgress('transcribing')).not.toContain('Tải âm thanh');
  });

  it('keeps elapsed processing time, without inventing a progress percentage', () => {
    const text = renderVoiceProgress('transcribing', '⏱ Đã chờ 30 giây; hệ thống vẫn đang xử lý.');
    expect(text).toContain('30 giây');
    expect(text).not.toContain('30%');
    expect(renderVoiceProgress('transcribing', undefined, 'completed')).toContain('✅ Nhận dạng giọng nói');
  });

  it('names internal phonetic correction processes explicitly, without C/A/B jargon', () => {
    const report = renderVoiceCorrectionDetails('Mở kìm vị cơm', {
      C: { status: 'none' },
      A: { status: 'skipped' },
      B: { status: 'none' },
      M: { status: 'suggested', text: 'Mở kìm vị Chrome' },
      selected: { source: 'M', text: 'Mở kìm vị Chrome', confidence: 0.9 },
    });
    expect(report).toContain('Phiên âm gốc: «Mở kìm vị cơm»');
    expect(report).not.toContain('So khớp tên ứng dụng và thuật ngữ');
    expect(report).toContain('M · Bộ nhớ từ theo ngữ cảnh');
    expect(report).not.toContain('Đối chiếu bản sửa phiên âm đã xác nhận');
    expect(report).not.toContain('Đối chiếu câu lệnh đã xác nhận');
    expect(report).toContain('Đề xuất ưu tiên: «Mở kìm vị Chrome»');
    expect(report).toContain('chưa gửi lệnh');
    expect(report).not.toMatch(/\bC\s*\/\s*A\s*\/\s*B\b|^[CAB]:/mu);
  });

  it('renders only the live M row; the retired A/B/C stages never appear', () => {
    const exact = renderVoiceCorrectionDetails('mở cơm', {
      C: { status: 'suggested', text: 'mở Chrome' },
      A: { status: 'skipped' },
      B: { status: 'skipped' },
      selected: { source: 'C', text: 'mở Chrome', confidence: 1 },
    });
    expect(exact).not.toContain('So khớp tên ứng dụng');
    expect(exact).toContain('M · Bộ nhớ từ theo ngữ cảnh: chưa có dữ liệu xác nhận');
    expect(voiceCorrectionSourceLabel('C')).toContain('bản sửa phiên âm');
    expect(renderVoiceCorrectionDetails('mở Chrome')).toContain('Chưa có bộ nhớ hiệu chỉnh');
  });

    it('separates each correction check into its own truthful Telegram message', () => {
    const messages = renderVoiceCorrectionStages({
      C: { status: 'none', reason: 'no-history' },
      A: { status: 'suggested', text: 'Mở Chrome' },
      B: { status: 'skipped' },
      selected: { source: 'A', text: 'Mở Chrome', confidence: 0.8 },
    });
    // Only M is live; a leftover A suggestion in the trace is not rendered.
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain('M · Bộ nhớ từ theo ngữ cảnh');
    expect(messages[0]).not.toContain('Mở Chrome');
    const memory = renderVoiceCorrectionStages({
      C: { status: 'skipped' }, A: { status: 'none' }, B: { status: 'skipped' },
      M: { status: 'suggested', text: 'tôi ăn cơm' },
      selected: { source: 'M', text: 'tôi ăn cơm', confidence: 0.8 },
    });
    expect(memory).toHaveLength(1);
    expect(memory[0]).toContain('Gợi ý: «tôi ăn cơm»');
    expect(voiceCorrectionSourceLabel('M')).toBe('M · Bộ nhớ từ theo ngữ cảnh');
    expect(messages.every((message) => !/\bC\s*\/\s*A\s*\/\s*B\b/u.test(message))).toBe(true);
  });

  it('does not reveal secrets or claim the Agent ran before approval', () => {
    expect(renderVoiceProgress('error')).toContain('❌');
    expect(renderVoiceProgress('error')).not.toContain('api_key');
    expect(renderVoiceProgress('confirming')).not.toContain('Đang thực thi Agent');
  });
});
