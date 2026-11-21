import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AttachmentQuickView } from '@/common/chat/attachmentQuickView';

type CopyMenuProps = {
  getRoot: () => HTMLElement | null;
  getVisibleText: () => string;
  onCopyAll?: () => Promise<AttachmentQuickView>;
};

/** Selection is accepted only when both ends belong to this Quick View. */
export const selectedQuickViewText = (root: HTMLElement | null): string => {
  if (!root || typeof window === 'undefined') return '';
  const selected = window.getSelection?.();
  if (!selected || selected.isCollapsed || !selected.anchorNode || !selected.focusNode ||
      !root.contains(selected.anchorNode) || !root.contains(selected.focusNode)) return '';
  return selected.toString();
};

/** Clipboard actions are initiated by a user click; never copy implicitly on hover. */
export const copyQuickViewText = async (content: string): Promise<void> => {
  if (!navigator.clipboard?.writeText) throw new Error('Clipboard access unavailable');
  await navigator.clipboard.writeText(content);
};

const QuickViewCopyMenu: React.FC<CopyMenuProps> = ({ getRoot, getVisibleText, onCopyAll }) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [selection, setSelection] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<'success' | 'error' | null>(null);
  const menu = useRef<HTMLDivElement>(null);

  const perform = async (method: 'selection' | 'visible' | 'all') => {
    if (busy) return;
    setBusy(true);
    setStatus(null);
    try {
      if (method === 'all') {
        if (!onCopyAll) throw new Error('Full document copy unavailable');
        const result = await onCopyAll();
        if (result.kind !== 'copy-result') throw new Error('Full document copy rejected');
      } else {
        const text = method === 'selection' ? selection : getVisibleText();
        if (!text) throw new Error('No text to copy');
        await copyQuickViewText(text);
      }
      setStatus('success');
      setOpen(false);
    } catch {
      setStatus('error');
    } finally {
      setBusy(false);
    }
  };

  return <div className='attachment-quick-view__copy-menu' ref={menu}>
    <button className='attachment-quick-view__tool' type='button'
      aria-label={t('common.attachmentQuickView.copy')}
      aria-expanded={open}
      onClick={() => {
        if (!open) { setSelection(selectedQuickViewText(getRoot())); setStatus(null); }
        setOpen(!open);
      }}>⧉</button>
    {open && <div className='attachment-quick-view__copy-options' role='group'
      aria-label={t('common.attachmentQuickView.copy')}>
      <button type='button' disabled={busy || !selection} onClick={() => { void perform('selection'); }}>
        {t('common.attachmentQuickView.copySelection')}
      </button>
      <button type='button' disabled={busy} onClick={() => { void perform('visible'); }}>
        {t('common.attachmentQuickView.copyVisible')}
      </button>
      {onCopyAll && <button type='button' disabled={busy} onClick={() => { void perform('all'); }}>
        {t('common.attachmentQuickView.copyAll')}
      </button>}
    </div>}
    {status && <span className='attachment-quick-view__copy-status' role='status'>
      {t(status === 'success' ? 'common.attachmentQuickView.copied' : 'common.attachmentQuickView.copyFailed')}
    </span>}
  </div>;
};

export default QuickViewCopyMenu;
