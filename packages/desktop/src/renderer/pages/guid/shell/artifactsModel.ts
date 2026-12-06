/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

import type { IConversationArtifact } from '@/common/adapter/ipcBridge';

export type ArtifactEntry = {
  artifact: IConversationArtifact;
  conversationId: string;
  conversationName: string;
};

type ConversationRef = { id: string; name?: string };

/** Conversation page size; additional pages are available on demand. */
export const MAX_ARTIFACT_CONVERSATIONS = 60;

/**
 * Gathers the artifact records of the most recent conversations, newest first.
 * A conversation whose list fails is skipped; the page shows what could be read.
 */
export const collectArtifactEntries = async (
  conversations: readonly ConversationRef[],
    listArtifacts: (conversationId: string) => Promise<IConversationArtifact[]>,
  onFailure?: (conversation: ConversationRef) => void

): Promise<ArtifactEntry[]> => {
    const entries: ArtifactEntry[] = [];
  const unique = [...new Map(conversations.map((item) => [item.id, item])).values()];
  for (let offset = 0; offset < unique.length; offset += 8) {
    const batch = unique.slice(offset, offset + 8);
    const settled = await Promise.allSettled(batch.map((conversation) => listArtifacts(conversation.id)));
    settled.forEach((result, index) => {
            const conversation = batch[index];
      if (result.status !== 'fulfilled' || !Array.isArray(result.value)) { onFailure?.(conversation); return; }
      for (const artifact of result.value) {
        entries.push({ artifact, conversationId: conversation.id, conversationName: conversation.name ?? conversation.id });
      }
    });
  }
  return entries.toSorted((a, b) => b.artifact.created_at - a.artifact.created_at);
};

/** Merge authoritative records without rolling a newer revision back when an earlier read completes. */
export const mergeArtifactEntries = (current: readonly ArtifactEntry[], incoming: readonly ArtifactEntry[]): ArtifactEntry[] => {
  const key = (entry: ArtifactEntry): string => JSON.stringify([entry.conversationId, entry.artifact.id]);
  const merged = new Map(current.map((entry) => [key(entry), entry]));
  for (const entry of incoming) {
    const previous = merged.get(key(entry));
    if (!previous || previous.artifact.updated_at <= entry.artifact.updated_at) merged.set(key(entry), entry);
  }
  return [...merged.values()].toSorted((a, b) => b.artifact.created_at - a.artifact.created_at || a.artifact.id.localeCompare(b.artifact.id));
};

/** Short human title for an artifact record; the payload is the only source, nothing is invented. */
export const artifactTitle = (artifact: IConversationArtifact): string =>
  artifact.kind === 'cron_trigger' ? artifact.payload.cron_job_name : artifact.payload.name;
