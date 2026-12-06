import { SETUP_OLLAMA_MODELS, type OllamaSetupStatus, type SetupOllamaModel } from '@/common/types/platform/componentSetup';

const BASE = 'http://127.0.0.1:11434';
const allowed = (value: unknown): value is SetupOllamaModel =>
  SETUP_OLLAMA_MODELS.some(model => model.id === value);

export class OllamaSetupAdapter {
  private active: { model: SetupOllamaModel; controller: AbortController } | null = null;
  constructor(private readonly fetcher: typeof fetch = fetch) {}

  async status(): Promise<OllamaSetupStatus> {
    try {
      const response = await this.fetcher(BASE + '/api/tags', { redirect: 'error', signal: AbortSignal.timeout(1500) });
      if (!response.ok) throw new Error('OLLAMA_UNAVAILABLE');
      const data = await response.json() as { models?: { name?: unknown; model?: unknown }[] };
      if (!Array.isArray(data.models)) throw new Error('OLLAMA_INVALID_RESPONSE');
      const installed = data.models.map(item => item.model ?? item.name).filter(allowed);
      return { reachable: true, installed: [...new Set(installed)], active: this.active?.model ?? null };
    } catch {
      return { reachable: false, installed: [], active: this.active?.model ?? null };
    }
  }

  async pull(value: unknown): Promise<void> {
    if (!allowed(value)) throw new Error('OLLAMA_MODEL_NOT_ALLOWED');
    if (this.active) throw new Error('OLLAMA_DOWNLOAD_BUSY');
    const controller = new AbortController();
    this.active = { model: value, controller };
    // This is a user-triggered model download through the installed daemon,
    // not a runtime installer. The daemon owns its model store and verification.
    const timeout = setTimeout(() => controller.abort(), 60 * 60 * 1000);
    try {
      const response = await this.fetcher(BASE + '/api/pull', {
        method: 'POST', redirect: 'error', signal: controller.signal,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: value, stream: false, insecure: false }),
      });
      if (!response.ok) throw new Error('OLLAMA_DOWNLOAD_FAILED');
      const result = await response.json() as { status?: unknown };
      if (result.status !== 'success') throw new Error('OLLAMA_DOWNLOAD_FAILED');
      const status = await this.status();
      if (!status.reachable || !status.installed.includes(value)) throw new Error('OLLAMA_MODEL_NOT_CONFIRMED');
    } finally {
      clearTimeout(timeout);
      this.active = null;
    }
  }

  cancel(): void {
    // Cancels Tomny's request; the user-owned daemon may retain partial data.
    this.active?.controller.abort();
  }
}

export const ollamaSetupAdapter = new OllamaSetupAdapter();
