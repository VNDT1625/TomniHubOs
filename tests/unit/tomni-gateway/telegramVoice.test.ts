import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SecretVault } from '@process/agentRuntime/secretVault';
import { TelegramChannelService } from '@process/services/telegram/service';
import { OmniTrafficRecorder } from '@process/omni-gateway/omniTrafficRecorder';
import { PersonalSttStore } from '@process/services/telegram/personalStt';
import {
  MAX_TRANSCRIPT_CHARS,
  MAX_VOICE_BYTES,
  MAX_VOICE_SECONDS,
  checkVoice,
    cleanTranscript,
  filterTranscriptRepetitions,
  createOpenAiCompatibleTranscriber,
  filenameFor,
  parseVoiceCallback,
  voiceCallbackData,
} from '@process/services/telegram/voice';

describe('checking a voice message before downloading it', () => {
  it('accepts a normal short voice note', () => {
    expect(checkVoice({ file_id: 'abc', duration: 12, mime_type: 'audio/ogg', file_size: 40_000 })).toEqual({
      ok: true,
    });
    expect(checkVoice({ file_id: 'abc' })).toEqual({ ok: true });
  });

  it.each([
    ['too long', { file_id: 'a', duration: MAX_VOICE_SECONDS + 1 }],
    ['too large', { file_id: 'a', file_size: MAX_VOICE_BYTES + 1 }],
    ['a video file', { file_id: 'a', mime_type: 'video/mp4' }],
    ['an executable', { file_id: 'a', mime_type: 'application/x-msdownload' }],
    ['without an id', { file_id: '' }],
    ['with an enormous id', { file_id: 'x'.repeat(300) }],
  ])('refuses audio that is %s', (_label, voice) => {
    const result = checkVoice(voice);
    expect(result.ok).toBe(false);
  });

  it('names the upload after what Telegram sent and falls back by type', () => {
    expect(filenameFor('voice/file_12.oga', 'audio/ogg')).toBe('voice.oga');
    expect(filenameFor('voice/file', 'audio/mpeg')).toBe('voice.mp3');
    expect(filenameFor('voice/file', 'audio/x-m4a')).toBe('voice.m4a');
    expect(filenameFor('voice/file', 'audio/wav')).toBe('voice.wav');
    expect(filenameFor('', 'audio/ogg')).toBe('voice.ogg');
  });
});

describe('the transcript and its buttons', () => {
  it('becomes one clean bounded line', () => {
    expect(cleanTranscript('  Mở\u0000 Chrome\n\n kiểm tra   email  ')).toBe('Mở Chrome kiểm tra email');
    expect(cleanTranscript('x'.repeat(MAX_TRANSCRIPT_CHARS + 50))).toHaveLength(MAX_TRANSCRIPT_CHARS);
    expect(cleanTranscript('   ')).toBe('');
  });

  it('round-trips the button data and refuses anything else', () => {
    const data = voiceCallbackData('ok', 'abc123def456');
    expect(data.length).toBeLessThanOrEqual(64);
    expect(parseVoiceCallback(data)).toEqual({ action: 'ok', id: 'abc123def456' });
    expect(parseVoiceCallback(voiceCallbackData('no', 'abcd'))).toEqual({ action: 'no', id: 'abcd' });
    for (const bad of [undefined, '', 'v:maybe:abcd', 'v:ok:', 'v:ok:../../x', 'x:ok:abcd', 'v:ok:ab']) {
      expect(parseVoiceCallback(bad)).toBeUndefined();
    }
  });
});

describe('conditional STT repetition cleanup', () => {
  it.each([
    ['âu âu âu', '', 3],
    ['... ... ... ...', '', 0],
    ['......', '', 0],
    ['Hãy mở Chrome âu âu âu âu', 'Hãy mở Chrome', 4],
    ['mở Chrome rồi ờ, ờ, ờ', 'mở Chrome rồi', 3],
        ['xin chào xin chào xin chào', 'xin chào xin chào xin chào', 0],
    ['xin chào xin chào xin chào xin chào', 'xin chào', 6],
    ['thời tiết rất đẹp thời tiết rất đẹp thời tiết rất đẹp thời tiết rất đẹp', 'thời tiết rất đẹp', 12],
    ['đừng xóa đừng xóa đừng xóa đừng xóa', 'đừng xóa đừng xóa đừng xóa đừng xóa', 0],
    ['mở Chrome mở Chrome', 'mở Chrome mở Chrome', 0],
    ['rất rất rất', 'rất rất rất', 0],
    ['xin xin xin xin xin chào', 'xin chào', 4],
    ['Không không không không không, đừng đừng đừng đừng đừng xóa',
      'Không không không không không, đừng đừng đừng đừng đừng xóa', 0],
    ['Mã OTP 2026 2026 2026 2026 2026', 'Mã OTP 2026 2026 2026 2026 2026', 0],
  ])('filters repeated noise only with continuity and thresholds: %s', (spoken, expected, count) => {
    const result = filterTranscriptRepetitions(spoken);
    expect(result.text).toBe(expected);
    expect(result.removedTokens).toBe(count);
    expect(result.changed).toBe(spoken !== expected);
  });

  it('does not merge repeated words separated by other meaningful words', () => {
    expect(filterTranscriptRepetitions('đi ra âu thôi âu âu bây giờ').changed).toBe(false);
    expect(filterTranscriptRepetitions('ừ ừ ừ').changed).toBe(false);
  });
});

describe('an OpenAI-compatible transcriber', () => {
  it('posts the audio with the key in a header and returns the text', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const transcribe = createOpenAiCompatibleTranscriber({
      baseUrl: 'https://api.example.com/v1/',
      model: 'whisper-large-v3',
      language: 'vi',
      getApiKey: async () => 'KEY',
      fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
        calls.push({ url: String(url), init });
        return new Response(JSON.stringify({ text: 'mở chrome' }), { status: 200 });
      }) as typeof fetch,
    });
    await expect(
      transcribe({ bytes: new Uint8Array([1, 2, 3]), mimeType: 'audio/ogg', filename: 'voice.ogg' })
    ).resolves.toBe('mở chrome');
    expect(calls[0].url).toBe('https://api.example.com/v1/audio/transcriptions');
    expect(((calls[0].init?.headers ?? {}) as Record<string, string>).authorization).toBe('Bearer KEY');
    const form = calls[0].init?.body as FormData;
    expect(form.get('model')).toBe('whisper-large-v3');
    expect(form.get('language')).toBe('vi');
    expect(form.get('file')).toBeInstanceOf(Blob);
  });

  it('fails clearly without a key or when the service answers with an error', async () => {
    const noKey = createOpenAiCompatibleTranscriber({
      baseUrl: 'https://x',
      model: 'm',
      getApiKey: async () => '',
    });
    await expect(noKey({ bytes: new Uint8Array(1), mimeType: 'audio/ogg', filename: 'v.ogg' })).rejects.toThrow(
      'STT_API_KEY_MISSING'
    );
    const failing = createOpenAiCompatibleTranscriber({
      baseUrl: 'https://x',
      model: 'm',
      getApiKey: async () => 'KEY',
      fetchImpl: (async () => new Response('no', { status: 429 })) as typeof fetch,
    });
    await expect(failing({ bytes: new Uint8Array(1), mimeType: 'audio/ogg', filename: 'v.ogg' })).rejects.toThrow(
      'STT_HTTP_429'
    );
  });
});

