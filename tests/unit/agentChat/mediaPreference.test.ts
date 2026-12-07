import { describe, expect, it } from 'vitest';
import { applyMediaPreference } from '@process/services/agentChat/mediaPreference';

describe('runtime media preference', () => {
  const image = { providerId: 'provider-a', modelId: 'image-a' };
  it('changes the prepared prompt for the next media chat turn', () => {
    const first = applyMediaPreference('/image a cat', 'prepared request', { image });
    const second = applyMediaPreference('/image a cat', 'prepared request', { image: { ...image, modelId: 'image-b' } });
    expect(first).toContain(JSON.stringify({modality:'image', ...image}));
    expect(second).toContain('image-b');
    expect(second).not.toContain('image-a');
    expect(second).toContain('does not grant tool or network access');
  });
  it('uses only the requested modality and leaves ordinary chat unchanged', () => {
    expect(applyMediaPreference('/audio song', 'prepared', { image, audioGeneration: { providerId: 'audio', modelId: 'voice' } })).toContain('"modelId":"voice"');
    expect(applyMediaPreference('/video cat', 'prepared', { image })).toBe('prepared');
    expect(applyMediaPreference('hello', 'prepared', { image })).toBe('prepared');
  });
  it('rejects malformed or extra reference fields without exposing them', () => {
    expect(applyMediaPreference('/image cat','prepared',{image:{...image,extra:'private'}})).toBe('prepared');
    expect(applyMediaPreference('/image cat','prepared',{image:{...image,modelId:'bad\nvalue'}})).toBe('prepared');
  });
});
