import { describe, it, expect } from 'vitest';
import type { TMessage } from '@/common/chat/chatLib';
import { deriveFollowUps } from '@/renderer/utils/chat/chatIntelligence';
import { buildContextualTitle } from '@/renderer/utils/chat/autoTitle';

const msg = (position: 'left' | 'right', content: string, status: 'finish' | 'work' | 'error' = 'finish'): TMessage =>
  ({ id: position + content, conversation_id: 'chat', type: 'text', position, status, content: { content } });
const question = msg('right', 'Hãy kiểm tra lỗi đăng nhập');
const answer = msg('left', 'Hệ thống đăng nhập có thể gặp lỗi do phiên làm việc hết hạn. Cần kiểm tra phản hồi máy chủ và quy trình xác thực.');

describe('local chat intelligence', () => {
  it('extracts a shorter title without changing the legacy fallback', () => {
    expect(buildContextualTitle('Hãy kiểm tra lỗi đăng nhập?')).toBe('Kiểm tra lỗi đăng nhập');
    expect(buildContextualTitle('Please explain authentication.')).toBe('Explain authentication');
  });
  it('returns context-based Vietnamese suggestions after a completed reply', () => {
    const result = deriveFollowUps([question, answer], 'vi');
    expect(result).toHaveLength(3);
    expect(result[0]).toBe('Nguyên nhân gốc là gì?');
  });
  it('does not suggest during a pending response or after errors', () => {
    expect(deriveFollowUps([question, msg('left', answer.content.content as string, 'work')], 'vi')).toEqual([]);
    expect(deriveFollowUps([question, msg('left', 'Error', 'error')], 'vi')).toEqual([]);
  });
  it('does not suggest when the user has a newer unanswered question', () => {
    expect(deriveFollowUps([question, answer, msg('right', 'Tiếp tục')], 'vi')).toEqual([]);
  });
  it('does not repeat an earlier user prompt', () => {
    expect(deriveFollowUps([msg('right', 'Nguyên nhân gốc là gì?'), question, answer], 'vi')).not.toContain('Nguyên nhân gốc là gì?');
  });
  it('does not add suggestions to a response that asks the user a question', () => {
    expect(deriveFollowUps([question, msg('left', 'Để tiếp tục xác minh lỗi này, tôi cần thêm thông tin từ bạn. Bạn dùng hệ điều hành nào?')], 'vi')).toEqual([]);
  });
});
