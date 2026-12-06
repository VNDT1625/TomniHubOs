import { describe, expect, it } from 'vitest';
import { addPresentationGuidance, NATIVE_ACCEPTANCE_GUIDANCE } from '@/common/chat/presentationGuidance';
import { parseRichUiSpec } from '@/renderer/components/Markdown/richUi/richUiSpec';
import { generateCandidateSpans } from '@process/services/security/candidateSpans';

describe('shared automatic presentation guidance', () => {
    it('keeps native acceptance examples renderable by the real schema validator', () => {
    const examples = NATIVE_ACCEPTANCE_GUIDANCE.split('\n').filter((line) => line.startsWith('{"version":1,'));
    expect(examples).toHaveLength(2);
    for (const source of examples) expect(parseRichUiSpec(source).ok).toBe(true);
  });
  it('does not mark the words Token Motion or Token Processing as credential candidates', () => {
    const samples = ['Token Motion V1', 'Token Processing Response', 'Motion Scene V2'];
    for (const sample of samples) expect(generateCandidateSpans(sample).candidates).toEqual([]);
  });
    it('requires actual native fences for explicit 4-system acceptance tests and follow-ups', () => {
    const prior = '# TOMNI ULTIMATE PRESENTATION TEST — ALL 4 SYSTEMS\nTEST 2 — MOTION ENGINE\nmotion-scene, characterId and video_search';
    const direct = addPresentationGuidance(prior, 'prepared acceptance prompt');
    expect(direct).toContain('[TomniNativeRendererAcceptance]');
    expect(direct).toContain('Do not replace motion or motion-scene');
    expect(direct).toContain('"type":"motion-scene"');
    expect(direct).toContain('"type":"knowledge"');
    expect(direct).toContain('prepared acceptance prompt');
    expect(addPresentationGuidance('làm đi', undefined, [prior])).toContain('[TomniNativeRendererAcceptance]');
    expect(addPresentationGuidance('video và motion vẫn k có', undefined, [prior])).toContain('[TomniNativeRendererAcceptance]');
    expect(addPresentationGuidance('làm đi', undefined, ['Đề xuất 4 cải tiến'])).toBeUndefined();
        expect(addPresentationGuidance('xin chào')).toBeUndefined();
    expect(addPresentationGuidance('Tôi có ba máy cấu hình khác nhau, chọn cái nào tốt hơn?')).toContain('[TomniPresentation]');
  });

  it('injects visual affordances for explanatory turns without requiring /visual', () => {
    expect(addPresentationGuidance('Giải thích kiến trúc MCP Gateway')).toContain('[TomniPresentation]');
    expect(addPresentationGuidance('Giải thích kiến trúc MCP Gateway')).toContain('[TomniVisualExplanationV3]');
    expect(addPresentationGuidance('compare sequential and parallel', 'existing directives')).toContain(
      'existing directives'
    );
  });
    it('does not tell the assistant to announce galleries or require image trigger phrases', () => {
    const guidance = addPresentationGuidance('Giải thích kiến trúc MCP Gateway') ?? '';
    expect(guidance).toContain('Never ask the user to say gallery');
    expect(guidance).toContain('Do not mention image search');
    expect(guidance).not.toContain('The app finds real public images automatically');
  });
  it('leaves simple chat, explicit slash modes, and package commands alone', () => {
            expect(addPresentationGuidance('xin chào')).toBeUndefined();
    expect(addPresentationGuidance('Tôi có ba máy cấu hình khác nhau, chọn cái nào tốt hơn?')).toContain('[TomniPresentation]');
    expect(addPresentationGuidance('Đề xuất 4 cải tiến theo mức ưu tiên')).toContain('feature-list');
    expect(addPresentationGuidance('So sánh trực quan kiến trúc AI')).toContain('timeline');
    expect(addPresentationGuidance('So sánh trực quan kiến trúc AI')).toContain('Auto/Cards/Table/Read');
    expect(addPresentationGuidance('/visual giải thích')).toBeUndefined();
    expect(addPresentationGuidance('/build0 thiết kế trang web')).toBeUndefined();
    expect(addPresentationGuidance('')).toBeUndefined();
  });
});