describe('voice messages in the Telegram channel', () => {
  let directory: string | undefined;
  afterEach(async () => {
    if (directory) await rm(directory, { recursive: true, force: true });
    directory = undefined;
  });

  const ok = (result: unknown): Response =>
    new Response(JSON.stringify({ ok: true, result }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });

  const harness = async (options: {
    updates: Array<unknown[] | ((sent: Array<{ method: string; body: Record<string, unknown> }>) => unknown[])>;
    transcribe?: (audio: unknown) => Promise<string>;
    withTranscriber?: boolean;
    fileSize?: number;
    verifiedCommand?: string;
    withPersonalStt?: boolean;
    recoverVoiceText?: (heard: string, partial?: string) => Promise<unknown>;
    shadowRankVoice?: (heard: string, candidate: string) => Promise<unknown>;
    sendImpl?: (params: { conversation_id: string; input: string }) => Promise<unknown>;
        readVoiceModelStatus?: () => Promise<string>;
    readSettings?: () => Promise<{ agent?: { agent_type: string; backend?: string }; permissionMode?: string; computerControl?: boolean }>;
    resolveWorkspace?: () => Promise<string | undefined>;
    legacyChatTitle?: string;
        existingTelegramSession?: boolean;
    existingConversationExtra?: Record<string, unknown>;
    failInitialProgress?: boolean;
    failProgressEdits?: boolean;
        rejectFormattedReply?: boolean;
    failFinalReply?: boolean;
        failDeletes?: boolean;
    initialProgressGate?: Promise<void>;
  }) => {
    directory = await mkdtemp(path.join(os.tmpdir(), 'tomni-telegram-voice-'));
    await mkdir(path.join(directory, 'work'), { recursive: true });
    const statePath = path.join(directory, 'telegram.json');
    await writeFile(
      statePath,
      JSON.stringify({
        version: 1,
        enabled: true,
        secretHandle: 'secret://telegram',
        offset: 0,
        pairings: [],
        users: [{ id: 'u1', platformUserId: '42', platformType: 'telegram', display_name: 'Ada', authorizedAt: 1 }],
        sessions: options.existingTelegramSession
          ? [{
              id: 'saved-1', user_id: 'u1', agent_type: 'tomnyagentic',
              conversation_id: 'conv-1', workspace: path.join(directory, 'work'),
              chatId: '99', created_at: 1, lastActivity: 1,
            }]
          : [],
      })
    );
    const vault = {
      put: vi.fn(),
      list: vi.fn(async () => []),
      resolve: vi.fn(async () => ({ token: '1:tok' })),
      remove: vi.fn(),
    } as unknown as SecretVault;
    const sent: Array<{ method: string; body: Record<string, unknown> }> = [];
    const downloads: string[] = [];
        let batch = 0;
    let nextMessageId = 0;
    let failedInitialProgress = false;
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const value = String(url);
      if (value.includes('/file/bot')) {
        downloads.push(value);
        return new Response(new Uint8Array([9, 9, 9, 9]), { status: 200 });
      }
      const method = value.split('/').at(-1) ?? '';
      const body =
        init?.body && typeof init.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
      if (method === 'getUpdates') {
        const next = options.updates[batch++];
        if (next) {
          if (typeof next !== 'function') return ok(next);
          // Async voice processing may finish after getUpdates has returned its next batch.
          // A real human cannot click an inline button before Telegram displays it.
          let updates = next(sent);
          if (updates.some((item) => {
            const callback = (item as { callback_query?: { data?: string } }).callback_query;
            return callback && !callback.data;
          })) {
            await vi.waitFor(() => {
              updates = next(sent);
              expect(updates.every((item) => {
                const callback = (item as { callback_query?: { data?: string } }).callback_query;
                return !callback || Boolean(callback.data);
              })).toBe(true);
            }, { timeout: 5_000 });
          }
          return ok(updates);
        }
        return await new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        });
      }
            sent.push({ method, body });
      if (method === 'sendMessage' && options.initialProgressGate
        && String(body.text).includes('Tiếp nhận tin nhắn thoại')) await options.initialProgressGate;
      if (method === 'sendMessage' && options.rejectFormattedReply && body.parse_mode === 'HTML') {
        return new Response(JSON.stringify({ ok: false, description: "Bad Request: can't parse entities" }), { status: 400 });
      }
      if (method === 'sendMessage' && options.failInitialProgress && !failedInitialProgress
        && String(body.text).includes('Tiếp nhận tin nhắn thoại')) {
        failedInitialProgress = true;
        return new Response(JSON.stringify({ ok: false, description: 'Bad Request' }), { status: 400 });
      }
            if (method === 'deleteMessage' && options.failDeletes) {
        return new Response(JSON.stringify({ ok: false, description: 'Bad Request: message can\'t be deleted' }), { status: 400 });
      }
      if (method === 'sendMessage' && options.failFinalReply
        && String(body.text).includes('Xin chào từ Agent!')) {
        return new Response(JSON.stringify({ ok: false, description: 'Server Error' }), { status: 500 });
      }
      if (method === 'editMessageText' && options.failProgressEdits) {
        return new Response(JSON.stringify({ ok: false, description: 'Bad Request' }), { status: 400 });
      }
            if (method === 'getFile') return ok({ file_path: 'voice/file_1.oga', file_size: options.fileSize ?? 4 });
      if (method === 'sendMessage') return ok({ message_id: ++nextMessageId });
      return ok({ message_id: 1 });
    });
    const send = vi.fn(options.sendImpl ?? (async () => ({})));
    const create = vi.fn(async (_params: unknown) => ({ id: 'conv-1' }));
    const update = vi.fn(async () => ({}));
    const get = vi.fn(async () => ({
            id: 'conv-1', name: options.legacyChatTitle ?? 'Mở Chrome', source: 'telegram',
      extra: options.existingConversationExtra,
    }));
    const history = vi.fn(async (_id: string, _page: number, _count: number, order: string) => ({
      items: order === 'asc'
        ? [{ id: 'user-1', type: 'text', position: 'right', content: { content: 'Hello from Telegram' } }]
        : [{ id: 'final-1', type: 'text', position: 'left', content: { content: 'Hello from the Agent' } }],
    }));
    const list = vi.fn(async () => ({ items: [{ extra: { workspace: 'C:/work' } }], total: 1, has_more: false }));
    const transcribe = vi.fn(options.transcribe ?? (async () => 'Mở Chrome kiểm tra email'));
    const personalStt =
      options.verifiedCommand || options.withPersonalStt
        ? new PersonalSttStore(path.join(directory, 'personal-stt.json'))
        : undefined;
    if (personalStt && options.verifiedCommand) await personalStt.confirmCommand('42', options.verifiedCommand);
        const service = new TelegramChannelService({
      agentProgressMinIntervalMs: 0,
      personalStt,
      recoverVoiceText: options.recoverVoiceText,
      shadowRankVoice: options.shadowRankVoice,
      readVoiceModelStatus: options.readVoiceModelStatus,
      statePath,
      vault,
      resolveWorkspace: options.resolveWorkspace ?? (async () => path.join(directory!, 'work')),
      conversations: {
        list,
        create,
        update,
        get,
        history,
        send,
      } as never,
      events: { pairingRequested: vi.fn(), userAuthorized: vi.fn(), statusChanged: vi.fn() },
      fetchImpl: fetchImpl as typeof fetch,
                    readSettings: options.readSettings
         ? async () => ({ model: { use_model: 'gpt' } as never, ...(await options.readSettings!()) })
         : vi.fn(async () => ({ model: { use_model: 'gpt' } as never })),
      isExternalAuthorityGranted: () => true,
      ...(options.withTranscriber === false ? {} : { transcribeVoice: transcribe as never }),
    });
    await service.resume();
        return { service, sent, downloads, send, create, update, get, history, list, transcribe, personalStt, pollCount: () => batch };
  };

  const voiceUpdate = (id: number, voice: Record<string, unknown> = {}, from = 42) => ({
    update_id: id,
    message: {
      chat: { id: 99 },
      from: { id: from, first_name: 'Ada' },
      voice: { file_id: 'F', duration: 5, mime_type: 'audio/ogg', file_size: 4, ...voice },
    },
  });
  const press = (id: number, data: string, from = 42) => ({
    update_id: id,
    callback_query: { id: `cb${id}`, from: { id: from }, data, message: { chat: { id: 99 } } },
  });

    it('ignores paired-user commands and callbacks in Telegram groups without replying or invoking Agent', async () => {
    const { service, send, create, sent, transcribe, pollCount } = await harness({
      updates: [[
        { update_id: 1, message: {
          chat: { id: -9000, type: 'supergroup' }, from: { id: 42 },
          text: 'Mở YouTube',
        } },
        { update_id: 2, message: {
          chat: { id: -9000, type: 'group' }, from: { id: 42 },
          voice: { file_id: 'F', duration: 4, file_size: 4 },
        } },
        { update_id: 3, callback_query: {
          id: 'group-cb', from: { id: 42 }, data: 'v:ok:forged',
          message: { chat: { id: -9000, type: 'supergroup' }, message_id: 3 },
        } },
      ]],
    });
    await vi.waitFor(() => expect(pollCount()).toBeGreaterThanOrEqual(1));
    expect(send).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(transcribe).not.toHaveBeenCalled();
    expect(sent.filter((e) => e.method !== 'getUpdates')).toHaveLength(0);
    await service.disable();
  });

  it('transcribes, shows the text with buttons, and sends nothing to the agent yet', async () => {
    const { service, sent, downloads, send, transcribe } = await harness({ updates: [[voiceUpdate(1)]] });
    await vi.waitFor(() => expect(sent.some((entry) => entry.method === 'sendMessage')).toBe(true));
    expect(downloads[0]).toContain('/file/bot1:tok/voice/file_1.oga');
    expect(transcribe).toHaveBeenCalledTimes(1);
    const prompt = sent.find((entry) => entry.method === 'sendMessage' && entry.body.reply_markup);
    expect(String(prompt?.body.text)).toContain('Mở Chrome kiểm tra email');
    const buttons = (
      (prompt?.body.reply_markup ?? { inline_keyboard: [] }) as {
        inline_keyboard: Array<Array<{ callback_data: string }>>;
      }
    ).inline_keyboard[0];
    expect(buttons.map((button) => button.callback_data)).toEqual([
      expect.stringMatching(/^v:ok:/u),
      expect.stringMatching(/^v:no:/u),
    ]);
    expect(send).not.toHaveBeenCalled();
    await service.disable();
  });

      it('keeps polling further Telegram messages even if first voice receipt network call is stalled', async () => {
    let release = (): void => undefined;
    const initialProgressGate = new Promise<void>((resolve) => { release = resolve; });
    const { service, sent, pollCount } = await harness({
      updates: [[voiceUpdate(1)], []],
      initialProgressGate,
    });
    try {
      await vi.waitFor(() => expect(sent.some((entry) =>
        String(entry.body.text).includes('Tiếp nhận tin nhắn thoại'))).toBe(true));
      // The first progress send is still held, but getUpdates must not be.
      await vi.waitFor(() => expect(pollCount()).toBeGreaterThanOrEqual(3), { timeout: 1000 });
    } finally {
      release();
      await service.disable();
    }
  });

  it('discards a voice transcript made only of repeated noise, without offering Agent execution', async () => {
    const { service, sent, send } = await harness({
      updates: [[voiceUpdate(1)]],
      transcribe: async () => 'âu âu âu âu ......',
    });
    await vi.waitFor(() => expect(sent.some((entry) =>
      String(entry.body.text).includes('chưa đủ nội dung để nhận lệnh')
    )).toBe(true), { timeout: 5_000 });
        expect(sent.some((entry) => entry.method === 'sendMessage' &&
      Boolean((entry.body.reply_markup as { inline_keyboard?: unknown } | undefined)?.inline_keyboard))).toBe(false);
    expect(sent.some((entry) => entry.method === 'sendMessage' &&
      Boolean((entry.body.reply_markup as { force_reply?: boolean } | undefined)?.force_reply))).toBe(true);
    expect(send).not.toHaveBeenCalled();
    await service.disable();
  });

  it('removes repeated filler before confirmation and sends only user-approved filtered text to Agent', async () => {
    const { service, sent, send } = await harness({
      updates: [[voiceUpdate(1)]],
      transcribe: async () => 'Mở Chrome âu âu âu âu .......',
    });
    await vi.waitFor(() => expect(sent.some((entry) =>
      entry.method === 'sendMessage' && Boolean(entry.body.reply_markup)
    )).toBe(true), { timeout: 5_000 });
    expect(sent.some((entry) =>
      String(entry.body.text).includes('Lọc lặp bất thường trong phiên âm')
    )).toBe(true);
    const confirmation = sent.find((entry) => entry.method === 'sendMessage' && entry.body.reply_markup);
    expect(String(confirmation?.body.text)).toContain('Câu sẽ gửi cho Agent: «Mở Chrome»');
    expect(send).not.toHaveBeenCalled();
        const markup = confirmation?.body.reply_markup;
    expect(markup).toBeDefined();
    const button = (markup as {
      inline_keyboard: Array<Array<{ callback_data: string }>>;
    }).inline_keyboard[0][0].callback_data;
    const direct = service as unknown as { handleCallback: (callback: unknown) => Promise<void> };
    await direct.handleCallback({
      id: 'approved-filter', from: { id: 42 }, data: button, message: { chat: { id: 99 } },
    });
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
    expect(send).toHaveBeenCalledWith({ conversation_id: 'conv-1', input: 'Mở Chrome' });
    await service.disable();
  });

  const promptButtons = (sent: Array<{ method: string; body: Record<string, unknown> }>): string[] => {
    const prompt = sent.find((entry) => entry.method === 'sendMessage' && entry.body.reply_markup);
    const markup = prompt?.body.reply_markup as
      | { inline_keyboard: Array<Array<{ callback_data: string }>> }
      | undefined;
    return markup?.inline_keyboard[0].map((button) => button.callback_data) ?? [];
  };

    it('deletes temporary voice progress but keeps Agent timeline after a successful answer', async () => {
    const { service, sent, send } = await harness({ updates: [[voiceUpdate(1)]] });
    const outbound = () => sent.filter((entry) => entry.method === 'sendMessage');
    const deleted = () => sent.filter((entry) => entry.method === 'deleteMessage')
      .map((entry) => Number(entry.body.message_id));
    await vi.waitFor(() => expect(outbound().some((entry) => Boolean(entry.body.reply_markup))).toBe(true));
    const beforeApproval = outbound().length;
    expect(beforeApproval).toBeGreaterThanOrEqual(7);
    expect(deleted()).toHaveLength(0);
    const confirmation = outbound().find((entry) => entry.body.reply_markup);
    const markup = confirmation?.body.reply_markup as {
      inline_keyboard: Array<Array<{ callback_data: string }>>
    };
    const direct = service as unknown as { handleCallback: (query: unknown) => Promise<void> };
    await direct.handleCallback({
      id: 'approve-cleanup', from: { id: 42 },
      message: { chat: { id: 99 }, message_id: beforeApproval },
      data: markup.inline_keyboard[0][0].callback_data,
    });
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(deleted().length).toBe(beforeApproval));
    // Only bot-owned progress receipts. Never the original Telegram voice message.
        expect(deleted().toSorted((a, b) => a - b))
      .toEqual(Array.from({ length: beforeApproval }, (_, index) => index + 1));
    expect(deleted()).not.toContain(70000);
    await vi.waitFor(() => expect(outbound().some((entry) =>
      String(entry.body.text).includes('Agent đã nhận yêu cầu'))).toBe(true));
    const afterHandoff = outbound().length;
    // Agent status remains visible while its reply is still pending.
    expect(deleted()).toHaveLength(beforeApproval);

    await service.forwardCompleted({
      session_id: 'conv-1', state: 'ai_generating',
    });
    await vi.waitFor(() => expect(outbound().some((entry) =>
      String(entry.body.text).includes('Agent đang thực thi'))).toBe(true));
    await service.forwardCompleted({
      session_id: 'conv-1', state: 'ai_waiting_input',
      last_message: { id: 'reply-cleanup-1', type: 'text', content: { content: 'Xin chào từ Agent!' } },
    });
    await vi.waitFor(() => expect(outbound().some((entry) =>
      String(entry.body.text).includes('Xin chào từ Agent!'))).toBe(true));
        // The user can inspect the full Agent timeline after the answer arrives.
    expect(deleted()).toHaveLength(beforeApproval);
    const finalIndex = outbound().findIndex((entry) => String(entry.body.text).includes('Xin chào từ Agent!'));
    expect(finalIndex).toBeGreaterThanOrEqual(afterHandoff);
    expect(deleted()).not.toContain(finalIndex + 1);
    const allTransientIds = outbound().flatMap((entry, index) =>
      /Đã xác nhận nội dung|Khởi tạo phiên Agent|Agent đã nhận yêu cầu|Agent đang thực thi|Agent đã hoàn thành xử lý/u.test(String(entry.body.text))
        ? [index + 1] : []);
        for (const id of allTransientIds) expect(deleted()).not.toContain(id);
    await service.disable();
  });

      it('combines two approved voices into one Agent request without early execution', async () => {
    const { service, sent, send } = await harness({
      updates: [[voiceUpdate(1), voiceUpdate(2)]],
      transcribe: vi.fn().mockResolvedValueOnce('Mở Chrome').mockResolvedValueOnce('Tìm trang chủ'),
    });
    await vi.waitFor(() => expect(sent.some((entry) =>
      String(entry.body.text).includes('Đã nhận 2 voice'))).toBe(true), { timeout: 5_000 });
    expect(send).not.toHaveBeenCalled();
    const bundle = sent.find((entry) => String(entry.body.text).includes('Đã nhận 2 voice'))!;
    const actions = bundle.body.reply_markup as { inline_keyboard: Array<Array<{ callback_data: string }>> };
    const direct = service as unknown as { handleCallback: (query: unknown) => Promise<void> };
    await direct.handleCallback({
      id: 'combine-voices', from: { id: 42 }, message: { chat: { id: 99 } },
      data: actions.inline_keyboard[1][0].callback_data,
    });
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
    expect(send).toHaveBeenCalledWith({ conversation_id: 'conv-1', input: 'Mở Chrome\nTìm trang chủ' });
    await service.disable();
  });

  it('sends voice 2 only after the first Agent completion in sequential mode', async () => {
    const { service, sent, send } = await harness({
      updates: [[voiceUpdate(1), voiceUpdate(2)]],
      transcribe: vi.fn().mockResolvedValueOnce('Lệnh đầu').mockResolvedValueOnce('Lệnh sau'),
    });
    await vi.waitFor(() => expect(sent.some((entry) =>
      String(entry.body.text).includes('Đã nhận 2 voice'))).toBe(true), { timeout: 5_000 });
    const bundle = sent.find((entry) => String(entry.body.text).includes('Đã nhận 2 voice'))!;
    const actions = bundle.body.reply_markup as { inline_keyboard: Array<Array<{ callback_data: string }>> };
    const direct = service as unknown as { handleCallback: (query: unknown) => Promise<void> };
    await direct.handleCallback({
      id: 'send-sequence', from: { id: 42 }, message: { chat: { id: 99 } },
      data: actions.inline_keyboard[0][0].callback_data,
    });
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
    expect(send).toHaveBeenNthCalledWith(1, { conversation_id: 'conv-1', input: 'Lệnh đầu' });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(send).toHaveBeenCalledOnce();
    await service.forwardCompleted({
      session_id: 'conv-1', state: 'ai_waiting_input',
      last_message: { id: 'first-bundle-answer', type: 'text', content: { content: 'Xong bước đầu' } },
    });
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send).toHaveBeenNthCalledWith(2, { conversation_id: 'conv-1', input: 'Lệnh sau' });
    await service.disable();
  });

  it('does not delete another pending voice confirmation in the same chat', async () => {
    const { service, sent, send } = await harness({ updates: [[voiceUpdate(1), voiceUpdate(2)]] });
        const confirmations = () => sent.filter((entry) => entry.method === 'sendMessage'
      && String(entry.body.text).includes('Câu sẽ gửi cho Agent'));
    await vi.waitFor(() => expect(confirmations()).toHaveLength(2), { timeout: 5_000 });
    const bundle = sent.find((entry) => entry.method === 'sendMessage'
      && String(entry.body.text).includes('Đã nhận 2 voice'));
    expect(bundle).toBeDefined();
    const allBotMessages = sent.filter((entry) => entry.method === 'sendMessage');
    const secondConfirmationId = allBotMessages.indexOf(confirmations()[1]) + 1;
    const firstMarkup = confirmations()[0].body.reply_markup as {
      inline_keyboard: Array<Array<{ callback_data: string }>>
    };
    const direct = service as unknown as { handleCallback: (query: unknown) => Promise<void> };
    await direct.handleCallback({
      id: 'approve-first-only', from: { id: 42 }, message: { chat: { id: 99 } },
      data: firstMarkup.inline_keyboard[0][0].callback_data,
    });
    expect(send).not.toHaveBeenCalled();
    expect(sent.filter((entry) => entry.method === 'deleteMessage')).toHaveLength(0);
    const deletedIds = sent.filter((entry) => entry.method === 'deleteMessage')
      .map((entry) => Number(entry.body.message_id));
    expect(deletedIds).not.toContain(secondConfirmationId);
    await service.disable();
  });

  it('does not clear Agent progress when the final answer fails to reach Telegram', async () => {
    const { service, sent } = await harness({ updates: [], failFinalReply: true });
    const direct = service as unknown as {
      deliverToAgent: (chatId: number, user: unknown, platformId: string, text: string) => Promise<boolean>
    };
    expect(await direct.deliverToAgent(99, { id: 'u1', display_name: 'Ada' }, '42', 'Hello')).toBe(true);
    await vi.waitFor(() => expect(sent.some((entry) =>
      entry.method === 'sendMessage' && String(entry.body.text).includes('Agent đã nhận yêu cầu'))).toBe(true));
    await expect(service.forwardCompleted({
      session_id: 'conv-1', state: 'ai_waiting_input',
      last_message: { id: 'failure-final', type: 'text', content: { content: 'Xin chào từ Agent!' } },
    })).rejects.toThrow();
    expect(sent.filter((entry) => entry.method === 'deleteMessage')).toHaveLength(0);
    await service.disable();
  });

  it('continues Agent delivery if Telegram refuses to delete progress messages', async () => {
    const { service, sent, send } = await harness({ updates: [[voiceUpdate(1)]], failDeletes: true });
    await vi.waitFor(() => expect(sent.some((entry) => entry.method === 'sendMessage' && entry.body.reply_markup)).toBe(true));
    const confirmation = sent.find((entry) => entry.method === 'sendMessage' && entry.body.reply_markup);
    const markup = confirmation?.body.reply_markup as { inline_keyboard: Array<Array<{ callback_data: string }>> };
    const direct = service as unknown as { handleCallback: (query: unknown) => Promise<void> };
    await direct.handleCallback({
      id: 'confirm-deletion-failure', from: { id: 42 }, message: { chat: { id: 99 } },
      data: markup.inline_keyboard[0][0].callback_data,
    });
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
    expect(sent.some((entry) => entry.method === 'deleteMessage')).toBe(true);
    await service.disable();
  });

  it('cancelling a voice only clears that voice progress, without creating an Agent turn', async () => {
    const { service, sent, send } = await harness({ updates: [[voiceUpdate(1)]] });
    await vi.waitFor(() => expect(sent.some((entry) => entry.method === 'sendMessage' && entry.body.reply_markup)).toBe(true));
    const beforeCancel = sent.filter((entry) => entry.method === 'sendMessage').length;
    const confirm = sent.find((entry) => entry.method === 'sendMessage' && entry.body.reply_markup);
    const markup = confirm?.body.reply_markup as { inline_keyboard: Array<Array<{ callback_data: string }>> };
    const direct = service as unknown as { handleCallback: (query: unknown) => Promise<void> };
    await direct.handleCallback({
      id: 'cancel-cleanup', from: { id: 42 },
      message: { chat: { id: 99 } }, data: markup.inline_keyboard[0][1].callback_data,
    });
    await vi.waitFor(() => expect(sent.filter((entry) => entry.method === 'deleteMessage')).toHaveLength(beforeCancel));
    expect(send).not.toHaveBeenCalled();
    expect(sent.some((entry) => entry.method === 'sendMessage' &&
      String(entry.body.text).includes('Khởi tạo phiên Agent'))).toBe(false);
    await service.disable();
  });

  it('a single speaker click sends exactly once, even if Telegram replays the callback', async () => {
    const { service, sent, send } = await harness({ updates: [[voiceUpdate(1)]] });
    await vi.waitFor(() => expect(promptButtons(sent)).toHaveLength(2), { timeout: 5_000 });
    const confirmation = sent.find((entry) => entry.method === 'sendMessage' && entry.body.reply_markup);
    const buttons = ((confirmation?.body.reply_markup ?? { inline_keyboard: [] }) as {
      inline_keyboard: Array<Array<{ text: string; callback_data: string }>>;
    }).inline_keyboard.flat();
    expect(buttons.some((button) => button.text === '✅ Đúng & thực hiện')).toBe(true);
    expect(buttons.some((button) => button.text.includes('Thực hiện lệnh'))).toBe(false);

    const callback = {
      id: 'single-click', from: { id: 42 },
      message: { chat: { id: 99 } }, data: promptButtons(sent)[0],
    };
    const direct = service as unknown as { handleCallback: (query: typeof callback) => Promise<void> };
    await direct.handleCallback(callback);
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce(), { timeout: 5_000 });
    await direct.handleCallback({ ...callback, id: 'replayed-click' });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({ conversation_id: 'conv-1', input: 'Mở Chrome kiểm tra email' });
    await service.disable();
  });

  it('sends the command after a single approved transcript click', async () => {
    const { service, send } = await harness({
      updates: [
        [voiceUpdate(1)],
        (sent) => [press(2, promptButtons(sent)[0])],
      ],
    });
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send).toHaveBeenCalledWith({ conversation_id: 'conv-1', input: 'Mở Chrome kiểm tra email' });
    await service.disable();
  });

  const chooseVoiceAction = (sent: Array<{ method: string; body: Record<string, unknown> }>, action: string) => {
    const messages = sent.filter((entry) => entry.method === 'sendMessage' && entry.body.reply_markup);
    const last = messages.at(-1);
    const markup = last?.body.reply_markup as { inline_keyboard: Array<Array<{ callback_data: string }>> } | undefined;
    return (
      markup?.inline_keyboard
        .flat()
        .map((button) => button.callback_data)
        .find((data) => data.startsWith(`v:${action}:`)) ?? ''
    );
  };

  it('does not propose a verified similar command (A/B retired); nothing executes without approval', async () => {
    const original = 'mở trình duyệt cơm ngay';
    const { service, sent, send } = await harness({
      verifiedCommand: 'mở trình duyệt chrome ngay',
      transcribe: async () => original,
      updates: [[voiceUpdate(1)]],
    });
    await vi.waitFor(() => expect(sent.some((entry) => String(entry.body.text).includes('Đã nghe:'))).toBe(true), { timeout: 5_000 });
    expect(sent.some((entry) => String(entry.body.text).includes('Gợi ý chưa chọn'))).toBe(false);
    expect(send).not.toHaveBeenCalled();
    await service.disable();
  });

  it('accepts a manually edited transcript and executes it on the single approval', async () => {
    const edited = 'mở browser';
    const { service, send, sent } = await harness({
      updates: [
        [voiceUpdate(1)],
        (done) => [press(2, chooseVoiceAction(done, 'fix'))],
        [{ update_id: 3, message: { chat: { id: 99 }, from: { id: 42 }, text: edited } }],
        (done) => [press(4, chooseVoiceAction(done, 'ok'))],
      ],
    });
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
    expect(sent.filter((entry) => String(entry.body.text).includes('Đã nghe:'))).toHaveLength(2);
    expect(send).toHaveBeenCalledWith({ conversation_id: 'conv-1', input: edited });
    await service.disable();
  });

  it('never calls an LLM automatically, and Laya shadow does not change the candidate', async () => {
    const recover = vi.fn(async () => JSON.stringify({ suggestions: ['Mở trình duyệt Chrome'] }));
    const rank = vi.fn(async () => ({ choice: 'original', confidence: 1 }));
    const { service, sent, send } = await harness({
      withPersonalStt: true,
      transcribe: async () => 'Mở kìm vị cơm',
      recoverVoiceText: recover,
      shadowRankVoice: rank,
      updates: [[voiceUpdate(1)]],
    });
    await vi.waitFor(() => expect(sent.some((entry) => String(entry.body.text).includes('Đã nghe:'))).toBe(true));
    expect(recover).not.toHaveBeenCalled();
    // A is retired: no deterministic candidate exists, so Laya shadow has nothing to rank.
    expect(rank).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    await service.disable();
  });

  it('LLM only proposes when asked; user chooses and confirms once to execute (B/C stay retired)', async () => {
    const heard = 'Mở kìm vị cơm';
    const corrected = 'Mở trình duyệt Chrome';
    const recover = vi.fn(async () => JSON.stringify({
      suggestions: ['Đóng trình duyệt Chrome', corrected, 'Đừng mở Chrome'],
    }));
    const { service, send, sent, personalStt } = await harness({
      withPersonalStt: true,
      transcribe: async () => heard,
      recoverVoiceText: recover,
      updates: [
        [voiceUpdate(1)],
        (done) => [press(2, chooseVoiceAction(done, 'ai'))],
        (done) => [press(3, chooseVoiceAction(done, 'p1'))],
        (done) => [press(4, chooseVoiceAction(done, 'ok'))],
      ],
    });
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
    expect(recover).toHaveBeenCalledOnce();
    expect(recover).toHaveBeenCalledWith(heard, expect.any(String));
    expect(sent.some((entry) => String(entry.body.text).includes('AI chỉ gợi ý'))).toBe(true);
    expect(send).toHaveBeenCalledWith({ conversation_id: 'conv-1', input: corrected });
    // The approved text is recorded, but the retired C replay never proposes it back.
    const trace = await personalStt?.proposeWithTrace('42', heard);
    expect(trace?.C).toEqual({ status: 'skipped' });
    expect(trace?.B).toEqual({ status: 'skipped' });
    expect(trace?.selected?.source).not.toBe('C');
    expect(trace?.selected?.text).not.toBe(corrected);
    await service.disable();
  });

    it('keeps Telegram polling responsive when optional AI voice recovery never settles', async () => {
    const recover = vi.fn(() => new Promise<unknown>(() => undefined));
    const { service, sent } = await harness({
      transcribe: async () => 'Mở kìm vị cơm',
      recoverVoiceText: recover,
      updates: [
        [voiceUpdate(1)],
        (done) => [press(2, chooseVoiceAction(done, 'ai'))],
        [{ update_id: 3, message: { chat: { id: 99 }, from: { id: 42 }, text: '/status' } }],
      ],
    });
    await vi.waitFor(() => expect(recover).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(sent.some((entry) =>
      entry.method === 'sendMessage' && String(entry.body.text).includes('Model:')
    )).toBe(true), { timeout: 3_000 });
    await service.disable();
  });

  it('only charges at most one AI request per voice even if a Telegram button is pressed twice', async () => {
    const recover = vi.fn(async () => JSON.stringify({ suggestions: ['Mở trình duyệt Chrome'] }));
    const { service, send, sent } = await harness({
      withPersonalStt: true,
      transcribe: async () => 'Mở kìm vị cơm',
      recoverVoiceText: recover,
      updates: [
        [voiceUpdate(1)],
        (done) => {
          const aiButton = chooseVoiceAction(done, 'ai');
          return [press(2, aiButton), press(3, aiButton)];
        },
      ],
    });
    await vi.waitFor(() => expect(
      sent.some((entry) => String(entry.body.text).includes('AI chỉ gợi ý'))
    ).toBe(true));
    expect(recover).toHaveBeenCalledOnce();
    expect(send).not.toHaveBeenCalled();
    await service.disable();
  });

  it('runs the corrected transcript on one click; a later voice gets no C replay and can still be cancelled', async () => {
    const heard = 'Mở kìm vị cơm';
    const corrected = 'Mở trình duyệt Chrome';
    const { service, send, sent, personalStt } = await harness({
      withPersonalStt: true,
      transcribe: async () => heard,
      updates: [
        [voiceUpdate(1)],
        (done) => [press(2, chooseVoiceAction(done, 'fix'))],
        [{ update_id: 3, message: { chat: { id: 99 }, from: { id: 42 }, text: corrected } }],
        (done) => [press(4, chooseVoiceAction(done, 'ok'))],
        [voiceUpdate(5)],
        // Cancel only once the later voice's own approval message exists (an empty id makes the harness wait).
        (done) => [press(6, done.filter((entry) => entry.method === 'sendMessage'
          && String(entry.body.text).includes('🎙️ Đã nghe:')).length >= 3 ? chooseVoiceAction(done, 'no') : '')],
      ],
    });
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1), { timeout: 5_000 });
    await vi.waitFor(() => expect(sent.some((entry) =>
      entry.method === 'answerCallbackQuery' && String(entry.body.text).includes('hủy')
    )).toBe(true), { timeout: 5_000 });
    expect(sent.some((entry) => String(entry.body.text).includes('Đã nhớ câu bạn sửa trước đó'))).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({ conversation_id: 'conv-1', input: corrected });
    const trace = await personalStt?.proposeWithTrace('42', heard);
    expect(trace?.C.status).toBe('skipped');
    expect(trace?.selected?.source).not.toBe('C');
    await service.disable();
  });

  it('refuses to execute before word confirmation and refuses unsafe AI rewrites', async () => {
    const recover = vi.fn(async () => JSON.stringify({
      suggestions: ['Đóng Chrome', 'Đừng mở Chrome', 'Mở dự án số 123456'],
    }));
    const { service, sent, send } = await harness({
      withPersonalStt: true,
      transcribe: async () => 'Mở kìm vị cơm',
      recoverVoiceText: recover,
      updates: [
        [voiceUpdate(1)],
        (done) => [press(2, chooseVoiceAction(done, 'ok').replace('v:ok:', 'v:go:'))],
        (done) => [press(3, chooseVoiceAction(done, 'ai'))],
      ],
    });
    await vi.waitFor(() => expect(recover).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(sent.some((entry) =>
      String(entry.body.text).includes('AI chưa tìm được câu thay thế an toàn')
    )).toBe(true));
    expect(send).not.toHaveBeenCalled();
    await service.disable();
  });

  it('accepts WAV files sent as Telegram documents as STT, not unsupported attachments', async () => {
    const { service, sent, transcribe, send } = await harness({
      updates: [[{
        update_id: 1,
        message: {
          chat: { id: 99 }, from: { id: 42 },
          document: { file_id: 'WAV', file_name: 'adam_phở_hn.wav', mime_type: 'audio/x-wav', file_size: 1024 },
        },
      }]],
    });
    await vi.waitFor(() => expect(transcribe).toHaveBeenCalledOnce());
    expect(transcribe.mock.calls[0][0]).toMatchObject({ mimeType: 'audio/x-wav' });
    await vi.waitFor(() => expect(sent.some((entry) => String(entry.body.text).includes('Đã nghe:'))).toBe(true));
    expect(sent.some((entry) => entry.method === 'sendMessage' &&
      String(entry.body.text).includes('Tiếp nhận tin nhắn thoại'))).toBe(true);
        await vi.waitFor(() => expect(sent.some((entry) => entry.method === 'sendMessage' &&
      String(entry.body.text).includes('Chờ xác nhận nội dung'))).toBe(true));
    const stages = sent.filter((entry) => entry.method === 'sendMessage' &&
      /Tiếp nhận tin nhắn thoại|Tải âm thanh|Nhận dạng giọng nói|Đối chiếu và hiệu chỉnh|Chờ xác nhận nội dung/u.test(String(entry.body.text)));
    expect(stages.length).toBeGreaterThanOrEqual(5);
    expect(new Set(stages.map((entry) => String(entry.body.text).split('\n')[0])).size).toBe(5);
    expect(send).not.toHaveBeenCalled();
    await service.disable();
  });

  it('retries STT progress after Telegram rejects its initial message', async () => {
    const { service, sent, transcribe } = await harness({
      updates: [[voiceUpdate(1)]],
      failInitialProgress: true,
    });
    await vi.waitFor(() => expect(transcribe).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(sent.some((entry) =>
            entry.method === 'sendMessage' && String(entry.body.text).includes('Chờ xác nhận nội dung')
    )).toBe(true));
        // The first receipt failed, but a later stage must still be posted as a new message.
    expect(sent.filter((entry) => entry.method === 'sendMessage' &&
      String(entry.body.text).includes('Chờ xác nhận nội dung'))).toHaveLength(1);
    await service.disable();
  });

  it('posts replacement progress when Telegram rejects edits rather than disappearing', async () => {
    const { service, sent, transcribe, send } = await harness({
      updates: [[voiceUpdate(1)]],
      failProgressEdits: true,
    });
    await vi.waitFor(() => expect(transcribe).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(sent.some((entry) => entry.method === 'sendMessage'
      && String(entry.body.text).includes('Chờ xác nhận nội dung'))).toBe(true));
        expect(sent.filter((entry) => entry.method === 'sendMessage' &&
      /Tải âm thanh|Nhận dạng giọng nói|Chờ xác nhận nội dung/u.test(String(entry.body.text))).length)
      .toBeGreaterThanOrEqual(3);
    expect(send).not.toHaveBeenCalled();
    await service.disable();
  });

  it('shows named correction processes without C/A/B codes in the stage receipt', async () => {
    const heard = 'Mở kìm vị cơm';
    const { service, sent, send } = await harness({
      withPersonalStt: true,
      transcribe: async () => heard,
      updates: [[voiceUpdate(1)]],
    });
            const correctionMessages = () => sent.filter((entry) => entry.method === 'sendMessage' &&
      /^(?:✅|▫️|💡|⏭) (?:M · Bộ nhớ từ theo ngữ cảnh)/u.test(String(entry.body.text)));
    await vi.waitFor(() => expect(correctionMessages()).toHaveLength(1), { timeout: 5_000 });
    expect(correctionMessages().map((entry) => String(entry.body.text).split('\n')[0])).toEqual([
      expect.stringContaining('M · Bộ nhớ từ theo ngữ cảnh'),
    ]);
    expect(sent.some((entry) => String(entry.body.text).includes('So khớp tên ứng dụng và thuật ngữ'))).toBe(false);
    expect(correctionMessages().every((entry) => !/C\s*\/\s*A\s*\/\s*B|^[CAB]:/mu.test(String(entry.body.text)))).toBe(true);
    expect(send).not.toHaveBeenCalled();
    await service.disable();
  });

  it('reports the separate local STT status with /status', async () => {
    const { service, sent } = await harness({
      updates: [[{ update_id: 1, message: { chat: { id: 99 }, from: { id: 42 }, text: '/status' } }]],
      readVoiceModelStatus: async () => 'Cục bộ pho-medium — thiếu model',
    });
    await vi.waitFor(() => expect(sent.some((entry) =>
      String(entry.body.text).includes('Nhận diện giọng nói: Cục bộ pho-medium — thiếu model')
      && String(entry.body.text).includes('Tiến trình voice: mỗi giai đoạn một tin nhắn')
    )).toBe(true));
    await service.disable();
  });

    it.each([
    { control: false, mode: 'yolo', agent: 'tomnyagentic', expected: false },
    { control: true, mode: 'default', agent: 'tomnyagentic', expected: false },
    { control: true, mode: 'yolo', agent: 'acp', expected: false },
    { control: true, mode: 'yolo', agent: 'tomnyagentic', expected: true },
  ])('grants Browser and Desktop tools only after Desktop opt-in: %j',
    async ({ control, mode, agent, expected }) => {
      const { service, send, create } = await harness({
        updates: [[{ update_id: 1, message: { chat: { id: 99 }, from: { id: 42 },
          text: 'Mở YouTube' } }]],
        readSettings: async () => ({
          agent: { agent_type: agent },
          permissionMode: mode,
          computerControl: control,
        }),
      });
      await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
      const created = create.mock.calls[0]?.[0] as { extra: Record<string, unknown> };
      expect(created.extra.session_mode).toBe(expected ? 'full-access' : 'workspace-write');
      expect(created.extra.permission_scopes).toEqual(expected ? ['browser.control'] : undefined);
      expect(created.extra.capability_grants).toEqual(expected ? ['surface.browser'] : undefined);
            expect(created.extra.super_mode).toBe(expected ? true : undefined);
      if (expected) {
        const { contextIdentityFor } = await import('@process/services/database/nativeConversation/service');
        const context = contextIdentityFor({ id: 'conv-1', type: 'tomnyagentic', extra: created.extra } as never);
        expect(context.superMode).toBe(true);
        expect(context.permissionScopes).toContain('browser.control');
        expect(context.capabilityGrants).toContain('surface.browser');
      }
      await service.disable();
    });

    it.each([
    { enabled: false, storedMode: 'full-access', mode: 'default', expected: true },
    { enabled: true, storedMode: 'workspace-write', mode: 'yolo', expected: true },
    { enabled: false, storedMode: 'workspace-write', mode: 'default', expected: false },
  ])('rejects an old Telegram session if local Computer Use grants changed: %j',
    async ({ enabled, storedMode, mode, expected }) => {
      const { service, sent, send } = await harness({
        existingTelegramSession: true,
        existingConversationExtra: { session_mode: storedMode },
        updates: [[{ update_id: 1, message: { chat: { id: 99 }, from: { id: 42 },
          text: 'Mở YouTube' } }]],
        readSettings: async () => ({
          agent: { agent_type: 'tomnyagentic' },
          permissionMode: mode,
          computerControl: enabled,
        }),
      });
      await vi.waitFor(() => expect(sent.some((item) =>
        String(item.body.text).includes(expected ? 'Gửi /new' : 'Agent'))).toBe(true));
      if (expected) {
        expect(send).not.toHaveBeenCalled();
      } else {
        await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
      }
      await service.disable();
    });

    it.each([
    { mode: 'default', expected: 'workspace-write' },
    { mode: 'yolo', expected: 'workspace-write' },
    { mode: 'full-access', expected: 'full-access' },
  ])('applies explicit Desktop OpenClaw ACP permission to a NEW Telegram session: %j', async ({ mode, expected }) => {
    const { service, send, create } = await harness({
      updates: [[{ update_id: 1, message: { chat: { id: 99 }, from: { id: 42 }, text: 'Mở YouTube' } }]],
      readSettings: async () => ({
        agent: { agent_type: 'acp', backend: 'openclaw' },
        permissionMode: mode,
      }),
    });
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
    const created = create.mock.calls[0]?.[0] as { type: string; extra: Record<string, unknown> };
    expect(created.type).toBe('acp');
    expect(created.extra.backend).toBe('openclaw');
    expect(created.extra.session_mode).toBe(expected);
    expect(created.extra.super_mode).toBeUndefined();
    expect(created.extra.permission_scopes).toBeUndefined();
    await service.disable();
  });

  it.each([
    { storedMode: 'workspace-write', mode: 'full-access' },
    { storedMode: 'full-access', mode: 'default' },
  ])('requires /new for OpenClaw ACP permission changes: %j', async ({ storedMode, mode }) => {
    const { service, sent, send } = await harness({
      existingTelegramSession: true,
      existingConversationExtra: { session_mode: storedMode },
      updates: [[{ update_id: 1, message: { chat: { id: 99 }, from: { id: 42 }, text: 'Mở YouTube' } }]],
      readSettings: async () => ({
        agent: { agent_type: 'acp', backend: 'openclaw' },
        permissionMode: mode,
      }),
    });
    await vi.waitFor(() => expect(sent.some((item) => String(item.body.text).includes('Gửi /new'))).toBe(true));
    expect(send).not.toHaveBeenCalled();
    await service.disable();
  });

   it('names a new Telegram chat from the first user message, not the workspace directory', async () => {
    const { service, send, create, list } = await harness({
      updates: [[{ update_id: 1, message: { chat: { id: 99 }, from: { id: 42 }, text: 'Mở trình duyệt Chrome' } }]],
    });
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce(), { timeout: 5_000 });
    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      name: 'Mở trình duyệt Chrome',
      extra: expect.objectContaining({ telegram_user_name: 'Ada' }),
    }));
    expect(list).not.toHaveBeenCalled();
    await service.disable();
  });

  it('uses the actual Telegram @username as the Active grouping label for new conversations', async () => {
    const { service, send, create } = await harness({
      updates: [[{
        update_id: 1,
        message: { chat: { id: 99 }, from: { id: 42, first_name: 'Ada', username: 'real_handle' }, text: 'Hello' },
      }]],
    });
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      name: 'Hello',
      extra: expect.objectContaining({
        telegram_user_name: '@real_handle',
        telegram_user_id: '42',
      }),
    }));
    await service.disable();
  });

  it('refreshes the Telegram username for existing chats when a new message arrives', async () => {
    const { service, send, update } = await harness({
      existingTelegramSession: true,
      updates: [[{
        update_id: 1,
        message: { chat: { id: 99 }, from: { id: 42, first_name: 'Ada', username: 'real_handle' }, text: 'Hello' },
      }]],
    });
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(update).toHaveBeenCalledWith('conv-1', expect.objectContaining({
      extra: expect.objectContaining({ telegram_user_name: '@real_handle', telegram_user_id: '42' }),
    })));
    await service.disable();
  });

  it('does not create or run a Telegram chat when no workspace can be resolved', async () => {
    const { service, send, create, sent, list } = await harness({
      resolveWorkspace: async () => undefined,
      updates: [[{ update_id: 1, message: { chat: { id: 99 }, from: { id: 42 }, text: 'Hello' } }]],
    });
    await vi.waitFor(() => expect(sent.some((item) =>
      String(item.body.text).includes('Chưa có workspace hợp lệ')
    )).toBe(true));
    expect(send).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(list).not.toHaveBeenCalled();
    await service.disable();
  });

  it('still handles /menu and queues later messages while the first Agent request is unresolved', async () => {
    let completeFirst: (() => void) | undefined;
    const blocked = new Promise<void>((resolve) => { completeFirst = resolve; });
    let calls = 0;
    const { service, send, sent } = await harness({
      updates: [
        [{ update_id: 1, message: { chat: { id: 99 }, from: { id: 42 }, text: 'Hello' } }],
        [
          { update_id: 2, message: { chat: { id: 99 }, from: { id: 42 }, text: '/menu' } },
          { update_id: 3, message: { chat: { id: 99 }, from: { id: 42 }, text: 'What next?' } },
        ],
      ],
      sendImpl: async () => { calls += 1; if (calls === 1) await blocked; return {}; },
    });
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(sent.some((entry) => String(entry.body.text).includes('Tomny Hub Menu'))).toBe(true));
    // The second agent turn waits for the first, while bot commands remain responsive.
    expect(send).toHaveBeenCalledTimes(1);
    completeFirst?.();
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2), { timeout: 5_000 });
    expect(send).toHaveBeenNthCalledWith(1, { conversation_id: 'conv-1', input: 'Hello' });
    expect(send).toHaveBeenNthCalledWith(2, { conversation_id: 'conv-1', input: 'What next?' });
    await service.disable();
  });

  it('forwards a completed Agent reply from persisted history when the terminal payload is empty', async () => {
    const { service, send, sent, history } = await harness({
      updates: [[{ update_id: 1, message: { chat: { id: 99 }, from: { id: 42 }, text: 'Hello' } }]],
    });
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
    const completion = {
      session_id: 'conv-1',
      state: 'ai_waiting_input',
      last_message: { id: 'final-1', type: 'text', content: { content: '' } },
    };
    // A streamed finish and the native completion can reach the channel concurrently.
    await Promise.all([service.forwardCompleted(completion), service.forwardCompleted(completion)]);
    expect(history).toHaveBeenCalledWith('conv-1', 1, 20, 'desc');
    expect(sent.filter((entry) =>
      entry.method === 'sendMessage' && entry.body.text === 'Hello from the Agent'
    )).toHaveLength(1);
    await service.disable();
  });

      it('serializes concurrent native Telegram state persistence without temp-file rename collisions', async () => {
    const { service } = await harness({ updates: [] });
    const internal = service as unknown as {
      save: () => Promise<void>;
      state: { offset: number };
    };
    const writes = Array.from({ length: 24 }, (_, i) => {
      internal.state.offset = i + 1;
      return internal.save();
    });
    await expect(Promise.all(writes)).resolves.toHaveLength(24);
    const data = JSON.parse(await readFile(path.join(directory!, 'telegram.json'), 'utf8')) as { offset: number };
    expect(data.offset).toBe(24);
    await service.disable();
  });

    it('reports an Agent turn that finishes with no forwardable text or file', async () => {
    const { service, sent } = await harness({ updates: [] });
    const direct = service as unknown as {
      deliverToAgent: (chatId: number, user: unknown, platformId: string, text: string) => Promise<boolean>
    };
    expect(await direct.deliverToAgent(99, { id: 'u1', display_name: 'Ada' }, '42', 'Hello')).toBe(true);
    await service.forwardCompleted({
      session_id: 'conv-1', state: 'ai_waiting_input',
      last_message: { id: 'no-answer-id', type: 'text', content: { content: '' } },
    });
    await vi.waitFor(() => expect(sent.some((entry) =>
      entry.method === 'sendMessage' && String(entry.body.text).includes('chưa có câu trả lời hoặc tệp')
    )).toBe(true));
    await service.disable();
  });

    it('renders an Agent clarification as Telegram buttons and returns only the paired choice', async () => {
    const { service, sent, send } = await harness({ updates: [] });
    const internal = service as unknown as {
      deliverToAgent: (chat: number, user: unknown, platformId: string, text: string) => Promise<boolean>;
      handleCallback: (query: unknown) => Promise<void>;
    };
    await internal.deliverToAgent(99, { id: 'u1', display_name: 'Ada' }, '42', 'Mở trình duyệt');
    await service.forwardCompleted({
      session_id: 'conv-1', state: 'ai_waiting_input',
      last_message: { id: 'question-1', type: 'text',
        content: { content: '[[TOMNY_QUESTION]]{"prompt":"Chọn trình duyệt?","options":["Chrome","Firefox"]}[[/TOMNY_QUESTION]]' } },
    });
    const question = sent.find((entry) => String(entry.body.text).includes('Agent cần bạn làm rõ'));
    expect(question).toBeDefined();
    const options = question?.body.reply_markup as { inline_keyboard: Array<Array<{ callback_data: string }>> };
    expect(options.inline_keyboard).toHaveLength(2);
    await internal.handleCallback({
      id: 'other-user', from: { id: 777 }, message: { chat: { id: 99 } },
      data: options.inline_keyboard[0][0].callback_data,
    });
    expect(send).toHaveBeenCalledTimes(1);
    await internal.handleCallback({
      id: 'paired-choice', from: { id: 42 }, message: { chat: { id: 99 } },
      data: options.inline_keyboard[0][0].callback_data,
    });
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send).toHaveBeenNthCalledWith(2, expect.objectContaining({
      conversation_id: 'conv-1',
      input: expect.stringContaining('Phản hồi của người dùng: Chrome'),
    }));
    await internal.handleCallback({
      id: 'replay-choice', from: { id: 42 }, message: { chat: { id: 99 } },
      data: options.inline_keyboard[0][0].callback_data,
    });
    expect(send).toHaveBeenCalledTimes(2);
    await service.disable();
  });

  it('routes a ForceReply question to the same Agent conversation', async () => {
    const { service, sent, send } = await harness({ updates: [] });
    const internal = service as unknown as {
      deliverToAgent: (chat: number, user: unknown, platformId: string, text: string) => Promise<boolean>;
      handleUpdate: (message: unknown) => Promise<void>;
    };
    await internal.deliverToAgent(99, { id: 'u1', display_name: 'Ada' }, '42', 'Mở website');
    await service.forwardCompleted({
      session_id: 'conv-1', state: 'ai_waiting_input',
      last_message: { id: 'question-2', type: 'text',
        content: { content: '[[TOMNY_QUESTION]]{"prompt":"Bạn muốn mở URL nào?","placeholder":"Nhập URL"}[[/TOMNY_QUESTION]]' } },
    });
    const messages = sent.filter((entry) => entry.method === 'sendMessage');
    const question = messages.find((entry) => String(entry.body.text).includes('Agent cần bạn làm rõ'));
    expect(question?.body.reply_markup).toMatchObject({ force_reply: true });
    const questionId = messages.indexOf(question!) + 1;
    await internal.handleUpdate({
      update_id: 400, message: {
        chat: { id: 99 }, from: { id: 42 }, text: 'https://example.com',
        message_id: 600, reply_to_message: { message_id: questionId },
      },
    });
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send).toHaveBeenNthCalledWith(2, expect.objectContaining({
      conversation_id: 'conv-1', input: expect.stringContaining('https://example.com'),
    }));
    await service.disable();
  });

    it('tracks the whole Agent turn until a terminal reply, so a hung Agent remains visible', async () => {
    const { service, send } = await harness({ updates: [] });
    const recorder = new OmniTrafficRecorder(directory!);
    const traced = service as unknown as {
      traffic: OmniTrafficRecorder;
      deliverToAgent: (chat: number, user: unknown, platformId: string, text: string) => Promise<boolean>;
    };
        traced.traffic = recorder;
    try {
    expect(await traced.deliverToAgent(99, { id: 'u1', display_name: 'Ada' }, '42', 'Hello')).toBe(true);
    expect(send).toHaveBeenCalledOnce();
    const readTraffic = async () => JSON.parse(await readFile(
      path.join(directory!, '.omni-sidecar', 'omni-traffic.json'), 'utf8'
    )) as { rows: Array<{ operation: string; status: string; input: Record<string, unknown>; output: Record<string, unknown> }> };
    await vi.waitFor(async () => {
      const data = await readTraffic();
      expect(data.rows.some((row) => row.operation === 'conversation.turn' && row.status === 'running')).toBe(true);
      expect(JSON.stringify(data)).not.toContain('Hello');
    }, { timeout: 2500 });
        await service.forwardCompleted({
      session_id: 'conv-1', state: 'ai_waiting_input',
      last_message: { id: 'trace-terminal', type: 'text', content: { content: 'Agent returned' } },
    });
    const currentRows = (recorder as unknown as { rows: Array<{ operation: string; status: string; output: Record<string, unknown> }> }).rows;
    expect(currentRows.filter((row) => row.operation === 'conversation.turn')).toEqual([
      expect.objectContaining({ status: 'done', output: expect.objectContaining({ result: 'reply_delivered' }) }),
    ]);
        // The Agent state transition is asserted against the recorder above;
    // persistence is verified independently in omniTrafficRecorder.test.ts.
    } finally {
      await service.disable();
    }
  });

    it('mirrors each Overview tool call as one lasting Telegram message without leaking tool arguments', async () => {
    const { service, sent } = await harness({ updates: [] });
    const direct = service as unknown as {
      deliverToAgent: (chatId: number, user: unknown, platformId: string, text: string) => Promise<boolean>;
    };
    expect(await direct.deliverToAgent(99, { id: 'u1', display_name: 'Ada' }, '42', 'Read files')).toBe(true);
    const step = (conversation_id: string, data: unknown[], hidden = false) => ({
      conversation_id, type: 'tool_group', data, hidden,
    });
    await service.forwardAgentStep(step('not-my-chat', [
      { call_id: 'alien', name: 'desktop_screenshot', status: 'Executing' },
    ]));
    await service.forwardAgentStep(step('conv-1', [
      { call_id: 'private', name: 'desktop_type', status: 'Executing',
        input: { text: 'NEVER_FORWARD_SECRET_123' }, description: 'NEVER_FORWARD_SECRET_123' },
    ], true));
    await service.forwardAgentStep(step('conv-1', [
      { call_id: 'read-1', name: 'tomny_read', status: 'Executing',
        input: { path: 'NEVER_FORWARD_SECRET_123' }, description: 'NEVER_FORWARD_SECRET_123' },
      { call_id: 'read-2', name: 'ide_read_file', status: 'Success', result: 'NEVER_FORWARD_SECRET_123' },
      { call_id: 'internal', name: 'ToolMap', status: 'Success' },
      { call_id: 'bad', name: 'Tool: NEVER_FORWARD_SECRET_123', status: 'Executing' },
      { name: 'desktop_click', status: 'Executing' },
    ]));
    await service.forwardAgentStep(step('conv-1', [
      { call_id: 'read-1', name: 'tomny_read', status: 'Success', result: 'NEVER_FORWARD_SECRET_123' },
      { call_id: 'read-2', name: 'ide_read_file', status: 'Error', result: 'NEVER_FORWARD_SECRET_123' },
    ]));
    await vi.waitFor(() => expect(sent.filter((item) => item.method === 'sendMessage'
      && /(?:Đang|Đã) đọc/u.test(String(item.body.text)))).toHaveLength(2));
        const toolMessages = sent.filter((item) => item.method === 'sendMessage'
      && /(?:Đang|Đã) đọc/u.test(String(item.body.text)));
    const runningIndex = sent.findIndex((item) => String(item.body.text).includes('Agent đang thực thi yêu cầu'));
    const firstToolIndex = sent.findIndex((item) => String(item.body.text).includes('Đang đọc'));
    expect(runningIndex).toBeGreaterThanOrEqual(0);
    expect(firstToolIndex).toBeGreaterThan(runningIndex);
    expect(toolMessages.map((item) => item.body.text)).toEqual([
                  '📖 Đang đọc tệp',
      '✅ Đã đọc tệp',
    ]);
    await service.forwardAgentStep(step('conv-1', [{
      call_id: 'public-read', name: 'tomny_read', status: 'Executing',
      input: { filePath: 'C:/work/docs/README.md' },
    }]));
    await vi.waitFor(() => expect(sent.some((item) => item.method === 'sendMessage'
      && item.body.text === '📖 Đang đọc README.md')).toBe(true));
        await service.forwardAgentStep(step('conv-1', [{
      call_id: 'acp-read-1', name: 'Read fixture file', status: 'Executing',
      input: { path: 'docs/CHANGELOG.md', command: 'echo PRIVATE_VALUE' },
    }]));
    await vi.waitFor(() => expect(sent.some((item) => item.method === 'sendMessage'
      && item.body.text === '📖 Đang đọc CHANGELOG.md')).toBe(true));
    expect(JSON.stringify(sent)).not.toContain('PRIVATE_VALUE');
    expect(JSON.stringify(sent)).not.toContain('C:/work/docs/');
    expect(JSON.stringify(toolMessages)).not.toContain('NEVER_FORWARD_SECRET_123');
    await service.forwardCompleted({
      session_id: 'conv-1', state: 'ai_waiting_input',
      last_message: { id: 'tool-final', type: 'text', content: { content: 'Done reading' } },
    });
    expect(sent.some((item) => item.method === 'sendMessage' && item.body.text === 'Done reading')).toBe(true);
    expect(sent.filter((item) => item.method === 'deleteMessage')).toHaveLength(0);
    await service.forwardAgentStep(step('conv-1', [
      { call_id: 'late', name: 'desktop_screenshot', status: 'Executing' },
    ]));
    expect(sent.some((item) => String(item.body.text).includes('Đang kiểm tra màn hình'))).toBe(false);
    await service.disable();
  });

  it('bounds Telegram tool-step messages during very long Agent runs', async () => {
    const { service, sent } = await harness({ updates: [] });
    const direct = service as unknown as {
      deliverToAgent: (chatId: number, user: unknown, platformId: string, text: string) => Promise<boolean>;
    };
    await direct.deliverToAgent(99, { id: 'u1', display_name: 'Ada' }, '42', 'Run workflow');
    await service.forwardAgentStep({
      conversation_id: 'conv-1', type: 'tool_group',
      data: Array.from({ length: 32 }, (_, i) => ({
        call_id: 'tool-' + i, name: 'workflow_run', status: 'Executing',
      })),
    });
    await vi.waitFor(() => expect(sent.filter((item) => item.method === 'sendMessage'
      && String(item.body.text).includes('Đang thực hiện quy trình'))).toHaveLength(24));
    expect(sent.filter((item) => item.method === 'sendMessage'
      && String(item.body.text).includes('Các bước còn lại xem trong Overview'))).toHaveLength(1);
    await service.forwardAgentStep({
      conversation_id: 'conv-1', type: 'tool_group',
      data: [{ call_id: 'tool-33', name: 'workflow_run', status: 'Executing' }],
    });
    expect(sent.filter((item) => item.method === 'sendMessage'
      && String(item.body.text).includes('Các bước còn lại xem trong Overview'))).toHaveLength(1);
    await service.disable();
  });

  it('posts each Agent lifecycle stage separately and deduplicates repeated running events', async () => {
    const { service, send, sent } = await harness({ updates: [] });
    const direct = service as unknown as {
      deliverToAgent: (chatId: number, user: unknown, platformId: string, text: string) => Promise<boolean>
    };
    expect(await direct.deliverToAgent(99, { id: 'u1', display_name: 'Ada' }, '42', 'Hello')).toBe(true);
    expect(send).toHaveBeenCalledOnce();
    const messages = () => sent.filter((entry) => entry.method === 'sendMessage');
    await vi.waitFor(() => expect(messages().some((entry) =>
      String(entry.body.text).includes('Agent đã nhận yêu cầu'))).toBe(true));

    const running = { session_id: 'conv-1', state: 'ai_generating' };
    await Promise.all([service.forwardCompleted(running), service.forwardCompleted(running)]);
    await vi.waitFor(() => expect(messages().filter((entry) =>
      String(entry.body.text).includes('Agent đang thực thi yêu cầu'))).toHaveLength(1));

    await service.forwardCompleted({
      session_id: 'conv-1', state: 'ai_waiting_input',
      last_message: { id: 'complete-progress', type: 'text', content: { content: 'Đã xong' } },
    });
    await vi.waitFor(() => expect(messages().some((entry) =>
      String(entry.body.text).includes('Agent đã hoàn thành xử lý'))).toBe(true));
    const lifecycle = messages().filter((entry) => /Khởi tạo phiên Agent|Agent đã nhận yêu cầu|Agent đang thực thi yêu cầu|Agent đã hoàn thành xử lý/u.test(String(entry.body.text)));
    expect(lifecycle.map((entry) => String(entry.body.text).split(':')[0])).toHaveLength(4);
        expect(lifecycle.every((entry) => entry.body.chat_id === 99)).toBe(true);
    expect(messages().findIndex((entry) => entry.body.text === 'Đã xong'))
      .toBeGreaterThan(messages().findIndex((entry) => String(entry.body.text).includes('Agent đã hoàn thành xử lý')));
    await service.disable();
  });

  it('migrates saved legacy Telegram names to the first user message when the bot resumes', async () => {
    const { service, update, history } = await harness({
      existingTelegramSession: true,
      legacyChatTitle: 'Telegram · Ada',
      updates: [],
    });
    await vi.waitFor(() => expect(update).toHaveBeenCalledWith('conv-1', { name: 'Hello from Telegram' }));
    expect(history).toHaveBeenCalledWith('conv-1', 1, 30, 'asc');
    await service.disable();
  });

  it('renames a legacy Telegram conversation from its actual first user message', async () => {
    const { service, send, update, history, create } = await harness({
      legacyChatTitle: 'Telegram · Ada',
      updates: [[{ update_id: 1, message: { chat: { id: 99 }, from: { id: 42 }, text: 'Latest instruction' } }]],
    });
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
    await service.forwardCompleted({
      session_id: 'conv-1', state: 'ai_waiting_input',
      last_message: { id: 'final-1', type: 'text', content: { content: 'Completed.' } },
    });
    expect(history).toHaveBeenCalledWith('conv-1', 1, 30, 'asc');
    expect(update).toHaveBeenCalledWith('conv-1', { name: 'Hello from Telegram' });
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ name: 'Latest instruction' }));
    await service.disable();
  });

  it('shows native animated Telegram typing while Agent works and formats the final reply', async () => {
    const { service, send, sent } = await harness({ updates: [] });
    const direct = service as unknown as { deliverToAgent: (chatId: number, user: unknown, platformId: string, text: string) => Promise<boolean> };
    expect(await direct.deliverToAgent(99, { id: 'u1', display_name: 'Ada' }, '42', 'Explain this')).toBe(true);
    expect(send).toHaveBeenCalledOnce();
    expect(sent.some((entry) =>
      entry.method === 'sendChatAction' && entry.body.chat_id === 99 && entry.body.action === 'typing'
    )).toBe(true);
    await service.forwardCompleted({
      session_id: 'conv-1', state: 'ai_waiting_input',
      last_message: {
        id: 'formatted-final', type: 'text',
        content: { content: '# Báo cáo\n- **Hoàn thành**\n`x < y`' },
      },
    });
    expect(sent).toContainEqual(expect.objectContaining({
      method: 'sendMessage',
      body: expect.objectContaining({
        chat_id: 99, parse_mode: 'HTML',
        text: '<b>Báo cáo</b>\n• <b>Hoàn thành</b>\n<code>x &lt; y</code>',
      }),
    }));
    await service.disable();
  });

  it('falls back to plain text if Telegram rejects the markup', async () => {
    const { service, send, sent } = await harness({ updates: [], rejectFormattedReply: true });
    const direct = service as unknown as { deliverToAgent: (chatId: number, user: unknown, platformId: string, text: string) => Promise<boolean> };
    expect(await direct.deliverToAgent(99, { id: 'u1', display_name: 'Ada' }, '42', 'Hello')).toBe(true);
    expect(send).toHaveBeenCalledOnce();
    await service.forwardCompleted({
      session_id: 'conv-1', state: 'ai_waiting_input',
      last_message: { id: 'fmt-2', type: 'text', content: { content: '**Hello**' } },
    });
    expect(sent.some((entry) => entry.method === 'sendMessage'
      && entry.body.parse_mode === 'HTML' && entry.body.text === '<b>Hello</b>')).toBe(true);
    expect(sent.some((entry) => entry.method === 'sendMessage'
      && !entry.body.parse_mode && entry.body.text === '**Hello**')).toBe(true);
    await service.disable();
  });

  it('forwards native session_id completion from the real nested last_message and deduplicates it', async () => {
    const { service, send, sent } = await harness({
      updates: [[{ update_id: 1, message: { chat: { id: 99 }, from: { id: 42 }, text: 'Hello' } }]],
    });
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce(), { timeout: 5_000 });
    const completion = {
      session_id: 'conv-1',
      state: 'ai_waiting_input',
      last_message: { id: 'final-1', type: 'text', content: { content: 'Xin chào từ Agent!' } },
    };
    await service.forwardCompleted(completion);
    await service.forwardCompleted(completion);
    expect(sent.filter((entry) => entry.method === 'sendMessage' && entry.body.text === 'Xin chào từ Agent!')).toHaveLength(1);
    await service.forwardCompleted({ ...completion, session_id: 'another-conversation', last_message: { id: 'final-2', type: 'text', content: { content: 'Not for this chat' } } });
    expect(sent.some((entry) => entry.body.text === 'Not for this chat')).toBe(false);
    await service.disable();
  });

  it('a confirmed correction is not replayed by C on the second voice or after reload; the speaker is asked normally', async () => {
    const heard = 'Mở kìm vị cơm';
    const corrected = 'Mở trình duyệt Chrome';
    const { service, send, sent, transcribe, personalStt } = await harness({
      withPersonalStt: true,
      transcribe: async () => heard,
      updates: [
        [voiceUpdate(1)],
        (done) => [press(2, chooseVoiceAction(done, 'fix'))],
        [{ update_id: 3, message: { chat: { id: 99 }, from: { id: 42 }, text: corrected } }],
        (done) => [press(4, chooseVoiceAction(done, 'ok'))],
      ],
    });
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce(), { timeout: 5_000 });
    // Drive the second voice only after the first approval has been learned.
    // A real speaker cannot click its button before Telegram displays it.
    const direct = service as unknown as {
      handleUpdate: (update: ReturnType<typeof voiceUpdate>) => Promise<void>;
      handleCallback: (query: ReturnType<typeof press>['callback_query']) => Promise<void>;
    };
    await direct.handleUpdate(voiceUpdate(5));
    const approvals = () => sent.filter((entry) =>
      entry.method === 'sendMessage' && String(entry.body.text).includes('🎙️ Đã nghe:')
    );
    await vi.waitFor(() => expect(approvals()).toHaveLength(3), { timeout: 5_000 });
    const markup = approvals()[2].body.reply_markup as {
      inline_keyboard: Array<Array<{ callback_data: string }>>;
    };
    const secondOk = markup.inline_keyboard.flat().find((button) =>
      button.callback_data.startsWith('v:ok:')
    )?.callback_data;
    expect(secondOk).toBeTruthy();
    await direct.handleCallback(press(6, secondOk!).callback_query);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2), { timeout: 5_000 });
    expect(transcribe).toHaveBeenCalledTimes(2);
    expect((await personalStt?.propose('42', heard))?.source).not.toBe('C');
    // No C replay notice: the second voice was an ordinary approval prompt.
    expect(sent.some((entry) => String(entry.body.text).includes('Đã nhớ câu bạn sửa trước đó'))).toBe(false);
    expect(send).toHaveBeenNthCalledWith(1, { conversation_id: 'conv-1', input: corrected });
    expect(send).toHaveBeenNthCalledWith(2, { conversation_id: 'conv-1', input: heard });

    // The approved pair is still recorded on disk, but the live chain never uses it as C or B.
    const reloaded = new PersonalSttStore(path.join(directory!, 'personal-stt.json'));
    const reloadedTrace = await reloaded.proposeWithTrace('42', heard);
    expect(reloadedTrace.C).toEqual({ status: 'skipped' });
    expect(reloadedTrace.B).toEqual({ status: 'skipped' });
    expect(reloadedTrace.selected?.source).not.toBe('C');
    expect(reloadedTrace.selected?.text).not.toBe(corrected);
    await service.disable();
  });

    it('allows the paired speaker to inspect the actual A/B/C disk profile with /stt', async () => {
    const { service, sent, send } = await harness({
      withPersonalStt: true,
      transcribe: async () => 'Mở kìm vị cơm',
      updates: [[voiceUpdate(1)], (done) => [press(2, chooseVoiceAction(done, 'fix'))],
        [{ update_id: 3, message: { chat: { id: 99 }, from: { id: 42 }, text: 'Mở trình duyệt Chrome' } }],
        (done) => [press(4, chooseVoiceAction(done, 'ok'))]],
    });
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce(), { timeout: 5_000 });
        const direct = service as unknown as { handleUpdate: (update: unknown) => Promise<void> };
    await direct.handleUpdate({
      update_id: 50, message: { chat: { id: 99 }, from: { id: 42, first_name: 'Ada' }, text: '/stt' },
    });
    expect(sent.some((entry) => String(entry.body.text).includes('Chỉ xem bộ từ vựng STT trong cuộc trò chuyện riêng'))).toBe(true);
    await direct.handleUpdate({
      update_id: 51, message: { chat: { id: 42 }, from: { id: 42, first_name: 'Ada' }, text: '/stt' },
    });
    const answer = sent.filter((entry) => entry.method === 'sendMessage'
      && String(entry.body.text).includes('Bộ nhớ STT của bạn')).at(-1);
    expect(answer).toBeTruthy();
    expect(String(answer?.body.text)).toContain('Đã có dữ liệu lưu trên đĩa');
        expect(String(answer?.body.text)).toContain('Đang sử dụng: CM');
    expect(String(answer?.body.text)).toContain('KHÔNG tham gia sửa phiên âm');
    expect(String(answer?.body.text)).toContain('B · Câu lệnh đã xác nhận: 1');
    expect(String(answer?.body.text)).toContain('C · Cặp nghe sai → sửa đúng: 1');
    expect(String(answer?.body.text)).toContain('chrome');
    expect(String(answer?.body.text)).toContain('Gợi ý từ vựng cho Whisper: Tắt');
    expect(send).toHaveBeenCalledOnce();
    await service.disable();
  });

  it('M: learns a word fix with its neighbours, then only ASKS in a matching context and never auto-applies', async () => {
    const texts = ['tôi on cơm', 'hôm nay tôi on cơm nhé', 'bật nút on lên', 'chiều nay tôi on cơm nhé'];
    const { service, send, sent, personalStt } = await harness({
      withPersonalStt: true,
      transcribe: async () => texts.shift() ?? '',
      updates: [
        [voiceUpdate(1)],
        (done) => [press(2, chooseVoiceAction(done, 'fix'))],
        [{ update_id: 3, message: { chat: { id: 99 }, from: { id: 42 }, text: 'tôi ăn cơm' } }],
        (done) => [press(4, chooseVoiceAction(done, 'ok'))],
      ],
    });
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce(), { timeout: 5_000 });
    const direct = service as unknown as {
      handleUpdate: (update: ReturnType<typeof voiceUpdate>) => Promise<void>;
      handleCallback: (query: ReturnType<typeof press>['callback_query']) => Promise<void>;
    };
    const approvals = () => sent.filter((entry) =>
      entry.method === 'sendMessage' && String(entry.body.text).includes('🎙️ Đã nghe:'));
    const buttonOf = (index: number, action: string) =>
      (approvals()[index].body.reply_markup as { inline_keyboard: Array<Array<{ callback_data: string }>> })
        .inline_keyboard.flat().find((button) => button.callback_data.startsWith(`v:${action}:`))?.callback_data;
    // Voice 2: same word, same neighbour -> a suggestion that is NOT applied.
    await direct.handleUpdate(voiceUpdate(5));
    await vi.waitFor(() => expect(approvals()).toHaveLength(3), { timeout: 5_000 });
    const second = String(approvals()[2].body.text);
    expect(second).toContain('M · Bộ nhớ từ theo ngữ cảnh');
    expect(second).toContain('Gợi ý chưa chọn');
    expect(second).toContain('hôm nay tôi ăn cơm nhé');
    expect(second).toContain('Câu sẽ gửi cho Agent: «hôm nay tôi on cơm nhé»');
    expect(buttonOf(2, 'use')).toBeTruthy();
    expect(send).toHaveBeenCalledTimes(1);
    // Voice 3: same word, unrelated neighbours -> no suggestion at all.
    await direct.handleUpdate(voiceUpdate(6));
    await vi.waitFor(() => expect(approvals()).toHaveLength(4), { timeout: 5_000 });
    expect(String(approvals()[3].body.text)).not.toContain('Gợi ý chưa chọn');
    expect(buttonOf(3, 'use')).toBeUndefined();
    // Cancel voice 3 so voice 2 is no longer bundled with it.
    await direct.handleCallback(press(11, buttonOf(3, 'no')!).callback_query);
    // Voice 2 is accepted with the suggestion button, then confirmed: only now the text changes.
    await direct.handleCallback(press(7, buttonOf(2, 'use')!).callback_query);
    expect(send).toHaveBeenCalledTimes(1);
    const confirmAfterUse = approvals().at(-1)!;
    expect(String(confirmAfterUse.body.text)).toContain('Câu sẽ gửi cho Agent: «hôm nay tôi ăn cơm nhé»');
    await direct.handleCallback(press(8, buttonOf(approvals().length - 1, 'ok')!).callback_query);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2), { timeout: 5_000 });
    expect(send).toHaveBeenNthCalledWith(2, { conversation_id: 'conv-1', input: 'hôm nay tôi ăn cơm nhé' });
    // Voice 4: same context again; the speaker ignores the suggestion and approves the heard text -> rejection recorded.
    await direct.handleUpdate(voiceUpdate(9));
    await vi.waitFor(() => expect(String(approvals().at(-1)!.body.text)).toContain('chiều nay tôi on cơm nhé'), { timeout: 5_000 });
    expect(String(approvals().at(-1)!.body.text)).toContain('M · Bộ nhớ từ theo ngữ cảnh');
    const entryOf = async () => {
      const disk = JSON.parse(await readFile(path.join(directory!, 'personal-stt.json'), 'utf8')) as {
        profiles: Record<string, { fusion: { entries: Array<{ heard: string; corrected: string; accepted: number; rejected: number }> } }>;
      };
      return disk.profiles['42'].fusion.entries.find((e) => e.heard === 'on' && e.corrected === 'ăn')!;
    };
    expect((await entryOf()).rejected).toBe(0);
    await direct.handleCallback(press(10, buttonOf(approvals().length - 1, 'ok')!).callback_query);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(3), { timeout: 5_000 });
    expect(send).toHaveBeenNthCalledWith(3, { conversation_id: 'conv-1', input: 'chiều nay tôi on cơm nhé' });
    expect((await entryOf()).rejected).toBe(1);
    expect((await entryOf()).accepted).toBeGreaterThanOrEqual(2);
    expect(personalStt).toBeDefined();
    await service.disable();
  });

  it('A still learns (B data is still recorded) as soon as the speaker confirms; B no longer proposes', async () => {
    const original = 'mở browser workspace testing';
    // Agent's promise deliberately never resolves: confirmed words must still
    // reach A/B without waiting for task success or a second callback.
    const { service, sent, send, personalStt } = await harness({
      withPersonalStt: true,
      transcribe: async () => original,
      sendImpl: async () => new Promise(() => undefined),
      updates: [[voiceUpdate(1)]],
    });
    await vi.waitFor(() => expect(promptButtons(sent)).toHaveLength(2), { timeout: 5_000 });
    const query = {
      id: 'approve-b', from: { id: 42 }, data: promptButtons(sent)[0], message: { chat: { id: 99 } },
    };
    const direct = service as unknown as { handleCallback: (q: typeof query) => Promise<void> };
    await direct.handleCallback(query);
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce(), { timeout: 5_000 });
    expect((await personalStt?.propose('42', 'mở browser workspace testng'))?.source).not.toBe('B');
    expect(await personalStt?.promptFor('42')).toContain('testing');
    const trace = await personalStt?.proposeWithTrace('42', original);
    expect(trace?.C).toEqual({ status: 'skipped' });
    expect(trace?.B).toEqual({ status: 'skipped' });
    expect(sent.some((entry) => String(entry.body.text).includes('Lệnh đã thành công'))).toBe(false);
    await service.disable();
  });

  it('never learns anything when the speaker cancels without approving', async () => {
    const { service, sent, send, personalStt } = await harness({
      withPersonalStt: true,
      updates: [[voiceUpdate(1)], (done) => [press(2, promptButtons(done)[1])]],
    });
    await vi.waitFor(() => expect(sent.some((entry) =>
      entry.method === 'answerCallbackQuery' && String(entry.body.text).includes('hủy')
    )).toBe(true));
    expect(send).not.toHaveBeenCalled();
    const trace = await personalStt?.proposeWithTrace('42', 'Mở Chrome kiểm tra email');
    expect(trace?.B).toEqual({ status: 'skipped' });
    expect(trace?.C).toEqual({ status: 'skipped' });
    expect(await personalStt?.promptFor('42')).not.toContain('kiểm');
    await service.disable();
  });

  it('ignores a button pressed by someone else, and a button pressed twice', async () => {
    const stranger = await harness({
      updates: [[voiceUpdate(1)], (done) => [press(2, promptButtons(done)[0], 777)]],
    });
    await vi.waitFor(() => expect(stranger.sent.some((entry) => entry.method === 'answerCallbackQuery')).toBe(true));
    expect(stranger.send).not.toHaveBeenCalled();
    expect(String(stranger.sent.find((entry) => entry.method === 'answerCallbackQuery')?.body.text)).toContain(
      'hết hạn'
    );
    await stranger.service.disable();

    const twice = await harness({
      updates: [
        [voiceUpdate(1)],
        (done) => [press(2, promptButtons(done)[0]), press(3, promptButtons(done)[0])],
      ],
    });
    await vi.waitFor(() => expect(twice.send).toHaveBeenCalledTimes(1));
    await vi.waitFor(() =>
      expect(twice.sent.filter((entry) => entry.method === 'answerCallbackQuery')).toHaveLength(2)
    );
    expect(twice.send).toHaveBeenCalledTimes(1);
    await twice.service.disable();
  });

  it('is told that voice is not set up when there is no transcriber', async () => {
    const { service, sent, downloads } = await harness({ updates: [[voiceUpdate(1)]], withTranscriber: false });
    await vi.waitFor(() => expect(sent.some((entry) => String(entry.body.text).includes('chưa được bật'))).toBe(true));
    expect(downloads).toHaveLength(0);
    await service.disable();
  });

  it('refuses a long voice note without downloading it', async () => {
    const { service, sent, downloads, transcribe } = await harness({
      updates: [[voiceUpdate(1, { duration: 300 })]],
    });
    await vi.waitFor(() => expect(sent.some((entry) => String(entry.body.text).includes('60 giây'))).toBe(true));
    expect(downloads).toHaveLength(0);
    expect(transcribe).not.toHaveBeenCalled();
    await service.disable();
  });

  it('reports a recognition failure and an empty transcript without starting any work', async () => {
    const failing = await harness({
      updates: [[voiceUpdate(1)]],
      transcribe: async () => {
        throw new Error('STT_HTTP_500');
      },
    });
    await vi.waitFor(() => expect(failing.sent.some((entry) =>
      String(entry.body.text).includes('Không xử lý được')
    )).toBe(true));
    expect(failing.send).not.toHaveBeenCalled();
    await failing.service.disable();

    const empty = await harness({ updates: [[voiceUpdate(1)]], transcribe: async () => '   ' });
    await vi.waitFor(() => expect(empty.sent.some((entry) =>
      String(entry.body.text).includes('Không nghe rõ')
    )).toBe(true));
    await empty.service.disable();
  });

  it('refuses a file that Telegram reports as too large before downloading it', async () => {
    const { service, sent, downloads } = await harness({
      updates: [[voiceUpdate(1, { file_size: undefined })]],
      fileSize: MAX_VOICE_BYTES + 10,
    });
    await vi.waitFor(() => expect(sent.some((entry) => entry.method === 'sendMessage')).toBe(true));
    expect(downloads).toHaveLength(0);
    await service.disable();
  });
});
