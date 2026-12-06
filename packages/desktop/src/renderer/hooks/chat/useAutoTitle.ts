import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import { buildContextualTitle, deriveAutoTitleFromMessages } from '@/renderer/utils/chat/autoTitle';
import { emitter } from '@/renderer/utils/emitter';
import { getConversationOrNull, refreshConversationCache } from '@/renderer/pages/conversation/utils/conversationCache';
import { readChatIntelligencePreference } from '@/renderer/utils/chat/chatIntelligence';

export const useAutoTitle = () => {
  const { t } = useTranslation();

  const syncTitleFromHistory = useCallback(
    async (conversation_id: string, fallbackContent?: string) => {
            if (!readChatIntelligencePreference('autoTitle')) return;
      const defaultTitle = t('conversation.welcome.newConversation');
      try {
        const conversation = await getConversationOrNull(conversation_id);
        if (!conversation || conversation.name !== defaultTitle) {
          return;
        }

        const messagesResult = await ipcBridge.database.getConversationMessages.invoke({
          conversation_id: conversation_id,
          page: 0,
          page_size: 1000,
        });
                const initialTitle = deriveAutoTitleFromMessages(messagesResult.items, fallbackContent);
        const newTitle = initialTitle && buildContextualTitle(initialTitle);
        if (!newTitle) {
          return;
        }

                // A rename during the history fetch must not be overwritten.
        const current = await getConversationOrNull(conversation_id);
        if (!current || current.name !== defaultTitle || !readChatIntelligencePreference('autoTitle')) return;
        const success = await ipcBridge.conversation.update.invoke({
          id: conversation_id,
          updates: { name: newTitle },
        });
        if (!success) {
          return;
        }

                await refreshConversationCache(conversation_id);
        emitter.emit('chat.history.refresh');
      } catch (error) {
        console.error('Failed to auto-update conversation title:', error);
      }
    },
    [t]
  );

  const checkAndUpdateTitle = useCallback(
    async (conversation_id: string, messageContent: string) => {
      await syncTitleFromHistory(conversation_id, messageContent);
    },
    [syncTitleFromHistory]
  );

  return {
    checkAndUpdateTitle,
    syncTitleFromHistory,
  };
};
