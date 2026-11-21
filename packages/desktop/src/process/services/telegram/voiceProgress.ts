import type { SttCorrectionTrace, SttStageResult } from './sttCorrection';

/** One Telegram message per voice stage, separate from the confirmation controls. */
export type VoiceProgressStage = 'queued' | 'downloading' | 'transcribing' | 'correcting' | 'confirming' | 'error';

const stageLabels: Record<VoiceProgressStage, string> = {
  queued: 'Tiếp nhận tin nhắn thoại',
  downloading: 'Tải âm thanh từ Telegram',
  transcribing: 'Nhận dạng giọng nói',
  correcting: 'Đối chiếu và hiệu chỉnh phiên âm',
  confirming: 'Chờ xác nhận nội dung',
  error: 'Xử lý âm thanh gặp lỗi',
};

/** UI names for the internal correction methods (A/B/C retired from the live chain). Never expose internal codes to Telegram. */
export const voiceCorrectionSourceLabel = (source?: 'C' | 'A' | 'B' | 'M' | 'LLM'): string => {
  switch (source) {
    case 'C': return 'Đối chiếu bản sửa phiên âm đã xác nhận';
    case 'A': return 'So khớp tên ứng dụng và thuật ngữ';
    case 'B': return 'Đối chiếu câu lệnh đã xác nhận';
    case 'M': return 'M · Bộ nhớ từ theo ngữ cảnh';
    case 'LLM': return 'Đề xuất từ AI';
    default: return 'Phiên âm gốc';
  }
};

const compactTranscript = (value: string): string =>
  value.replace(/\p{Cc}/gu, ' ').trim().slice(0, 160);

export const renderVoiceCorrectionDetails = (heard: string, trace?: SttCorrectionTrace): string => {
  const describe = (key: 'M', item: SttStageResult): string => {
    const name = voiceCorrectionSourceLabel(key);
    if (item.status === 'skipped') return `⏭ ${name}: bỏ qua vì bản sửa đã khớp`;
    if (item.status === 'none' && item.reason === 'no-history')
      return `▫️ ${name}: chưa có dữ liệu xác nhận`;
    if (item.status === 'none') return `▫️ ${name}: không có gợi ý phù hợp`;
    return `💡 ${name}: «${compactTranscript(item.text ?? '')}»`;
  };
  if (!trace) return [
    '🎧 Phiên âm gốc: «' + compactTranscript(heard) + '»',
    'Chưa có bộ nhớ hiệu chỉnh cá nhân; giữ nguyên phiên âm.',
    '🔒 Chưa xác nhận và chưa gửi lệnh đến Agent.',
  ].join('\n');
  return [
    '🎧 Phiên âm gốc: «' + compactTranscript(heard) + '»',
    describe('M', trace.M ?? { status: 'none', reason: 'no-history' }),
    `➡️ ${trace.selected ? 'Đề xuất ưu tiên' : 'Giữ phiên âm gốc'}: «${compactTranscript(trace.selected?.text ?? heard)}»`,
    '🔒 Chỉ là gợi ý; chưa xác nhận và chưa gửi lệnh đến Agent.',
  ].join('\n');
};

/**
 * Separate receipts for the live correction checks (currently only M).
 * Skipped checks must never look like successful matches.
 */
export const renderVoiceCorrectionStages = (trace?: SttCorrectionTrace): string[] => {
  // Only M (context word memory) is live; retired A (VC)/B/C rows are not shown.
  const details: Array<{ source: 'M'; result?: SttStageResult }> = [
    { source: 'M', result: trace ? (trace.M ?? { status: 'none', reason: 'no-history' }) : undefined },
  ];
  return details.map(({ source, result }) => {
    const name = voiceCorrectionSourceLabel(source);
    if (!result) return `⏭ ${name}\nBỏ qua: chưa có bộ nhớ hiệu chỉnh cá nhân.`;
    if (result.status === 'skipped')
      return `⏭ ${name}\nBỏ qua: đã có gợi ý ở bước trước.`;
    if (result.status === 'none' && result.reason === 'no-history')
      return `▫️ ${name}\nChưa có dữ liệu do người dùng xác nhận.`;
    if (result.status === 'none') return `✅ ${name}\nKhông tìm thấy gợi ý phù hợp.`;
    return `💡 ${name}\nGợi ý: «${compactTranscript(result.text ?? '')}». Chờ bạn xác nhận trước khi gửi lệnh.`;
  });
};

/** A single stage's receipt; callers send a NEW message whenever stage changes. */
export const renderVoiceProgress = (
  stage: VoiceProgressStage, detail?: string, status: 'working' | 'completed' = 'working',
): string => {
  const prefix = stage === 'error' ? '❌' : status === 'completed' ? '✅' : '⏳';
  const description = stage === 'queued'
    ? 'Đã nhận yêu cầu; đang chờ lượt xử lý.'
    : stage === 'confirming'
      ? 'Vui lòng xác nhận câu trong tin nhắn tiếp theo. Agent chưa nhận lệnh.'
      : stage === 'error'
        ? 'Không xử lý được âm thanh. Xem thông báo lỗi bên dưới.'
        : status === 'completed'
          ? 'Đã hoàn tất bước này.'
          : 'Đang xử lý; chưa gửi lệnh đến Agent.';
  return [
    `${prefix} ${stageLabels[stage]}`,
    description,
    ...(detail ? [detail.slice(0, stage === 'correcting' ? 1600 : 150)] : []),
  ].join('\n');
};
