import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { OmniTrafficRecorder } from '@process/omni-gateway/omniTrafficRecorder';
import { renderOmniTrafficPanel, type TrafficSnapshot } from '../../../scripts/omni-monitor';

const created: string[] = [];
afterEach(async () => {
  await Promise.all(created.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('Omni local inbound/outbound traffic', () => {
  it('stores only allowlisted metadata, never transcripts, tokens or raw tool arguments', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'omni-traffic-'));
    created.push(root);
    const recorder = new OmniTrafficRecorder(root);
    const id = recorder.begin('tg-42', 'Telegram API', 'sendMessage', {
      method: 'sendMessage',
      bytes: 123,
      secret: 'TOP_SECRET',
      prompt: 'private user message',
      hasText: true,
    } as never);
    recorder.finish(id, 'done', { result: 'sent', success: true, token: 'BOT_TOKEN' } as never);
    const filename = path.join(root, '.omni-sidecar', 'omni-traffic.json');
    let saved = '';
    for (let attempt = 0; attempt < 30; attempt += 1) {
      saved = await readFile(filename, 'utf8').catch(() => '');
      if (saved) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(saved).toContain('"method":"sendMessage"');
    expect(saved).not.toContain('TOP_SECRET');
    expect(saved).not.toContain('private user message');
    expect(saved).not.toContain('BOT_TOKEN');
    const snapshot = JSON.parse(saved) as TrafficSnapshot;
    expect(snapshot.rows[0]).toMatchObject({
      requestId: 'tg-42', status: 'done',
      input: { method: 'sendMessage', bytes: 123, hasText: true },
      output: { result: 'sent', success: true },
    });
  });

  it('shows selected input/output, and flags an uncompleted stage after one minute', () => {
    const now = Date.now();
    const snapshot: TrafficSnapshot = {
      version: 1, pid: 1, updatedAt: now,
      rows: [
        { id: 'one', requestId: 'tg-1', source: 'Telegram → STT', operation: 'voice.transcribe',
          status: 'running', startedAt: now - 90_000, updatedAt: now - 90_000,
          input: { bytes: 40_000, mime: 'audio/ogg' }, output: {} },
        { id: 'two', requestId: 'tg-2', source: 'Telegram API', operation: 'sendMessage',
          status: 'done', startedAt: now - 200, updatedAt: now - 100,
          input: { method: 'sendMessage' }, output: { success: true } },
      ],
    };
    const text = renderOmniTrafficPanel(snapshot, now, 'one');
    expect(text).toContain('SUSPECT');
    expect(text).toContain('voice.transcribe');
    expect(text).toContain('INPUT');
    expect(text).toContain('"bytes":40000');
    expect(text).toContain('OUTPUT');
    expect(text).toContain('◀');
    const second = renderOmniTrafficPanel(snapshot, now, 'two');
    expect(second).toContain('"success":true');
  });
});
