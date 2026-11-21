/** @vitest-environment jsdom */

vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(),
}));
import { ConfigProvider } from '@arco-design/web-react';
import { fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React, { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import GuidActionRow from '@/renderer/pages/guid/components/GuidActionRow';
import GuidInputCard from '@/renderer/pages/guid/components/GuidInputCard';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));
vi.mock('@/renderer/components/media/UploadProgressBar', () => ({ default: () => null }));
vi.mock('@/renderer/pages/guid/components/GuidWorkspaceFootnote', () => ({ default: () => null }));
vi.mock('@/renderer/hooks/context/LayoutContext', () => ({
  useLayoutContext: () => ({ isMobile: false }),
}));
vi.mock('@/renderer/utils/platform', () => ({
  isElectronDesktop: () => false,
}));

const LONG_DRAFT_LENGTH = 3000;
const longDraft = Array.from({ length: 150 }, (_, index) => `Dòng ${index + 1}: nội dung kiểm tra khung nhập.`)
  .join('\n')
  .slice(0, LONG_DRAFT_LENGTH);

// Vitest runs from the repository root, so the global stylesheet path is stable.
const stylesheetPath = resolve(process.cwd(), 'packages/desktop/src/renderer/styles/tomni-ui.css');

/** Returns the declaration block of the first rule whose selector is exactly `selector {`. */
const ruleBody = (css: string, selector: string): string => {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) return '';
  const end = css.indexOf('}', start);
  return css.slice(start, end);
};

const Harness: React.FC<{ onSend: (value: string) => void }> = ({ onSend }) => {
  const [input, setInput] = useState('');
  return (
    <ConfigProvider>
      <GuidInputCard
        variant='hub'
        input={input}
        onInputChange={setInput}
        onAttachmentCaretChange={() => undefined}
        onRemoveAttachmentReference={() => undefined}
        onKeyDown={() => undefined}
        onPaste={() => undefined}
        onFocus={() => undefined}
        onBlur={() => undefined}
        placeholder='ask'
        isInputActive
        isFileDragging={false}
        activeBorderColor='red'
        inactiveBorderColor='grey'
        activeShadow='none'
        dragHandlers={{}}
        mentionOpen={false}
        mentionSelectorBadge={null}
        mentionDropdown={null}
        attachmentReferences={[]}
        actionRow={
          <GuidActionRow
            variant='hub'
            files={[]}
            onFilesUploaded={vi.fn()}
            modelSelectorNode={null}
            selectedAgent='tomnyagentic'
            selectedMode='default'
            onModeSelect={vi.fn()}
            is_presetAgent={false}
            selectedAgentInfo={undefined}
            assistants={[]}
            localeKey='vi-VN'
            onClosePresetTag={vi.fn()}
            agentSwitcherItems={[]}
            onAgentSwitch={vi.fn()}
            allSkills={[]}
            disabledBuiltinSkills={[]}
            enabledSkills={[]}
            onToggleSkill={vi.fn()}
            mcpServers={[]}
            selectedMcpServerIds={[]}
            onToggleMcpServer={vi.fn()}
            loading={false}
            isButtonDisabled={!input.trim()}
            onSend={() => onSend(input)}
          />
        }
        workspaceDir=''
        onSelectWorkspace={() => undefined}
        onClearWorkspace={() => undefined}
      />
    </ConfigProvider>
  );
};

describe('Home composer with a long pasted draft', () => {
  it('keeps the full draft in the editor and leaves the send button rendered and enabled', () => {
    const onSend = vi.fn();
    render(<Harness onSend={onSend} />);

    const editor = screen.getByTestId('guid-input');
    expect(editor.className).toContain('semantic-attachment-editor');
    expect(longDraft).toHaveLength(LONG_DRAFT_LENGTH);

    // A paste lands as text content followed by an input event, as in the browser.
    editor.textContent = longDraft;
    fireEvent.input(editor);

    expect(screen.getByTestId('guid-input').textContent).toBe(longDraft);
    const sendButton = screen.getByTestId('guid-send-btn');
    expect(sendButton).toBeInTheDocument();
    expect(sendButton).toBeEnabled();

    fireEvent.click(sendButton);
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it('bounds the editor with a viewport max-height and internal scrolling in tomni-ui.css', () => {
    const css = readFileSync(stylesheetPath, 'utf8');

    const editorRule = ruleBody(css, '.semantic-attachment-editor');
    expect(editorRule).toMatch(/max-height:\s*min\(40vh,\s*320px\)/);
    expect(editorRule).toMatch(/overflow-y:\s*auto/);
    expect(editorRule).toMatch(/overscroll-behavior:\s*contain/);

    const sendboxRule = ruleBody(css, '.sendbox-highlight-container textarea.arco-textarea');
    expect(sendboxRule).toMatch(/max-height:\s*min\(40vh,\s*320px\)/);
  });
});
