import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TMessage } from '@/common/chat/chatLib';
import type { ConversationContextValue } from '@/renderer/hooks/context/ConversationContext';
import { appendFollowUpDraft } from '@/renderer/hooks/chat/useSendBoxDraft';
import { CHAT_INTELLIGENCE_CHANGED, deriveFollowUps, readChatIntelligencePreference } from '@/renderer/utils/chat/chatIntelligence';

export default function ChatFollowUps({ messages, conversation }: { messages: TMessage[]; conversation: ConversationContextValue | null }) {
  const { t, i18n } = useTranslation();
  const [enabled, setEnabled] = useState(() => readChatIntelligencePreference('followUps'));
  useEffect(() => {
    const refresh = () => setEnabled(readChatIntelligencePreference('followUps'));
    window.addEventListener(CHAT_INTELLIGENCE_CHANGED, refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener(CHAT_INTELLIGENCE_CHANGED, refresh);
      window.removeEventListener('storage', refresh);
    };
  }, []);
    const language = i18n?.language ?? 'en';
  const suggestions = useMemo(() => enabled && conversation && !conversation.hideSendBox ? deriveFollowUps(messages, language) : [], [enabled, messages, language, conversation]);
  if (!conversation || conversation.hideSendBox || !suggestions.length) return null;
    const vi = language.startsWith('vi');
  return (
    <section className='max-w-full md:max-w-780px mx-auto px-8px mt-16px' data-testid='chat-follow-ups'>
      <div className='text-12px text-t-secondary mb-6px'>{t('conversation.followUps.title', { defaultValue: vi ? 'Đề xuất tiếp theo' : 'Suggested follow-ups' })}</div>
      <div className='flex flex-wrap gap-6px'>
        {suggestions.map(prompt => (
          <button type='button' key={prompt} className='text-13px text-t-primary bg-fill-1 hover:bg-fill-2 border-1 border-solid border-3 rd-12px px-12px py-8px cursor-pointer text-left'
            onClick={() => { void appendFollowUpDraft(conversation.type, conversation.conversation_id, prompt).catch(console.error); }}>
            {prompt} <span aria-hidden='true'>↗</span>
          </button>
        ))}
      </div>
    </section>
  );
}
