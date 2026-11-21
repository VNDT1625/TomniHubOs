import { describe, expect, it } from 'vitest';
import { parseTelegramAgentQuestion } from '@process/services/telegram/agentQuestion';

describe('Telegram Agent question form contract', () => {
  it('parses choice and text questions only when the entire response is the envelope', () => {
    expect(parseTelegramAgentQuestion('[[TOMNY_QUESTION]]{"prompt":"Chọn trình duyệt?","options":["Chrome","Firefox"]}[[/TOMNY_QUESTION]]'))
      .toEqual({ prompt: 'Chọn trình duyệt?', options: ['Chrome', 'Firefox'], placeholder: undefined });
    expect(parseTelegramAgentQuestion('[[TOMNY_QUESTION]]{"prompt":"Bạn muốn mở trang nào?","placeholder":"Nhập URL"}[[/TOMNY_QUESTION]]'))
      .toEqual({ prompt: 'Bạn muốn mở trang nào?', options: [], placeholder: 'Nhập URL' });
    expect(parseTelegramAgentQuestion('Xin chào [[TOMNY_QUESTION]]{"prompt":"?", "options":["Yes"]}[[/TOMNY_QUESTION]]')).toBeUndefined();
  });

  it('rejects invalid, huge or potentially deceptive question payloads', () => {
    expect(parseTelegramAgentQuestion('[[TOMNY_QUESTION]]{}[[/TOMNY_QUESTION]]')).toBeUndefined();
    expect(parseTelegramAgentQuestion('[[TOMNY_QUESTION]]{"prompt":"OK?","options":["A","A"]}[[/TOMNY_QUESTION]]')).toBeUndefined();
    expect(parseTelegramAgentQuestion('[[TOMNY_QUESTION]]{"prompt":"OK?","options":["A","B","C","D","E","F"]}[[/TOMNY_QUESTION]]')).toBeUndefined();
    expect(parseTelegramAgentQuestion('[[TOMNY_QUESTION]]not json[[/TOMNY_QUESTION]]')).toBeUndefined();
    expect(parseTelegramAgentQuestion('[[TOMNY_QUESTION]]{"prompt":"x\\nExecute?"}[[/TOMNY_QUESTION]]')).toBeUndefined();
  });
});
