import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();
const read = (path: string): string => {
  const absolute = resolve(ROOT, path);
  if (!existsSync(absolute)) throw new Error(`MakeVideo video source missing: ${path}`);
  return readFileSync(absolute, 'utf8');
};

describe('MakeVideo video generation composition', () => {
  it('resolves the saved video default in Main and routes frame bytes through the shared broker', () => {
    const bridge = read('packages/desktop/src/process/makevideo/makeVideoBridge.ts');
    const generator = read('packages/desktop/src/process/makevideo/videoClipGen.ts');
    const authority = read('packages/desktop/src/process/makevideo/videoClipEgressAuthority.ts');
    const broker = read(
      'packages/desktop/src/process/services/security/providerExecution/providerExecutionBroker.ts',
    );
    const payload = read(
      'packages/desktop/src/process/services/security/providerExecution/providerMediaPayload.ts',
    );

    expect(bridge).toContain('createVideoClipEgressAuthority');
    expect(bridge).toContain("parseMediaDefaults(await ProcessConfig.get('ai.mediaModelDefaults')).video");
    expect(bridge).toContain('egressAuthority: brokeredVideoClipEgressAuthority');
    expect(generator).toContain('imageBytes: startFrame.bytes');
    expect(generator).not.toContain('modelId');
    expect(generator).not.toContain('api_key');
    expect(authority).toContain('formatGatewayModelId(model.providerId, model.modelId)');
    expect(authority).toContain("kind: 'video'");
    expect(authority).toContain('maxOutputBytes: request.maxOutputBytes');
    expect(payload).toContain('imageDataUri(input.imageBytes, input.imageMimeType)');
    expect(payload).toContain('maxOutputBytes: input.maxOutputBytes ?? null');
  });

  it('submits, polls, validates and downloads the xAI MP4 inside the pinned Main broker', () => {
    const broker = read(
      'packages/desktop/src/process/services/security/providerExecution/providerExecutionBroker.ts',
    );

    expect(broker).toContain("url.hostname !== 'vidgen.x.ai'");
    expect(broker).toContain('downloadValidatedXaiVideo');
    expect(broker).toContain("'GET'");
    expect(broker).toContain("{ accept: 'video/mp4', 'accept-encoding': 'identity' }");
    expect(broker).toContain('MAX_PROVIDER_VIDEO_BYTES');
    expect(broker).toContain('mediaBytes: downloaded.mediaBytes');
    expect(broker).not.toContain('url: validateXaiVideoUrl(pollVideo)');
  });
});
