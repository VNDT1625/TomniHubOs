import { describe, expect, it } from 'vitest';
import {
  detectMediaGenerationKind,
  expandMediaCommand,
  extractGeneratedMediaReferences,
} from '@/common/chat/mediaGeneration';

describe('agent media requests', () => {
  it('identifies slash commands and conversational intents', () => {
    expect(detectMediaGenerationKind('/image a lake at sunrise')).toBe('image');
    expect(detectMediaGenerationKind('/video colorful planets')).toBe('video');
    expect(detectMediaGenerationKind('/audio calm music')).toBe('audio');
        expect(detectMediaGenerationKind('Hãy tạo hình ảnh con mèo')).toBe('image');
    expect(detectMediaGenerationKind('Hãy tạo cho tôi một tấm ảnh con mèo')).toBe('image');
    expect(detectMediaGenerationKind('Làm cho mình 1 đoạn video ngắn')).toBe('video');
    expect(detectMediaGenerationKind('Tạo cho em một bản nhạc')).toBe('audio');
    expect(detectMediaGenerationKind('Tạo một video giới thiệu')).toBe('video');
    expect(detectMediaGenerationKind('Generate audio of rain')).toBe('audio');
    expect(detectMediaGenerationKind('Find images of cats')).toBeNull();
    expect(detectMediaGenerationKind('/imagecraft music')).toBeNull();
  });

  it('expands only slash prompts that have instructions', () => {
    expect(expandMediaCommand('/IMAGE a red fox')).toContain('Create image media for this request: a red fox');
    expect(expandMediaCommand('/video example')).toContain('Use the media generation tools available');
    expect(expandMediaCommand('/audio')).toBeNull();
    expect(expandMediaCommand('draw a cat')).toBeNull();
  });

  it('extracts explicit media paths and links, not arbitrary text or unsafe URLs', () => {
    const content = [
      'Saved image to: C:\\\\Projects\\\\clip\\\\frame.png',
      'Clip: [open](https://cdn.example.com/clip.mp4)',
      'Audio: /workspace/outputs/speech.wav',
      'Rejected: http://example.com/not-secure.mp4',
      'Rejected: https://example.com/malware.exe',
    ].join('\n');
    const refs = extractGeneratedMediaReferences(content);
    expect(refs).toEqual([
      { kind: 'video', source: 'https://cdn.example.com/clip.mp4', remote: true },
      { kind: 'image', source: 'C:\\\\Projects\\\\clip\\\\frame.png', remote: false },
      { kind: 'audio', source: '/workspace/outputs/speech.wav', remote: false },
    ]);
  });

  it('limits media count and rejects oversized outputs', () => {
    expect(extractGeneratedMediaReferences('a'.repeat(120_001))).toEqual([]);
    const many = Array.from({ length: 30 }, (_, index) => 'https://cdn.example.com/' + index + '.png');
    expect(extractGeneratedMediaReferences(many.join(' '))).toHaveLength(6);
  });
});