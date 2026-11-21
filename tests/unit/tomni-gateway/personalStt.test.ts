import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  COMMON_ENGLISH_STT_TERMS,
  PersonalSttStore,
  collectSttTerms,
  suggestVerifiedCommand,
} from '@process/services/telegram/personalStt';
import { parseVoiceCallback, voiceCallbackData } from '@process/services/telegram/voice';

const paths: string[] = [];
afterEach(async () => {
  await Promise.all(paths.splice(0).map((file) => rm(file, { recursive: true, force: true })));
});
async function createStore() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'tomny-personal-stt-'));
  paths.push(dir);
  const location = path.join(dir, 'telegram-stt.json');
  return { store: new PersonalSttStore(location), location };
}

describe('Telegram on-device personal STT', () => {
  it('contains English software vocabulary out of the box', () => {
    expect(COMMON_ENGLISH_STT_TERMS).toContain('browser');
    expect(COMMON_ENGLISH_STT_TERMS).toContain('GitHub');
  });

  it('learns words from ordinary chat but drops credentials and URLs', () => {
    expect(collectSttTerms('Mở browser trong workspace dự án')).toMatchObject({
      vocabulary: expect.arrayContaining(['browser', 'workspace']),
      english: expect.arrayContaining(['browser', 'workspace']),
    });
    expect(collectSttTerms('API key: 123456789')).toEqual({ vocabulary: [], english: [] });
    expect(collectSttTerms('https://example.org/browser')).toEqual({ vocabulary: [], english: [] });
  });

  it('isolates profiles, persists learned terms and deletes them on revocation', async () => {
    const { store, location } = await createStore();
    await store.observeChat('42', 'Mở browser trong workspace testing');
    const prompt = await store.promptFor('42');
    expect(prompt).toContain('testing');
    expect(await store.promptFor('43')).not.toContain('testing');
    expect(await new PersonalSttStore(location).promptFor('42')).toContain('testing');
    await store.forget('42');
    expect(await new PersonalSttStore(location).promptFor('42')).not.toContain('testing');
  });

  it('verified historical commands are recorded but no longer proposed (B and A retired); refuses changed first action', async () => {
    const { store } = await createStore();
    await store.confirmCommand('42', 'mở trình duyệt chrome ngay');
    expect(await store.suggest('42', 'mở trình duyệt cơm ngay')).toBeUndefined();
    expect(await store.suggest('42', 'đóng trình duyệt chrome ngay')).toBeUndefined();
    expect((await store.propose('43', 'mở trình duyệt cơm ngay'))?.source).not.toBe('B');
    expect(suggestVerifiedCommand('mở', ['mở trình duyệt chrome'])).toBeUndefined();
  });

  it('never retains sensitive verified commands', async () => {
    const { store } = await createStore();
    await store.confirmCommand('42', 'mở password 123456789');
    expect(await store.suggest('42', 'mở password 123456788')).toBeUndefined();
  });

  it('records a speaker-confirmed mishearing, survives reload without cross-user leakage, but C no longer proposes', async () => {
    const { store, location } = await createStore();
    await store.confirmCorrection('42', 'Hãy mở cơm', 'Hãy mở Chrome');
    expect(await store.auditFor('42')).toMatchObject({ saved: true, correctionCount: 1 });
    expect(await new PersonalSttStore(location).auditFor('42')).toMatchObject({ saved: true, correctionCount: 1 });
    expect(await store.auditFor('43')).toMatchObject({ correctionCount: 0 });
    // The retired C stage never proposes, and its trace is skipped.
    expect((await store.propose('42', 'hãy mở cơm.'))?.source).not.toBe('C');
    expect((await new PersonalSttStore(location).propose('42', 'Hãy mở cơm'))?.source).not.toBe('C');
    const trace = await store.proposeWithTrace('42', 'Hãy mở cơm');
    expect(trace.C).toEqual({ status: 'skipped' });
    expect(trace.B).toEqual({ status: 'skipped' });
    expect((await store.propose('43', 'Hãy mở cơm'))?.source).not.toBe('C');
    await store.forget('42');
    expect(await new PersonalSttStore(location).auditFor('42')).toMatchObject({ saved: false, correctionCount: 0 });
  });

  it('records A+B data without C when the raw STT transcript is approved unchanged; B/C stay skipped', async () => {
    const { store, location } = await createStore();
    const sentence = 'Mở browser trong workspace testing';
    expect(await store.confirmApprovedVoice('42', sentence, sentence)).toEqual({ A: true, B: true, C: false });
    const reloaded = new PersonalSttStore(location);
    const prompt = await reloaded.promptFor('42');
    expect(prompt).toContain('browser');
    expect(prompt).toContain('workspace');
    expect(await reloaded.auditFor('42')).toMatchObject({ saved: true, commandCount: 1, correctionCount: 0 });
    const trace = await reloaded.proposeWithTrace('42', 'Mở browser trong workspace teting');
    expect(trace.B).toEqual({ status: 'skipped' });
    expect(trace.C).toEqual({ status: 'skipped' });
    expect(trace.selected?.source).not.toBe('B');
    expect(trace.selected?.source).not.toBe('C');
    expect(await new PersonalSttStore(location).auditFor('43')).toMatchObject({ saved: false, commandCount: 0 });
  });

  it('records A+B+C data from an A/B suggestion the speaker selects and confirms; only A may propose', async () => {
    const { store, location } = await createStore();
    const heard = 'mở trình duyệt cơm ngay';
    const approved = 'mở trình duyệt chrome ngay';
    expect(await store.confirmApprovedVoice('42', heard, approved)).toEqual({ A: true, B: true, C: true });
    const reloaded = new PersonalSttStore(location);
    expect(await reloaded.auditFor('42')).toMatchObject({ saved: true, commandCount: 1, correctionCount: 1 });
    const trace = await reloaded.proposeWithTrace('42', heard);
    expect(trace.C).toEqual({ status: 'skipped' });
    expect(trace.B).toEqual({ status: 'skipped' });
    expect(trace.selected?.source).not.toBe('C');
    expect(trace.selected?.source).not.toBe('B');
    expect(await store.promptFor('42')).toContain('chrome');
  });

  it('records A+B+C data from manual correction; the confirmed mishearing is not replayed as a C proposal', async () => {
    const { store } = await createStore();
    const heard = 'mở kìm vị cơm';
    const chosen = 'Mở trình duyệt Chrome';
    expect(await store.confirmApprovedVoice('42', heard, chosen)).toEqual({ A: true, B: true, C: true });
    expect(await store.auditFor('42')).toMatchObject({ saved: true, commandCount: 1, correctionCount: 1 });
    const proposal = await store.propose('42', heard);
    expect(proposal?.source).not.toBe('C');
    expect(proposal?.text).not.toBe(chosen);
    const prompt = await store.promptFor('42');
    expect(prompt).toContain('chrome');
    expect(prompt).not.toContain('kìm');
    expect(prompt).not.toContain('cơm');
  });

  it('never learns a secret or too-long B/C command even after approval', async () => {
    const { store } = await createStore();
    expect(await store.confirmApprovedVoice('42', 'đọc mã', 'đọc token 123456789')).toEqual({
      A: false,
      B: false,
      C: false,
    });
    const long = 'hãy mở ' + 'browser '.repeat(30);
    const learned = await store.confirmApprovedVoice('42', long, long);
    expect(learned.B).toBe(false);
    expect(learned.C).toBe(false);
    expect(await store.suggest('42', 'đọc token 123456788')).toBeUndefined();
  });

    it('audits the persisted A/B/C pool from disk, not just the live in-memory store', async () => {
    const { store, location } = await createStore();
    expect(await store.auditFor('42')).toMatchObject({ saved: false, vocabularyCount: 0 });
    const heard = 'Mở kìm vị cơm';
    const corrected = 'Mở trình duyệt Chrome';
    expect(await store.confirmApprovedVoice('42', heard, corrected)).toEqual({ A: true, B: true, C: true });
    const audit = await store.auditFor('42');
    expect(audit).toMatchObject({
      saved: true, commandCount: 1, correctionCount: 1,
    });
    expect(audit.vocabularyCount).toBeGreaterThanOrEqual(2);
    expect(audit.topVocabulary).toContain('chrome');
    expect(await new PersonalSttStore(location).auditFor('42')).toEqual(audit);
    expect(await store.auditFor('43')).toMatchObject({ saved: false, commandCount: 0 });
  });

  it('serializes simultaneous approvals for two voice messages without losing any B/C records (recording only)', async () => {
    const { store, location } = await createStore();
    const [one, two] = await Promise.all([
      store.confirmApprovedVoice('42', 'Mở kìm vị cơm', 'Mở trình duyệt Chrome'),
      store.confirmApprovedVoice('42', 'Bật trơm ngay bây giờ', 'Bật Chrome ngay bây giờ'),
    ]);
    expect(one).toEqual({ A: true, B: true, C: true });
    expect(two).toEqual({ A: true, B: true, C: true });
    const reloaded = new PersonalSttStore(location);
    expect(await reloaded.auditFor('42')).toMatchObject({
      saved: true, commandCount: 2, correctionCount: 2,
    });
    // C is retired from the live chain: records exist but never produce a C proposal.
    expect((await reloaded.propose('42', 'Mở kìm vị cơm'))?.source).not.toBe('C');
    expect((await reloaded.propose('42', 'Bật trơm ngay bây giờ'))?.source).not.toBe('C');
    expect((await reloaded.proposeWithTrace('42', 'Mở kìm vị cơm')).C).toEqual({ status: 'skipped' });
  });

  it('voice corrections remain explicit telegram button actions', () => {
    for (const action of ['ok', 'no', 'use', 'fix', 'done'] as const) {
      expect(parseVoiceCallback(voiceCallbackData(action, 'abc123def456'))).toEqual({ action, id: 'abc123def456' });
    }
  });
  describe('M: context word memory (CM)', () => {
    it('learns, persists and proposes with source M only for the same word in the same context', async () => {
      const { store, location } = await createStore();
      await store.confirmApprovedVoice('42', 'tôi on cơm', 'tôi ăn cơm');
      const reloaded = new PersonalSttStore(location);
      const hit = await reloaded.proposeWithTrace('42', 'hôm nay tôi on cơm nhé');
      expect(hit.selected).toMatchObject({ source: 'M', text: 'hôm nay tôi ăn cơm nhé' });
      expect(hit.M).toEqual({ status: 'suggested', text: 'hôm nay tôi ăn cơm nhé' });
      expect(hit.fusion?.length).toBe(1);
      const miss = await reloaded.proposeWithTrace('42', 'bật nút on lên');
      expect(miss.selected).toBeUndefined();
      expect(miss.M).toEqual({ status: 'none' });
    });

    it('does not leak between users and is cleared by forget', async () => {
      const { store, location } = await createStore();
      await store.confirmApprovedVoice('42', 'tôi on cơm', 'tôi ăn cơm');
      expect((await store.proposeWithTrace('43', 'hôm nay tôi on cơm nhé')).selected).toBeUndefined();
      await store.forget('42');
      expect((await store.proposeWithTrace('42', 'hôm nay tôi on cơm nhé')).selected).toBeUndefined();
      const disk = JSON.parse(await readFile(location, 'utf8')) as { profiles: Record<string, unknown> };
      expect(disk.profiles['42']).toBeUndefined();
    });

    it('loads old profiles without fusion, drops malformed fusion data and bounds its size', async () => {
      const { store, location } = await createStore();
      await store.confirmApprovedVoice('42', 'tôi on cơm', 'tôi ăn cơm');
      await store.confirmApprovedVoice('43', 'tôi on cơm', 'tôi ăn cơm');
      const disk = JSON.parse(await readFile(location, 'utf8')) as { profiles: Record<string, Record<string, unknown>> };
      delete disk.profiles['42'].fusion;
      const many = Array.from({ length: 500 }, (_, i) => ({ heard: `từ${i}`, corrected: `đúng${i}`, accepted: 1, rejected: 0 }));
      disk.profiles['43'].fusion = {
        entries: [...many, { heard: 'x', corrected: 5 }, { heard: 'mật khẩu', corrected: 'y', accepted: 1, rejected: 0 }],
        kept: Object.fromEntries(Array.from({ length: 900 }, (_, i) => [`k${i}`, 1])),
      };
      await writeFile(location, JSON.stringify(disk), 'utf8');
      const reloaded = new PersonalSttStore(location);
      expect((await reloaded.proposeWithTrace('42', 'hôm nay tôi on cơm')).selected).toBeUndefined();
      await expect(reloaded.confirmApprovedVoice('42', 'tôi on cơm', 'tôi ăn cơm')).resolves.toMatchObject({ A: true });
      await reloaded.confirmApprovedVoice('43', 'a b', 'a c');
      const saved = JSON.parse(await readFile(location, 'utf8')) as {
        profiles: Record<string, { fusion: { entries: Array<{ heard: string }>; kept: Record<string, number> } }>;
      };
      expect(saved.profiles['43'].fusion.entries.length).toBeLessThanOrEqual(200);
      expect(Object.keys(saved.profiles['43'].fusion.kept).length).toBeLessThanOrEqual(300);
      expect(saved.profiles['43'].fusion.entries.some((e) => e.heard === 'x' || e.heard === 'mật khẩu')).toBe(false);
      expect(saved.profiles['42'].fusion.entries.some((e) => e.heard === 'on')).toBe(true);
    });

    it('records the speaker answer: accepted reinforces, rejected weakens', async () => {
      const { store, location } = await createStore();
      await store.confirmApprovedVoice('42', 'tôi on cơm', 'tôi ăn cơm');
      const trace = await store.proposeWithTrace('42', 'hôm nay tôi on cơm nhé');
      const asked = { suggestions: trace.fusion!, applied: trace.selected!.text };
      await store.confirmApprovedVoice('42', 'hôm nay tôi on cơm nhé', 'hôm nay tôi on cơm nhé', asked);
      const entry = async () => (JSON.parse(await readFile(location, 'utf8')) as {
        profiles: Record<string, { fusion: { entries: Array<{ heard: string; accepted: number; rejected: number }> } }>;
      }).profiles['42'].fusion.entries.find((e) => e.heard === 'on')!;
      expect((await entry()).rejected).toBe(1);
      await store.confirmApprovedVoice('42', 'hôm nay tôi on cơm nhé', 'hôm nay tôi ăn cơm nhé', asked);
      expect((await entry()).rejected).toBe(1);
      expect((await entry()).accepted).toBeGreaterThanOrEqual(3);
    });

    it('never learns or proposes from sensitive text', async () => {
      const { store } = await createStore();
      await store.confirmApprovedVoice('42', 'mật khẩu on cơm', 'mật khẩu ăn cơm');
      expect((await store.proposeWithTrace('42', 'mật khẩu on cơm')).selected).toBeUndefined();
    });
  });
});
