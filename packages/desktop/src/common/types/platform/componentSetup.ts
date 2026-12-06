/** Read-only device component inventory. A present file is NOT proof of a working runtime. */
export type ComponentId = 'core' | 'cli' | 'mtui' | 'runtime' | 'laya' | 'local-llm' | 'stt' | 'tts' | 'chromium';
export type ComponentState = 'ready' | 'present' | 'missing' | 'checking' | 'error' | 'unknown' | 'disabled';
export type ComponentStatus = Readonly<{
  id: ComponentId;
  required: boolean;
  state: ComponentState;
}>;
// Allowlisted local registry model tags. No arbitrary URL or executable installation.
export const SETUP_OLLAMA_MODELS = [
  { id: 'qwen2.5:0.5b', approximateMb: 398 },
  { id: 'qwen2.5:1.5b', approximateMb: 986 },
] as const;
export type SetupOllamaModel = (typeof SETUP_OLLAMA_MODELS)[number]['id'];
export type OllamaSetupStatus = Readonly<{
  reachable: boolean;
  installed: readonly SetupOllamaModel[];
  active: SetupOllamaModel | null;
}>;
export type ChromiumComponentStatus = Readonly<{ version: string; state: ComponentState; operation: 'installing' | 'removing' | null; canInstall: boolean; canRemove: boolean }>;
export type ComponentSetupSnapshot = Readonly<{
  components: readonly ComponentStatus[];
    packaged: boolean;
  chromium?: ChromiumComponentStatus;
  ramBytes: number;
  cpuCount: number;
    freeDiskBytes: number | null;
    ollama?: OllamaSetupStatus;
  optionalAi?: Readonly<{ active: 'laya' | 'stt' | null; failed: 'laya' | 'stt' | null }>;
}>;
