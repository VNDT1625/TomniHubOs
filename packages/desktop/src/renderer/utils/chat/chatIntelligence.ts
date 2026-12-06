import type { TMessage } from '@/common/chat/chatLib';
import { stripTokenWatermarkNotice } from '@/common/chat/chatLib';

export type ChatIntelligencePreference = 'autoTitle' | 'followUps';
const key = (preference: ChatIntelligencePreference) => 'tomny.chat-intelligence.' + preference;
export const CHAT_INTELLIGENCE_CHANGED = 'tomny:chat-intelligence-changed';

export function readChatIntelligencePreference(preference: ChatIntelligencePreference): boolean {
  try { return localStorage.getItem(key(preference)) !== 'false'; } catch { return true; }
}
export function writeChatIntelligencePreference(preference: ChatIntelligencePreference, enabled: boolean): void {
  localStorage.setItem(key(preference), String(enabled));
  window.dispatchEvent(new Event(CHAT_INTELLIGENCE_CHANGED));
}

const clean = (value: string) => stripTokenWatermarkNotice(value)
  .replace(/<think>[\s\S]*?(?:<\/think>|$)/giu, '')
  .replace(/\x60{3}[\s\S]*?\x60{3}/gu, '').trim();

export function deriveFollowUps(messages: readonly TMessage[], language = 'en'): string[] {
  if (messages.some(m => m.status === 'work' || m.status === 'pending')) return [];
  const visible = messages.filter(m => !m.hidden);
  const userIndex = visible.findLastIndex(m => m.type === 'text' && m.position === 'right');
  if (userIndex < 0) return [];
  const user = visible[userIndex];
  if (user.type !== 'text') return [];
  const turn = visible.slice(userIndex + 1);
  if (turn.some(m => m.status === 'error' || m.type === 'permission' || m.type === 'acp_permission' || m.type === 'orchestration_proposal')) return [];
  const answer = turn.findLast(m => m.type === 'text' && m.position === 'left');
  if (!answer || answer.type !== 'text' || answer.status === 'error' || answer.content.cronMeta || answer.content.teammateMessage) return [];
    if (Array.isArray(answer.content.followUps)) return [...new Set(answer.content.followUps)].filter(p => typeof p === 'string' && p.trim() && p.length <= 100 && !p.startsWith('/')).slice(0, 3);
  const response = clean(answer.content.content);
  const question = clean(user.content.content);
  if (response.length < 60 || !question || /\?\s*$/u.test(response)) return [];
  const context = (question + '\n' + response).slice(0, 8000);
  const vi = /[ăâđêôơưạ-ỹ]/iu.test(question) || language.startsWith('vi');
  const en = !vi && (language.startsWith('en') || /^[\x00-\x7F]+$/u.test(question));
  if (!vi && !en) return [];
  let choices: string[];
  if (/bug|error|debug|lỗi|sửa|fix|test|kiểm tra/iu.test(context)) {
    choices = vi ? ['Nguyên nhân gốc là gì?', 'Kiểm tra các trường hợp có thể xảy ra lỗi', 'Lập kế hoạch kiểm thử giải pháp'] : ['What is the root cause?', 'Check potential edge cases', 'Plan how to verify the solution'];
  } else if (/compare|versus|pros and cons|so sánh|ưu nhược|lựa chọn/iu.test(context)) {
    choices = vi ? ['So sánh ưu nhược điểm chi tiết hơn', 'Tiêu chí nào quan trọng nhất?', 'Phân tích các phương án khác'] : ['Compare the trade-offs in more detail', 'Which criteria matter most?', 'Explore other options'];
  } else if (/plan|implement|architecture|design|kế hoạch|triển khai|kiến trúc|thiết kế|tối ưu/iu.test(context)) {
    choices = vi ? ['Chi tiết các bước triển khai', 'Phân tích rủi ro và giới hạn', 'Đề xuất cách kiểm chứng kết quả'] : ['Detail the implementation steps', 'Analyze risks and limitations', 'How can we verify the results?'];
  } else {
    choices = vi ? ['Giải thích kỹ hơn bằng ví dụ', 'Tóm tắt các ý quan trọng', 'Có cách tiếp cận nào khác không?'] : ['Explain with a concrete example', 'Summarize the key points', 'What other approaches are possible?'];
  }
  const previous = new Set(visible.filter(m => m.type === 'text' && m.position === 'right')
    .map(m => m.type === 'text' ? m.content.content.trim().toLocaleLowerCase() : ''));
  return choices.filter(choice => !previous.has(choice.toLocaleLowerCase())).slice(0, 3);
}
