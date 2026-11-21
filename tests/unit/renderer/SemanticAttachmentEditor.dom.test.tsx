/** @vitest-environment jsdom */

import React, { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { attachmentReferenceToken, type SemanticAttachmentReference } from '@/common/chat/semanticAttachmentReference';
import SemanticAttachmentEditor from '@/renderer/components/chat/SemanticAttachmentEditor';

const reference: SemanticAttachmentReference = {
  id: 'image-1',
  attachmentKey: '/tmp/before.png',
  label: 'before.png',
  referencePath: '/tmp/before.png',
  source: 'file',
};

describe('SemanticAttachmentEditor', () => {
  it('renders an owned attachment marker as a removable inline file chip', () => {
    render(
      <SemanticAttachmentEditor
        value={`Hãy xem ảnh này ${attachmentReferenceToken(reference.id)}`}
        references={[reference]}
        onValueChange={vi.fn()}
        onCaretChange={vi.fn()}
        onRemoveReference={vi.fn()}
      />
    );

    expect(screen.getByText('Hãy xem ảnh này')).toBeDefined();
    expect(screen.getByRole('button', { name: 'Remove before.png' })).toBeDefined();
  });

  it('forwards hover of an owned token to its quick-view handler', () => {
    const onQuickView = vi.fn();
    render(
      <SemanticAttachmentEditor
        value={`Hãy xem ${attachmentReferenceToken(reference.id)}`}
        references={[reference]}
        onValueChange={vi.fn()}
        onCaretChange={vi.fn()}
        onRemoveReference={vi.fn()}
        onQuickViewReference={onQuickView}
      />
    );

    fireEvent.mouseEnter(screen.getByRole('button', { name: 'Remove before.png' }).parentElement!);
    expect(onQuickView).toHaveBeenCalledWith(reference);
  });

  it('does not expose an owned marker token as editable text', () => {
    render(
      <SemanticAttachmentEditor
        value={`Hãy xem ${attachmentReferenceToken(reference.id)}`}
        references={[reference]}
        onValueChange={vi.fn()}
        onCaretChange={vi.fn()}
        onRemoveReference={vi.fn()}
      />
    );

    expect(screen.getByRole('textbox').textContent).not.toContain('[[tomni:attachment:');
  });

  it('restores the supplied semantic caret after a reference is inserted', () => {
    render(
      <SemanticAttachmentEditor
        value={'Before ' + attachmentReferenceToken(reference.id) + ' after'}
        references={[reference]}
        caretOffset={7}
        onValueChange={vi.fn()}
        onCaretChange={vi.fn()}
        onRemoveReference={vi.fn()}
      />
    );

    const selection = window.getSelection();
    expect(selection?.anchorNode).toBe(screen.getByRole('textbox').firstChild);
    expect(selection?.anchorOffset).toBe(7);
  });

    it('treats an owned chip as one Backspace action at the chip end', () => {
    const onValueChange = vi.fn();
    const prefix = 'Read ';
    const value = prefix + attachmentReferenceToken(reference.id);
    render(
      <SemanticAttachmentEditor
        value={value}
        references={[reference]}
        caretOffset={value.length}
        onValueChange={onValueChange}
        onCaretChange={vi.fn()}
        onRemoveReference={vi.fn()}
      />
    );
    const editor = screen.getByRole('textbox');
    expect(fireEvent.keyDown(editor, { key: 'Backspace' })).toBe(false);
    expect(onValueChange).toHaveBeenCalledWith(prefix);
  });

    it('restores the caret AFTER newly inserted chips instead of before them', () => {
    const token = attachmentReferenceToken(reference.id);
    const view = render(
      <SemanticAttachmentEditor value='Read ' references={[]} caretOffset={5}
        onValueChange={vi.fn()} onCaretChange={vi.fn()} onRemoveReference={vi.fn()} />
    );
    view.rerender(
      <SemanticAttachmentEditor value={'Read ' + token} references={[reference]} caretOffset={5 + token.length}
        onValueChange={vi.fn()} onCaretChange={vi.fn()} onRemoveReference={vi.fn()} />
    );
    const chip = screen.getByRole('button', { name: 'Remove before.png' }).parentElement!;
    const selection = window.getSelection();
    expect(selection?.rangeCount).toBe(1);
    expect(selection?.getRangeAt(0).comparePoint(chip, 0)).toBe(-1);
    // A collapsed Range before the chip has its boundary before the chip, not after it.
    const start = selection!.getRangeAt(0).startContainer;
    expect(start === chip.nextSibling || (start === screen.getByRole('textbox') && selection!.anchorOffset > 1)).toBe(true);
  });

  it('treats an owned chip as one Delete action at the chip start', () => {
    const onValueChange = vi.fn();
    const prefix = 'Read ';
    render(
      <SemanticAttachmentEditor
        value={prefix + attachmentReferenceToken(reference.id) + ' next'}
        references={[reference]}
        caretOffset={prefix.length}
        onValueChange={onValueChange}
        onCaretChange={vi.fn()}
        onRemoveReference={vi.fn()}
      />
    );
    expect(fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Delete' })).toBe(false);
    expect(onValueChange).toHaveBeenCalledWith(prefix + ' next');
  });

    it('replaces the entire Ctrl+A selection on Ctrl+V and puts the caret after pasted text', () => {
    const onValueChange = vi.fn();
    const onCaretChange = vi.fn();
    render(<SemanticAttachmentEditor
      value={'Before ' + attachmentReferenceToken(reference.id) + ' after'}
      references={[reference]} onValueChange={onValueChange}
      onCaretChange={onCaretChange} onRemoveReference={vi.fn()} />);
    const editor = screen.getByRole('textbox');
    const range = document.createRange();
    range.selectNodeContents(editor);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);

    expect(fireEvent.paste(editor, {
      clipboardData: { files: [], getData: (type: string) => type === 'text/plain' ? 'new content' : '' },
    })).toBe(false);
    expect(onValueChange).toHaveBeenLastCalledWith('new content');
    expect(onCaretChange).toHaveBeenLastCalledWith('new content'.length);
  });

  it('pastes text after an inline file chip without moving it before the chip', () => {
    const prefix = 'Check ' + attachmentReferenceToken(reference.id);
    const onValueChange = vi.fn();
    const onCaretChange = vi.fn();
    render(<SemanticAttachmentEditor value={prefix} references={[reference]}
      caretOffset={prefix.length} onValueChange={onValueChange}
      onCaretChange={onCaretChange} onRemoveReference={vi.fn()} />);
    const editor = screen.getByRole('textbox');
    expect(fireEvent.paste(editor, {
      clipboardData: { files: [], getData: (type: string) => type === 'text/plain' ? ' pasted' : '' },
    })).toBe(false);
    expect(onValueChange).toHaveBeenLastCalledWith(prefix + ' pasted');
    expect(onCaretChange).toHaveBeenLastCalledWith(prefix.length + ' pasted'.length);
  });

    it('recognizes an image-only clipboard item even with no FileList entries', () => {
    const onPaste = vi.fn();
    const onValueChange = vi.fn();
    render(<SemanticAttachmentEditor value='Review ' references={[]}
      onValueChange={onValueChange} onCaretChange={vi.fn()}
      onRemoveReference={vi.fn()} onPaste={onPaste} />);
    const image = new File(['image'], 'image.png', { type: 'image/png' });
    const handled = fireEvent.paste(screen.getByRole('textbox'), {
      clipboardData: {
        files: [],
        items: [{ kind: 'file', type: 'image/png', getAsFile: () => image }],
        getData: () => 'fallback image URL must not appear',
      },
    });
    expect(handled).toBe(true); // Mock attachment handler does not preventDefault.
    expect(onPaste).toHaveBeenCalledOnce();
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it.each(['Backspace', 'Delete'])('deletes pasted plain text after select-all via %s', (key) => {
    const Controlled = () => {
      const [value, setValue] = useState('');
      const [caret, setCaret] = useState(0);
      return <SemanticAttachmentEditor value={value} references={[]}
        caretOffset={caret} onValueChange={setValue} onCaretChange={setCaret}
        onRemoveReference={vi.fn()} />;
    };
    render(<Controlled />);
    const editor = screen.getByRole('textbox');
    fireEvent.paste(editor, {
      clipboardData: { files: [], getData: (type: string) => type === 'text/plain' ? 'pasted text' : '' },
    });
    expect(editor.textContent).toBe('pasted text');
    const selected = document.createRange();
    selected.selectNodeContents(editor);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(selected);
    fireEvent.keyUp(editor, { key: 'a', ctrlKey: true });
    expect(window.getSelection()?.isCollapsed).toBe(false);
    expect(fireEvent.keyDown(editor, { key })).toBe(false);
    expect(editor.textContent).toBe('');
  });

  it('delegates Ctrl+V containing files to the existing attachment handler', () => {
    const onPaste = vi.fn();
    render(<SemanticAttachmentEditor value='Review ' references={[]}
      onValueChange={vi.fn()} onCaretChange={vi.fn()}
      onRemoveReference={vi.fn()} onPaste={onPaste} />);
    fireEvent.paste(screen.getByRole('textbox'), {
      clipboardData: { files: [{ name: 'one.md' }], getData: () => '' },
    });
    expect(onPaste).toHaveBeenCalledOnce();
  });

    it.each(['Backspace', 'Delete'])('preserves Ctrl+A selection after paste and %s removes all content', (key) => {
    const token = attachmentReferenceToken(reference.id);
    const Controlled = () => {
      const [value, setValue] = useState('Before ' + token);
      const [caret, setCaret] = useState(('Before ' + token).length);
      return <SemanticAttachmentEditor value={value} references={value.includes(token) ? [reference] : []}
        caretOffset={caret} onValueChange={setValue} onCaretChange={setCaret}
        onRemoveReference={vi.fn()} />;
    };
    render(<Controlled />);
    const editor = screen.getByRole('textbox');
    // Paste the clipboard text after the file chip, then select the entire draft.
    fireEvent.paste(editor, {
      clipboardData: { files: [], getData: (type: string) => type === 'text/plain' ? ' pasted' : '' },
    });
    const fullSelection = document.createRange();
    fullSelection.selectNodeContents(editor);
    window.getSelection()?.removeAllRanges();
        window.getSelection()?.addRange(fullSelection);
    expect(window.getSelection()?.isCollapsed).toBe(false);
        fireEvent.keyUp(editor, { key: 'a', ctrlKey: true }); // Ctrl+A notifies the controlled caret state.
    expect(window.getSelection()?.isCollapsed).toBe(false);
    fireEvent.keyDown(editor, { key });
    expect(editor.textContent).toBe('');
    expect(screen.queryByRole('button', { name: 'Remove before.png' })).toBeNull();
  });

  it('does not turn an unowned typed marker into an interactive file chip', () => {
    render(
      <SemanticAttachmentEditor
        value={`Look ${attachmentReferenceToken('unowned')}`}
        references={[reference]}
        onValueChange={vi.fn()}
        onCaretChange={vi.fn()}
        onRemoveReference={vi.fn()}
      />
    );

    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByRole('textbox').textContent).toBe(`Look ${attachmentReferenceToken('unowned')}`);
  });
});
