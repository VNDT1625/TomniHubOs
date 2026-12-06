/**
 * @license
 * Copyright 2026 TomniHubOS
 * SPDX-License-Identifier: Apache-2.0
 */

import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  createLayaPipelinePredictor,
  LayaSidecarClient,
  startLayaWarmup,
  type LayaSidecarConfig,
  type LayaSpawnFunction,
} from '@process/services/security/layaSidecarClient';

const WARMUP = {
  state: { body: 'warm up probe' },
  questions: {},
} as const;

/** Shared by every fake sidecar: a JSON line writer and a newline-delimited reader for stdin. */
const HELPERS = String.raw`
const reply = (value) => process.stdout.write(JSON.stringify(value) + '\n');
let buffered = '';
const onRequest = (handler) => process.stdin.on('data', (chunk) => {
  buffered += chunk;
  let end;
  while ((end = buffered.indexOf('\n')) !== -1) {
    const line = buffered.slice(0, end);
    buffered = buffered.slice(end + 1);
    if (line.trim()) handler(JSON.parse(line));
  }
});
`;

const ANSWER_EVERYTHING = `onRequest((request) => reply({ id: request.id, status: 'ok', answers: {} }));`;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Launches per sidecar script. A child that is killed before it boots still counts, which the old log-file count missed under load. */
const launches = new Map<string, number>();
const countingSpawn: LayaSpawnFunction = (command, args, options) => {
  const script = args[0] ?? '';
  launches.set(script, (launches.get(script) ?? 0) + 1);
  return spawn(command, args, options);
};

const folders: string[] = [];
const clients: LayaSidecarClient[] = [];

