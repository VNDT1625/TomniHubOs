/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';

import type {
  AppendDurableEventInput,
  DurableAgentEvent,
  DurableEventQuery,
  DurableEventStore,
} from '@process/services/agentChat/durability';
import type { RustSidecarLifecycle } from './runtimeLifecycle';

export type RustHashResult = { algorithm: 'sha256'; digest: string };

export class RustRuntimeAccelerator {
  constructor(private readonly lifecycle: RustSidecarLifecycle) {}

  async sha256File(filePath: string): Promise<string> {
        const result = await this.lifecycle.requestWithFallback<RustHashResult>('hash.sha256', { filePath }, async () => {
      const hash = createHash('sha256');
      for await (const chunk of createReadStream(filePath, { highWaterMark: 64 * 1024 })) hash.update(chunk);
      return { algorithm: 'sha256', digest: hash.digest('hex') };
    });
    return result.value.digest;
  }

  async sha256Bytes(bytes: Uint8Array): Promise<string> {
    const result = await this.lifecycle.requestWithFallback<RustHashResult>(
      'hash.sha256',
      { bytesBase64: Buffer.from(bytes).toString('base64') },
      async () => ({ algorithm: 'sha256', digest: createHash('sha256').update(bytes).digest('hex') })
    );
    return result.value.digest;
  }
}

const DEFAULT_MIRRORED_KINDS = new Set([
  'session.created',
  'session.updated',
  'run.started',
  'run.completed',
  'run.error',
  'run.cancelled',
  'tool.started',
  'tool.completed',
  'tool.error',
  'permission.requested',
  'permission.resolved',
  'agent.spawned',
  'agent.stopped',
]);

/**
 * Keeps the existing TypeScript journal authoritative and asynchronously mirrors
 * bounded, already-redacted lifecycle metadata to Rust. A sidecar failure can
 * never delay or invalidate the primary event chain.
 */
export class RustMirroredDurableEventStore implements DurableEventStore {
  private mirrorPending = 0;
  private static readonly MAX_MIRROR_PENDING = 64;

  constructor(
    private readonly primary: DurableEventStore,
    private readonly lifecycle: RustSidecarLifecycle,
    private readonly mirroredKinds: ReadonlySet<string> = DEFAULT_MIRRORED_KINDS
  ) {}

  initialize(): Promise<void> {
    return this.primary.initialize();
  }

  async append(input: AppendDurableEventInput): Promise<DurableAgentEvent> {
    const event = await this.primary.append(input);
        if (this.mirroredKinds.has(event.kind) && this.mirrorPending < RustMirroredDurableEventStore.MAX_MIRROR_PENDING) {
      this.mirrorPending += 1;
      // The authoritative primary journal is already committed. Bound optional mirror work.
      void Promise.resolve()
        .then(() => this.lifecycle.request('journal.append', {
          stream: event.sessionId,
          kind: event.kind,
          payload: event,
        }))
        .catch((): void => undefined)
        .finally(() => { this.mirrorPending -= 1; });
    }
    return event;
  }

  query(query?: DurableEventQuery): Promise<DurableAgentEvent[]> {
    return this.primary.query(query);
  }

  latestSequence(): Promise<number> {
    return this.primary.latestSequence();
  }

  replaceAll(events: DurableAgentEvent[]): Promise<void> {
    return this.primary.replaceAll(events);
  }
}
