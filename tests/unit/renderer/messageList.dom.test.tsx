import React, { type PropsWithChildren } from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { IMessageLiveImageOutput, IMessageText, TMessage } from '@/common/chat/chatLib';
import { MessageListLoadingProvider, MessageListProvider } from '@/renderer/pages/conversation/Messages/hooks';
import MessageList from '@/renderer/pages/conversation/Messages/MessageList';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? _key,
  }),
}));

vi.mock('react-router-dom', () => ({
  useLocation: () => ({
    key: 'location-key',
    state: {},
  }),
}));

vi.mock('@arco-design/web-react', () => ({
  Image: {
    PreviewGroup: ({ children }: PropsWithChildren) => <>{children}</>,
  },
  Typography: {
    Paragraph: ({ children }: PropsWithChildren) => <p>{children}</p>,
    Text: ({ children }: PropsWithChildren) => <span>{children}</span>,
    Title: ({ children }: PropsWithChildren) => <h3>{children}</h3>,
  },
}));

vi.mock('@/renderer/hooks/context/ConversationContext', () => ({
  useConversationContextSafe: () => null,
}));

vi.mock('@/renderer/hooks/file/useAutoPreviewOfficeFiles', () => ({
  useAutoPreviewOfficeFiles: () => {},
}));

vi.mock('@/renderer/pages/conversation/Messages/artifacts', () => ({
  useConversationArtifacts: () => [],
}));

vi.mock('@/renderer/pages/conversation/Messages/useAutoScroll', () => ({
  useAutoScroll: () => ({
    handleScrollerRef: () => {},
    handleContentRef: () => {},
    handleScroll: () => {},
    handleWheel: () => {},
    handlePointerDown: () => {},
    showScrollButton: false,
    scrollToBottom: () => {},
    scrollElementIntoView: () => {},
    hideScrollButton: () => {},
  }),
}));

vi.mock('@/renderer/pages/conversation/Messages/components/MessageText', () => ({
  default: ({ message }: { message: IMessageText }) => <div>{message.content.content}</div>,
}));

vi.mock('@/renderer/pages/conversation/Messages/components/MessageTips', () => ({
  default: () => <div>tips</div>,
}));

vi.mock('@/renderer/pages/conversation/Messages/components/MessageToolCall', () => ({
  default: () => <div>tool_call</div>,
}));

vi.mock('@/renderer/pages/conversation/Messages/components/MessageToolGroup', () => ({
  default: () => <div>tool_group</div>,
}));

vi.mock('@/renderer/pages/conversation/Messages/components/MessageLiveImageOutput', () => ({
  default: () => <div>live-image-output</div>,
}));

vi.mock('@/renderer/pages/conversation/Messages/components/MessageAgentStatus', () => ({
  default: () => <div>agent_status</div>,
}));

vi.mock('@/renderer/pages/conversation/Messages/components/MessagePermission', () => ({
  default: () => <div>permission</div>,
}));

vi.mock('@/renderer/pages/conversation/Messages/acp/MessageAcpPermission', () => ({
  default: () => <div>acp_permission</div>,
}));

vi.mock('@/renderer/pages/conversation/Messages/acp/MessageAcpToolCall', () => ({
  default: () => <div>acp_tool_call</div>,
}));

vi.mock('@/renderer/pages/conversation/Messages/components/MessagePlan', () => ({
  default: () => <div>plan</div>,
}));

vi.mock('@/renderer/pages/conversation/Messages/components/MessageThinking', () => ({
  default: () => <div>thinking</div>,
}));

vi.mock('@/renderer/pages/conversation/Messages/components/MessageCronTrigger', () => ({
  default: () => <div>cron_trigger</div>,
}));

vi.mock('@/renderer/pages/conversation/Messages/components/MessageSkillSuggest', () => ({
  default: () => <div>skill_suggest</div>,
}));

vi.mock('@/renderer/pages/conversation/Messages/components/MessageToolGroupSummary', () => ({
  default: () => <div>tool_summary</div>,
}));

vi.mock('@/renderer/pages/conversation/Messages/MessageFileChanges', () => ({
  __esModule: true,
  default: () => <div>file_changes</div>,
  parseDiff: vi.fn(),
}));