afterEach(() => {
  for (const client of clients.splice(0)) client.stop();
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

/** A fake sidecar. Launches are counted at spawn time by countingSpawn, never by the child, so boot speed cannot skew them. */
const fakeSidecar = (body: string): { scriptPath: string; spawns: () => number } => {
  const folder = mkdtempSync(path.join(tmpdir(), 'laya-lifecycle-'));
  folders.push(folder);
  const scriptPath = path.join(folder, 'fake-sidecar.js');
  writeFileSync(scriptPath, `${HELPERS}\n${body}\n`);
  return { scriptPath, spawns: () => launches.get(scriptPath) ?? 0 };
};

const clientFor = (scriptPath: string, options: LayaSidecarConfig = {}): LayaSidecarClient => {
  const client = new LayaSidecarClient({
    pythonPath: process.execPath,
    scriptPath,
    startupTimeoutMs: 5_000,
    retryBaseDelayMs: 5,
    spawnProcess: countingSpawn,
    log: () => undefined,
    ...options,
  });
  clients.push(client);
  return client;
};

describe('warm-up does not block app startup', () => {
  it('returns at once while the model loads, and logs the ready timing without user text', async () => {
    const fake = fakeSidecar(
      `setTimeout(() => reply({ status: 'ready', backend: 'onnx-int8' }), 1200); ${ANSWER_EVERYTHING}`
    );
    const lines: string[] = [];
    const client = clientFor(fake.scriptPath, { log: (_level, message) => lines.push(message) });

    const began = performance.now();
    startLayaWarmup(WARMUP, client);
    // The model takes 1200 ms to load; a start that waited for it would exceed this bound by far.
    expect(performance.now() - began).toBeLessThan(800);
    expect(client.state).toBe('warming');

    // The rest of startup keeps going while the model loads.
    await sleep(100);
    expect(client.state).toBe('warming');

    await expect(client.whenReady(5_000)).resolves.toBe(true);
    expect(client.state).toBe('ready');
    const ready = lines.find((line) => line.includes('ready:'));
    expect(ready).toMatch(/\d+ms after process start/u);
    expect(ready).toContain('backend onnx-int8');
    expect(lines.join('\n')).not.toContain('warm up probe');
  });

  it('a sidecar that cannot be spawned never throws into startup, and ends in failed', async () => {
    const fake = fakeSidecar(ANSWER_EVERYTHING);
    const client = clientFor(fake.scriptPath, { pythonPath: path.join(path.dirname(fake.scriptPath), 'no-python') });

    expect(() => startLayaWarmup(WARMUP, client)).not.toThrow();
    await expect(client.whenReady(5_000)).resolves.toBe(false);
    expect(client.state).toBe('failed');
  });
});

describe('optional model not installed', () => {
  it('degrades immediately without spawning or retrying, even on warmup and prediction', async () => {
    const fake = fakeSidecar(ANSWER_EVERYTHING);
    const client = clientFor(fake.scriptPath, { available: false });
    startLayaWarmup(WARMUP, client);
    await expect(client.whenReady(30_000)).resolves.toBe(false);
    expect(client.state).toBe('failed');
    await expect(client.start()).rejects.toThrow('LAYA_SETUP_REQUIRED');
    await expect(client.predict({ body: 'ordinary input' }, {})).rejects.toThrow('LAYA_SETUP_REQUIRED');
    await expect(
      createLayaPipelinePredictor(client, { readyBudgetMs: 30_000 })({ body: 'ordinary input' }, {})
    ).rejects.toThrow('LAYA_UNAVAILABLE');
    client.stop();
    await expect(client.whenReady(30_000)).resolves.toBe(false);
    expect(fake.spawns()).toBe(0);
  });
});

describe('whenReady budget', () => {
  it('answers false when the budget runs out while the model is loading, and true once it is ready', async () => {
    const fake = fakeSidecar(`setTimeout(() => reply({ status: 'ready' }), 800); ${ANSWER_EVERYTHING}`);
    const client = clientFor(fake.scriptPath);

    const began = performance.now();
    await expect(client.whenReady(100)).resolves.toBe(false);
    expect(performance.now() - began).toBeLessThan(700);
    expect(client.state).toBe('warming');

    await expect(client.whenReady(5_000)).resolves.toBe(true);
  });

  it('answers false at once when startup has already given up', async () => {
    const fake = fakeSidecar('process.exit(3);');
    const client = clientFor(fake.scriptPath);
    await expect(client.start()).rejects.toThrow(/after 3 attempts/u);

    const began = performance.now();
    await expect(client.whenReady(10_000)).resolves.toBe(false);
    expect(performance.now() - began).toBeLessThan(100);
  });

  it('the chat predictor degrades to "still starting" after its budget, and the start goes on in the background', async () => {
    const fake = fakeSidecar(`setTimeout(() => reply({ status: 'ready' }), 800); ${ANSWER_EVERYTHING}`);
    const client = clientFor(fake.scriptPath);
    const predictor = createLayaPipelinePredictor(client, { readyBudgetMs: 120 });

    const began = performance.now();
    await expect(predictor({ body: 'hello' }, {})).rejects.toThrow(/still starting/u);
    expect(performance.now() - began).toBeLessThan(700);

    await expect(client.whenReady(5_000)).resolves.toBe(true);
  });
});

describe('startup retries are bounded and reported', () => {
  it('recovers on later demand after a cooldown without restarting Tomny', async () => {
    const fake = fakeSidecar('process.exit(3);');
    const client = clientFor(fake.scriptPath, { recoveryCooldownMs: 1000 });
    await expect(client.start()).rejects.toThrow(/after 3 attempts/u);
    expect(client.diagnostics).toMatchObject({reason:'retry_cooldown',lastFailure:'process_exit'});
    await expect(client.whenReady(0)).resolves.toBe(false);
    expect(fake.spawns()).toBe(3);
    writeFileSync(fake.scriptPath, HELPERS + "reply({status:'ready'});" + ANSWER_EVERYTHING);
    await sleep(1050);
    await expect(client.whenReady(5000)).resolves.toBe(true);
    expect(fake.spawns()).toBe(4);
    expect(client.diagnostics.reason).toBe('ready');
  }, 10000);

  it('recognizes verified setup completed during the current app session', async () => {
    const fake = fakeSidecar("reply({status:'ready'});" + ANSWER_EVERYTHING);
    let installed = false;
    const client = clientFor(fake.scriptPath, {available:()=>installed});
    await expect(client.whenReady(5000)).resolves.toBe(false);
    expect(client.diagnostics.reason).toBe('setup_required');
    expect(fake.spawns()).toBe(0);
    installed = true;
    await expect(client.whenReady(5000)).resolves.toBe(true);
    expect(fake.spawns()).toBe(1);
  });

  it('recycles an unresponsive ready process after repeated request timeouts', async () => {
    const fake = fakeSidecar("reply({status:'ready'}); onRequest(()=>undefined);");
    const client = clientFor(fake.scriptPath,{requestTimeoutMs:100});
    await client.start();
    await expect(client.predict({body:'first'},{})).rejects.toThrow(/timed out/u);
    expect(fake.spawns()).toBe(1);
    writeFileSync(fake.scriptPath, HELPERS + "reply({status:'ready'});" + ANSWER_EVERYTHING);
    await expect(client.predict({body:'second'},{})).rejects.toThrow(/timed out/u);
    await expect(client.whenReady(5000)).resolves.toBe(true);
    await expect(client.predict({body:'recovered'},{})).resolves.toEqual({answers:{}});
    expect(fake.spawns()).toBe(2);
  });

  it('gives up after three attempts and never spawns again on its own', async () => {
    const fake = fakeSidecar('process.exit(3);');
    const client = clientFor(fake.scriptPath);

    await expect(client.start()).rejects.toThrow(/after 3 attempts/u);
    expect(client.state).toBe('failed');
    await sleep(150);
    expect(fake.spawns()).toBe(3);

    await expect(client.start()).rejects.toThrow(/after 3 attempts/u);
    await expect(client.predict({ body: 'x' }, {})).rejects.toThrow(/not ready/u);
    expect(fake.spawns()).toBe(3);
  });

  it('a warm-up the model rejects is retried and then reported, instead of leaving start() pending', async () => {
    const fake = fakeSidecar(
      `reply({ status: 'ready' }); onRequest((request) => reply({ id: request.id, status: 'error', error: 'model broke' }));`
    );
    const client = clientFor(fake.scriptPath);
    client.setWarmup(WARMUP.state, WARMUP.questions);

    await expect(client.start()).rejects.toThrow(/model broke/u);
    expect(fake.spawns()).toBe(3);
  });

  it('a warm-up that never answers times out, is retried, and is reported', async () => {
    const fake = fakeSidecar(`reply({ status: 'ready' }); onRequest(() => undefined);`);
    const client = clientFor(fake.scriptPath, { warmupTimeoutMs: 100 });
    client.setWarmup(WARMUP.state, WARMUP.questions);

    await expect(client.start()).rejects.toThrow(/timed out/u);
    expect(fake.spawns()).toBe(3);
  });

  it('a sidecar that never reports ready is cut off at the startup timeout and retried', async () => {
    const fake = fakeSidecar('setInterval(() => undefined, 1000);');
    const client = clientFor(fake.scriptPath, { startupTimeoutMs: 120 });

    await expect(client.start()).rejects.toThrow(/Startup timed out/u);
    expect(fake.spawns()).toBe(3);
  });
});

describe('requests in flight', () => {
  it('rejects every request in flight when the sidecar exits, and a retry brings it back', async () => {
    const fake = fakeSidecar(
      `let seen = 0; reply({ status: 'ready' }); onRequest(() => { seen += 1; if (seen === 2) process.exit(1); });`
    );
    const client = clientFor(fake.scriptPath);
    await client.start();

    const first = client.predict({ body: 'one' }, {});
    const second = client.predict({ body: 'two' }, {});
    const results = await Promise.allSettled([first, second]);

    expect(results.map((result) => result.status)).toEqual(['rejected', 'rejected']);
    for (const result of results) {
      expect((result as PromiseRejectedResult).reason.message).toMatch(/exited unexpectedly/u);
    }
    await expect(client.whenReady(5_000)).resolves.toBe(true);
    expect(fake.spawns()).toBe(2);
  });
});

describe('clean shutdown', () => {
  it('stop() rejects in-flight requests and does not start the process again', async () => {
    const fake = fakeSidecar(`reply({ status: 'ready' }); onRequest(() => undefined);`);
    const client = clientFor(fake.scriptPath);
    await client.start();

    const pending = client.predict({ body: 'hanging' }, {});
    client.stop();
    await expect(pending).rejects.toThrow(/stopped/u);

    await sleep(200);
    expect(fake.spawns()).toBe(1);
    expect(client.state).toBe('cold');
  });

  it('shutdown() refuses every later start, so a late request cannot respawn the model at quit', async () => {
    const fake = fakeSidecar(`reply({ status: 'ready' }); ${ANSWER_EVERYTHING}`);
    const client = clientFor(fake.scriptPath);
    await client.start();

    client.shutdown();
    await expect(client.predict({ body: 'late' }, {})).rejects.toThrow(/shut down/u);
    await expect(client.whenReady(100)).resolves.toBe(false);
    await sleep(100);
    expect(fake.spawns()).toBe(1);
  });

  it('stop() during a retry backoff cancels the retry', async () => {
    const fake = fakeSidecar('process.exit(3);');
    const client = clientFor(fake.scriptPath, { retryBaseDelayMs: 300 });

    const starting = client.start();
    await sleep(100);
    client.stop();
    await expect(starting).rejects.toThrow(/stopped/u);

    await sleep(500);
    expect(fake.spawns()).toBe(1);
  });

  it('a process that exits after stop() cannot clear a newer start', async () => {
    const fake = fakeSidecar(`reply({ status: 'ready' }); ${ANSWER_EVERYTHING}`);
    const client = clientFor(fake.scriptPath);
    await client.start();

    client.stop();
    await client.start();
    await expect(client.predict({ body: 'after restart' }, {})).resolves.toEqual({ answers: {} });
    expect(fake.spawns()).toBe(2);
  });
});
