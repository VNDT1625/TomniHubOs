import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const PROJECT_ROOT = process.cwd();
const readSource = (path: string): string => {
  const absolutePath = resolve(PROJECT_ROOT, path);
  if (!existsSync(absolutePath)) throw new Error(`MakeVideo media composition source missing: ${path}`);
  return readFileSync(absolutePath, 'utf8');
};

describe('MakeVideo media execution composition', () => {
  it('routes TTS through the Main provider broker and persists only returned binary audio', () => {
    const bridge = readSource('packages/desktop/src/process/makevideo/makeVideoBridge.ts');
    const voice = readSource('packages/desktop/src/process/makevideo/voiceGen.ts');
    const authority = readSource('packages/desktop/src/process/makevideo/voiceEgressAuthority.ts');
        const broker = readSource(
      'packages/desktop/src/process/services/security/providerExecution/providerExecutionBroker.ts',
    );
    const payload = readSource(
      'packages/desktop/src/process/services/security/providerExecution/providerMediaPayload.ts',
    );
    const bootstrap = readSource('packages/desktop/src/process/bridge/index.ts');

    expect(bridge).toContain('createVoiceEgressAuthority');
    expect(bridge).toContain('resolveModel: async () => parseMediaDefaults');
    expect(bridge).toContain('executeMedia: executeExactProviderMedia');
    expect(bridge).toContain('egressAuthority: brokeredVoiceEgressAuthority');
    expect(authority).toContain("kind: 'tts'");
    expect(authority).toContain('formatGatewayModelId');
    expect(authority).toContain('options.executeMedia');
    expect(voice).toContain('authority.synthesize(makeRequest(text, config)');
    expect(voice).not.toContain('api_key');
    expect(voice).not.toContain('base_url');
    expect(bootstrap).toContain('requestMediaConsent');
        expect(payload).toContain("if (input.kind === 'tts')");
    expect(payload).toContain("responseKind: 'audio'");
    expect(broker).toContain('semanticEgressAuditSink.append');
  });

  it('routes remote STT through the same Main broker only after fresh user confirmation', () => {
    const speech = readSource('packages/desktop/src/process/services/contentExtract/speechTranscription.ts');
    const bootstrap = readSource('packages/desktop/src/process/bridge/index.ts');
    const payload = readSource(
      'packages/desktop/src/process/services/security/providerExecution/providerMediaPayload.ts',
    );

    expect(speech).toContain('options.executeMedia');
    expect(speech).toContain("kind: 'stt'");
    expect(speech).not.toContain('STT_REMOTE_TRANSPORT_DISABLED');
    expect(speech).not.toContain('api_key');
    expect(bootstrap).toContain('registerSpeechTranscriptionBridge');
    expect(bootstrap).toContain('requestMediaConsent');
    expect(payload).toContain('audioSha256');
    expect(payload).not.toContain('audioBytes: audio.toString');
  });
});