vi.mock('@/renderer/pages/conversation/Messages/components/SelectionReplyButton', () => ({
  default: () => null,
}));

vi.mock('@icon-park/react', () => ({
  Down: () => <span>down</span>,
}));

function createTextMessage(): IMessageText {
  return {
    id: 'message-1',
    msg_id: 'msg-1',
    conversation_id: 'conversation-1',
    type: 'text',
    position: 'left',
    content: {
      content: 'streaming reply',
    },
    created_at: 1,
  };
}

function createLiveImageMessage(): IMessageLiveImageOutput {
  return {
    id: 'image-1',
    msg_id: 'image-1',
    conversation_id: 'conversation-1',
    type: 'image_output',
    position: 'left',
    created_at: 1,
    content: {
      schemaVersion: 1,
      outputId: 'output-1',
      revision: 1,
      conversationId: 'conversation-1',
      runId: 'run-1',
      source: 'browser-screenshot',
      state: 'queued',
    },
  };
}

function Wrapper({
  children,
  messages = [createTextMessage()],
  loading = false,
}: PropsWithChildren<{ messages?: TMessage[]; loading?: boolean }>): JSX.Element {
  return (
    <MessageListLoadingProvider value={loading}>
      <MessageListProvider value={messages}>{children}</MessageListProvider>
    </MessageListLoadingProvider>
  );
}

describe('MessageList', () => {
  it('renders message rows with external margin spacing in the plain scroll list', () => {
    render(<MessageList />, {
      wrapper: ({ children }) => <Wrapper>{children}</Wrapper>,
    });

    expect(screen.getByTestId('message-list-scroller')).toBeInTheDocument();
    expect(screen.getByTestId('message-list-content')).toBeInTheDocument();

    const messageRow = screen.getByTestId('message-text-left');
    expect(messageRow.className).toContain('m-t-10px');
    expect(messageRow.className).not.toContain('pt-10px');
  });

  it('renders the empty slot when there are no messages', () => {
    render(<MessageList emptySlot={<div>empty state</div>} />, {
      wrapper: ({ children }) => <Wrapper messages={[]}>{children}</Wrapper>,
    });

    expect(screen.getByText('empty state')).toBeInTheDocument();
  });

  it('renders a skeleton while the initial message batch is loading', () => {
    render(<MessageList emptySlot={<div>empty state</div>} />, {
      wrapper: ({ children }) => (
        <Wrapper messages={[]} loading>
          {children}
        </Wrapper>
      ),
    });

    expect(screen.getByTestId('message-list-skeleton')).toBeInTheDocument();
    expect(screen.queryByText('empty state')).not.toBeInTheDocument();
  });

  it('dispatches a live image lifecycle message to its dedicated card', () => {
    render(<MessageList />, {
      wrapper: ({ children }) => <Wrapper messages={[createLiveImageMessage()]}>{children}</Wrapper>,
    });

        expect(screen.getByText('live-image-output')).toBeInTheDocument();
  });

  it('shows a shimmer placeholder for a running media turn', () => {
    const request: IMessageText = {
      ...createTextMessage(),
      id: 'media-request',
      position: 'right',
      status: 'pending',
      content: { content: '/image a red kite' },
    };
    render(<MessageList />, {
      wrapper: ({ children }) => <Wrapper messages={[request]}>{children}</Wrapper>,
    });
    expect(screen.getByTestId('media-generation-pending-row')).toBeInTheDocument();
    expect(screen.getByTestId('media-generation-image')).toBeInTheDocument();
  });

  it('replaces the placeholder when an actual media result appears', () => {
    const request: IMessageText = {
      ...createTextMessage(),
      id: 'media-request',
      position: 'right',
      status: 'pending',
      created_at: 10,
      content: { content: '/video cinematic mountains' },
    };
    const result: IMessageText = {
      ...createTextMessage(),
      id: 'video-result',
      created_at: 11,
      content: { content: 'Finished: [video](https://cdn.example.com/video.mp4)' },
    };
    render(<MessageList />, {
      wrapper: ({ children }) => <Wrapper messages={[request, result]}>{children}</Wrapper>,
    });
    expect(screen.queryByTestId('media-generation-pending-row')).not.toBeInTheDocument();
    expect(screen.getByText(result.content.content)).toBeInTheDocument();
  });
});
