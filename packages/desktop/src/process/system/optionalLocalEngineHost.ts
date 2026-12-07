/** Opt-in lifecycle boundary for trusted, installed Local AI engine adapters.
 * Registration is metadata-only. The package authority must verify provenance
 * and permissions before registering an adapter; this is not an installer.
 */
export type LocalAiCapability = 'chat' | 'vision' | 'embedding' | 'speech-to-text' | 'text-to-speech' | 'image' | 'video';

export type LocalAiModel = Readonly<{
  id: string;
  format: string;
  capability: LocalAiCapability;
}>;

export interface LocalAiEngine {
  start(model: LocalAiModel, signal: AbortSignal): Promise<void>;
  stop(): Promise<void>;
}

export type LocalAiEngineRegistration = Readonly<{
  id: string;
  version: string;
  formats: readonly string[];
  capabilities: readonly LocalAiCapability[];
  /** Called only for an explicit execution using an installed adapter. */
  create: () => LocalAiEngine;
}>;

/**
 * No constructor, registration, enable or discovery action starts an engine.
 * A single active lease prevents competing engines from exhausting memory.
 * Failed cleanup blocks further execution until cleanup is retried.
 */
export class OptionalLocalEngineHost {
  private enabled = false;
  private busy = false;
  private cleanupPending: LocalAiEngine | undefined;
  private readonly registrations = new Map<string, LocalAiEngineRegistration>();

  registerInstalled(registration: LocalAiEngineRegistration): void {
    if (!registration.id.trim() || !registration.version.trim() || !registration.formats.length || !registration.capabilities.length) {
      throw new Error('LOCAL_AI_INVALID_ENGINE');
    }
    if (this.registrations.has(registration.id)) throw new Error('LOCAL_AI_DUPLICATE_ENGINE');
    this.registrations.set(registration.id, {
      ...registration,
      formats: [...registration.formats],
      capabilities: [...registration.capabilities],
    });
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  listCompatible(model: LocalAiModel): ReadonlyArray<{ id: string; version: string }> {
    return [...this.registrations.values()]
      .filter(engine => engine.formats.includes(model.format) && engine.capabilities.includes(model.capability))
      .map(({ id, version }) => ({ id, version }));
  }

  async run<T>(
    engineId: string,
    model: LocalAiModel,
    signal: AbortSignal,
    execute: (engine: LocalAiEngine) => Promise<T>,
  ): Promise<T> {
    if (!this.enabled) throw new Error('LOCAL_AI_DISABLED');
    if (this.busy) throw new Error('LOCAL_AI_BUSY');
    if (this.cleanupPending) throw new Error('LOCAL_AI_CLEANUP_REQUIRED');
    const registration = this.registrations.get(engineId);
    if (!registration) throw new Error('LOCAL_AI_ENGINE_NOT_INSTALLED');
    if (!registration.formats.includes(model.format) || !registration.capabilities.includes(model.capability)) {
      throw new Error('LOCAL_AI_MODEL_INCOMPATIBLE');
    }
    signal.throwIfAborted();
    this.busy = true;
    try {
      const engine = registration.create();
      this.cleanupPending = engine;
      try {
        await engine.start(model, signal);
        signal.throwIfAborted();
        if (!this.enabled) throw new Error('LOCAL_AI_DISABLED');
        return await execute(engine);
      } finally {
        await this.cleanUp();
      }
    } finally {
      this.busy = false;
    }
  }

  async retryCleanup(): Promise<void> {
    if (this.busy) throw new Error('LOCAL_AI_BUSY');
    this.busy = true;
    try {
      await this.cleanUp();
    } finally {
      this.busy = false;
    }
  }

  private async cleanUp(): Promise<void> {
    if (this.cleanupPending) {
      await this.cleanupPending.stop();
      this.cleanupPending = undefined;
    }
  }
}
