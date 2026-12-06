import { describe, expect, it, vi } from 'vitest';
import { OllamaSetupAdapter } from '../../../packages/desktop/src/process/system/ollamaSetupAdapter';

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
describe('Ollama setup adapter', () => {
  it('detects an available daemon with no models', async () => {
    const fetcher = vi.fn(async () => json({ models: [] }));
    expect(await new OllamaSetupAdapter(fetcher as unknown as typeof fetch).status()).toEqual({ reachable: true, installed: [], active: null });
  });
  it('downloads only a curated local model and verifies it exists afterward', async () => {
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url.startsWith('http://127.0.0.1:11434/')).toBe(true);
      expect(init?.redirect).toBe('error');
      if (url.endsWith('/api/pull')) {
        expect(JSON.parse(String(init?.body))).toEqual({ model: 'qwen2.5:0.5b', stream: false, insecure: false });
        return json({ status: 'success' });
      }
      return json({ models: [{ name: 'qwen2.5:0.5b' }] });
    });
    const adapter = new OllamaSetupAdapter(fetcher as unknown as typeof fetch);
    await expect(adapter.pull('https://unknown.example/model')).rejects.toThrow('OLLAMA_MODEL_NOT_ALLOWED');
    expect(fetcher).not.toHaveBeenCalled();
    await adapter.pull('qwen2.5:0.5b');
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect((await adapter.status()).installed).toEqual(['qwen2.5:0.5b']);
  });
  it('does not report successful installation if the daemon cannot confirm the model', async () => {
    const fetcher = vi.fn(async (url: string) => url.endsWith('/api/pull') ? json({ status: 'success' }) : json({ models: [] }));
    const adapter = new OllamaSetupAdapter(fetcher as unknown as typeof fetch);
    await expect(adapter.pull('qwen2.5:0.5b')).rejects.toThrow('OLLAMA_MODEL_NOT_CONFIRMED');
    expect((await adapter.status()).active).toBeNull();
  });
  it('rejects concurrent pulls and cancels the request safely', async () => {
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/tags')) return json({ models: [] });
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('cancelled')), { once: true });
      });
    });
    const adapter = new OllamaSetupAdapter(fetcher as unknown as typeof fetch);
    const pull = adapter.pull('qwen2.5:1.5b');
    const result = expect(pull).rejects.toThrow('cancelled');
    await expect(adapter.pull('qwen2.5:0.5b')).rejects.toThrow('OLLAMA_DOWNLOAD_BUSY');
    expect((await adapter.status()).active).toBe('qwen2.5:1.5b');
    adapter.cancel();
    await result;
    expect((await adapter.status()).active).toBeNull();
  });
});
