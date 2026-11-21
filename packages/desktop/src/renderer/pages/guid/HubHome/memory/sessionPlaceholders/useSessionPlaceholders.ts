/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { SessionPlaceholderError, SessionPlaceholderView } from '@/common/security/sessionPlaceholderContract';
import { forgetSessionPlaceholder, listSessionPlaceholders, renameSessionPlaceholder } from './placeholderClient';

export type SessionPlaceholderTableState = Readonly<{
  items: readonly SessionPlaceholderView[];
  loading: boolean;
  /** Error of the last load. Action errors are returned to the caller instead. */
  loadError?: SessionPlaceholderError;
  reload: () => Promise<void>;
  rename: (n: number, label: string) => Promise<SessionPlaceholderError | undefined>;
  forget: (n: number) => Promise<SessionPlaceholderError | undefined>;
}>;

/**
 * Placeholders of one conversation. Without a conversation there is nothing to list. A load that finishes after the
 * conversation changed is dropped, so the table never shows another conversation's rows.
 */
export const useSessionPlaceholders = (conversationId: string | null): SessionPlaceholderTableState => {
  const [items, setItems] = useState<readonly SessionPlaceholderView[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<SessionPlaceholderError | undefined>(undefined);
  const current = useRef<string | null>(conversationId);
  const loadSeq = useRef(0);

  const reload = useCallback(async (): Promise<void> => {
    const id = current.current;
    const seq = ++loadSeq.current;
    if (!id) {
      setItems([]);
      setLoadError(undefined);
      setLoading(false);
      return;
    }
    setLoading(true);
    const result = await listSessionPlaceholders(id);
    if (seq !== loadSeq.current || current.current !== id) return;
    setLoading(false);
    if (result.ok === true) {
      setItems(result.data.items);
      setLoadError(undefined);
    } else {
      setItems([]);
      setLoadError(result.error);
    }
  }, []);

  useEffect(() => {
    current.current = conversationId;
    setItems([]);
    void reload();
  }, [conversationId, reload]);

  const rename = useCallback(
    async (n: number, label: string): Promise<SessionPlaceholderError | undefined> => {
      const id = current.current;
      if (!id) return 'NOT_FOUND';
      const result = await renameSessionPlaceholder(id, n, label);
      await reload();
      return result.ok === true ? undefined : result.error;
    },
    [reload]
  );

  const forget = useCallback(
    async (n: number): Promise<SessionPlaceholderError | undefined> => {
      const id = current.current;
      if (!id) return 'NOT_FOUND';
      const result = await forgetSessionPlaceholder(id, n);
      await reload();
      return result.ok === true ? undefined : result.error;
    },
    [reload]
  );

  return { items, loading, loadError, reload, rename, forget };
};
