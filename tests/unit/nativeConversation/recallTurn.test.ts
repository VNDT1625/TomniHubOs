/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Sent-message recall (2026-11-22). The newest unanswered user turn can be removed with the
 * partial run it started, while answered or tool-bearing turns stay in the archive. Tail removal
 * is by message identity because several messages can share one creation millisecond.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TMessage } from '@/common/chat/chatLib';
import {
  NativeConversationService,
  type NativeConversationRuntime,
} from '../../../packages/desktop/src/process/services/database/nativeConversation/service';
import { NativeConversationRepository } from '../../../packages/desktop/src/process/services/database/nativeConversation/repository';

const CONVERSATION = 'conversation-recall';

const message = (id: string, createdAt: number, position: 'left' | 'right', text: string): TMessage =>
  ({
    id,
    msg_id: id,
    conversation_id: CONVERSATION,
    type: 'text',
    position,
    created_at: createdAt,
    content: { content: text },
  }) as never;

const setup = () => {
  let requestId = '';
  const runtime = {
    start: vi.fn((id: string) => {
      requestId = id;
      return { requestId: id, sessionId: CONVERSATION };
    }),
    cancel: vi.fn(async () => true),
    listModels: vi.fn(async () => []),
  } as unknown as NativeConversationRuntime;
  const events = { response: vi.fn(), turnCompleted: vi.fn(), listChanged: vi.fn() };
  const service = new NativeConversationService(repository, runtime, events);
  return { service, runtime, events, getRequestId: () => requestId };
};

let directory = '';
let repository: NativeConversationRepository;

beforeEach(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), 'tomny-recall-'));
  repository = new NativeConversationRepository(path.join(directory, 'conversations.json'));
  await repository.initialize();
  await repository.saveConversation({
    id: CONVERSATION,
    type: 'tomnyagentic',
    name: 'Recall test',
    extra: { workspace: directory },
  } as never);
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

describe('NativeConversationRepository.removeMessagesFrom', () => {
  it('removes the identified tail without dropping earlier messages that share its timestamp', async () => {
    for (const item of [
      message('old-user', 100, 'right', 'old question'),
      message('old-answer', 100, 'left', 'old answer'),
      message('new-user', 100, 'right', 'new question'),
      message('new-answer', 101, 'left', 'partial'),
    ]) {
      await repository.saveMessage(item);
    }

    const removed = await repository.removeMessagesFrom(CONVERSATION, 'new-user');

    expect(removed).toEqual(['new-user', 'new-answer']);
    expect((await repository.listMessages(CONVERSATION)).map((item) => item.id)).toEqual(['old-user', 'old-answer']);
  });

  it('returns an empty list for an unknown id', async () => {
    await repository.saveMessage(message('only', 1, 'right', 'question'));
    await expect(repository.removeMessagesFrom(CONVERSATION, 'missing')).resolves.toEqual([]);
    expect(await repository.listMessages(CONVERSATION)).toHaveLength(1);
  });
});

describe('NativeConversationService.recallTurn', () => {
  it('removes an unanswered user turn and emits a list refresh', async () => {
    const { service, events } = setup();
    await repository.saveMessage(message('old-user', 1, 'right', 'kept question'));
    await repository.saveMessage(message('new-user', 2, 'right', 'recall me'));

    const result = await service.recallTurn(CONVERSATION, 'new-user');

    expect(result).toMatchObject({ ok: true, removed_message_ids: ['new-user'] });
    expect((await repository.listMessages(CONVERSATION)).map((item) => item.id)).toEqual(['old-user']);
    expect(events.listChanged).toHaveBeenCalledWith(expect.objectContaining({ conversation_id: CONVERSATION }));
  });

  it('refuses a turn that already has an answer', async () => {
    const { service } = setup();
    await repository.saveMessage(message('user', 1, 'right', 'question'));
    await repository.saveMessage(message('answer', 2, 'left', 'answer'));

    await expect(service.recallTurn(CONVERSATION, 'user')).resolves.toEqual({
      ok: false,
      reason: 'already_answered',
    });
    expect(await repository.listMessages(CONVERSATION)).toHaveLength(2);
  });

  it('refuses an older turn when a newer user turn follows it', async () => {
    const { service } = setup();
    await repository.saveMessage(message('first-user', 1, 'right', 'question'));
    await repository.saveMessage(message('first-answer', 2, 'left', 'answer'));
    await repository.saveMessage(message('second-user', 3, 'right', 'next'));

    await expect(service.recallTurn(CONVERSATION, 'first-user')).resolves.toEqual({
      ok: false,
      reason: 'not_last_turn',
    });
  });

  it('reports an unknown message id', async () => {
    const { service } = setup();
    await expect(service.recallTurn(CONVERSATION, 'missing')).resolves.toEqual({ ok: false, reason: 'not_found' });
  });

  it('cancels an in-flight turn and does not persist its partial answer', async () => {
    const { service, runtime, events, getRequestId } = setup();
    await repository.saveMessage(message('old-user', 1, 'right', 'kept question'));
    const pending = service.send(
      { conversation_id: CONVERSATION, input: 'new question', loading_id: 'active-user' },
      undefined,
      undefined
    );
    const settled = pending.catch(() => undefined);
    await vi.waitFor(() => expect(service.activeCount()).toBe(1));
    await vi.waitFor(() => expect(getRequestId()).not.toBe(''));

    service.handleCoreEvent({
      requestId: getRequestId(),
      sessionId: CONVERSATION,
      targetId: 'tomny',
      type: 'delta',
      text: 'partial answer',
      timestamp: Date.now(),
      sequence: 1,
    });

    const result = await service.recallTurn(CONVERSATION, 'active-user');
    await settled;

    expect(result.ok).toBe(true);
    expect(result.removed_message_ids).toContain('active-user');
    expect(result.removed_message_ids).toHaveLength(2);
    expect(runtime.cancel).toHaveBeenCalledTimes(1);
    expect((await repository.listMessages(CONVERSATION)).map((item) => item.id)).toEqual(['old-user']);
    expect(
      events.response.mock.calls.some(
        ([event]: [{ type?: string; data?: { state?: string } }]) =>
          event.type === 'finish' && event.data?.state === 'stopped'
      )
    ).toBe(true);
  });
});
