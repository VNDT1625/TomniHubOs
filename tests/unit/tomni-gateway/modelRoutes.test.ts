/**
 * @license
 * Copyright 2025 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  startTomniGateway,
  type TomniGatewayCollection,
  type TomniGatewayModelService,
  type TomniGatewayServer,
} from '@process/tomnigateway';
import { afterEach, describe, expect, it, vi } from 'vitest';

const ORIGIN = 'https://model-client.tomni.test';
const SESSION = 'gateway-session-is-not-model-credential';
const CONSUMER_CREDENTIAL = 'consumer-credential-v1';
const servers: TomniGatewayServer[] = [];

const collection = (): TomniGatewayCollection => ({
  list: async () => [],
  get: async () => undefined,
});

const harness = async (model: TomniGatewayModelService) => {
  const server = await startTomniGateway({
    auth: { sessionTokens: [SESSION], allowedOrigins: [ORIGIN] },
    services: {
      collections: {
        conversations: collection(),
        teams: collection(),
        companies: collection(),
        cron: collection(),
        mcp: collection(),
      },
      conversationMessages: async () => [],
      model,
    },
  });
  servers.push(server);
  return server;
};

const post = (server: TomniGatewayServer, body: unknown, credential = CONSUMER_CREDENTIAL): Promise<Response> =>
  fetch(`${server.url}/v1/chat/completions`, {
    method: 'POST',
    headers: {
      origin: ORIGIN,
      'content-type': 'application/json',
      ...(credential ? { authorization: `Bearer ${credential}` } : {}),
    },
    body: JSON.stringify(body),
  });

const validBody = { model: 'gpt-test', messages: [{ role: 'user', content: 'hello' }] };

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

describe('Tomny model gateway route', () => {
  it('keeps safe provider error codes in both buffered and streaming failures without exposing arbitrary error text', async()=>{
    const server=await harness({authorize:async()=>({consumerId:'consumer-1'}),supportsTextStreaming:true,chatCompletions:async({onTextDelta})=>{await onTextDelta?.('partial');throw new Error('PROVIDER_EXECUTION_RATE_LIMITED');}});
    const buffered=await post(server,validBody);
    expect(buffered.status).toBe(502);
    expect((await buffered.json()).error).toMatchObject({code:'PROVIDER_EXECUTION_RATE_LIMITED',message:expect.stringContaining('429')});
    const streamed=await post(server,{...validBody,stream:true});
    const body=await streamed.text();expect(body).toContain('PROVIDER_EXECUTION_RATE_LIMITED');expect(body).not.toContain('[DONE]');
    const unsafe=await harness({authorize:async()=>({consumerId:'consumer-1'}),chatCompletions:async()=>{throw new Error('private-key-and-upstream-body');}});
    const response=await post(unsafe,validBody);const content=await response.text();expect(content).toContain('MODEL_EXECUTION_FAILED');expect(content).not.toContain('private-key-and-upstream-body');
  });

  it('preserves safe TOM balance and estimated price in buffered and streaming chat errors', async () => {
    const insufficient = () => Object.assign(new Error('TOM_INSUFFICIENT_BALANCE'), {
      code: 'TOM_INSUFFICIENT_BALANCE',
      details: { balanceTOM: 0.001, estimatedPriceTOM: 0.002, privateDiagnostic: 'must-not-leak' },
    });
    const server = await harness({
      authorize: async () => ({ consumerId: 'consumer-1' }),
      supportsTextStreaming: true,
      chatCompletions: async ({ onTextDelta }) => {
        await onTextDelta?.('partial');
        throw insufficient();
      },
    });

    const buffered = await post(server, validBody);
    expect(buffered.status).toBe(502);
    const bufferedError = (await buffered.json()).error;
    expect(bufferedError).toMatchObject({
      code: 'TOM_INSUFFICIENT_BALANCE',
      type: 'tomni_gateway_error',
      details: { balanceTOM: 0.001, estimatedPriceTOM: 0.002 },
    });
    expect(bufferedError.message).toContain('Current balance: 0.001000 TOM');
    expect(bufferedError.message).toContain('Estimated price: 0.002000 TOM');
    expect(JSON.stringify(bufferedError)).not.toContain('must-not-leak');

    const streamed = await post(server, { ...validBody, stream: true });
    const streamBody = await streamed.text();
    expect(streamBody).toContain('Current balance: 0.001000 TOM');
    expect(streamBody).toContain('Estimated price: 0.002000 TOM');
    expect(streamBody).toContain('"balanceTOM":0.001');
    expect(streamBody).not.toContain('must-not-leak');
  });

  it('drops malformed TOM balance details instead of reflecting them to chat clients', async () => {
    const server = await harness({
      authorize: async () => ({ consumerId: 'consumer-1' }),
      chatCompletions: async () => {
        throw Object.assign(new Error('TOM_INSUFFICIENT_BALANCE'), {
          details: { balanceTOM: -1, estimatedPriceTOM: '0.002', privateDiagnostic: 'must-not-leak' },
        });
      },
    });
    const response = await post(server, validBody);
    const error = (await response.json()).error;
    expect(error).toMatchObject({ code: 'TOM_INSUFFICIENT_BALANCE', message: 'Insufficient TOM balance. Add TOM and retry.' });
    expect(error.details).toBeUndefined();
    expect(JSON.stringify(error)).not.toContain('must-not-leak');
  });

  it('streams provider-visible reasoning separately, without inventing reasoning for other models', async () => {
    const server = await harness({
      authorize: async () => ({ consumerId: 'consumer-1' }),
      supportsTextStreaming: true,
      chatCompletions: async ({ model, onTextDelta, onThinkingDelta }) => {
        if (model === 'with-thinking') await onThinkingDelta?.('visible reasoning');
        await onTextDelta?.('answer');
        return { model, content: 'answer' };
      },
    });
    const withThinking = await post(server, { ...validBody, model: 'with-thinking', stream: true });
    const withText = await withThinking.text();
    expect(withText).toContain('"reasoning_content":"visible reasoning"');
    expect(withText).toContain('"content":"answer"');
    expect(withText).toContain('[DONE]');
    const withoutThinking = await post(server, { ...validBody, stream: true });
    expect(await withoutThinking.text()).not.toContain('reasoning_content');
  });
  it('streams provider reasoning summaries as Responses API reasoning items without inventing summaries', async () => {
    const server = await harness({
      authorize: async () => ({ consumerId: 'consumer-1' }),
      supportsTextStreaming: true,
      chatCompletions: async ({ model, onTextDelta, onThinkingDelta }) => {
        if (model === 'thinking-after-text' || model === 'text-first') {
          await onTextDelta?.('answer');
          await onThinkingDelta?.('late summary');
        } else {
          if (model === 'with-thinking') await onThinkingDelta?.('provider summary');
          await onTextDelta?.('answer');
        }
        return { model, content: 'answer' };
      },
    });
    const request = (model: string) => fetch(server.url + '/v1/responses', {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'application/json', authorization: 'Bearer ' + CONSUMER_CREDENTIAL },
      body: JSON.stringify({ model, input: 'hello', stream: true }),
    });
    const withThinking = await (await request('with-thinking')).text();
    expect(withThinking).toContain('response.reasoning_summary_text.delta');
    expect(withThinking).toContain('provider summary');
    expect(withThinking).toContain('"type":"reasoning"');
    expect(withThinking).toContain('"output_index":1');
    expect(withThinking).toContain('"type":"response.completed"');

    const thinkingAfterText = await (await request('thinking-after-text')).text();
    expect(thinkingAfterText).toContain('"output_index":1');
    const completedLine = thinkingAfterText.split(/\r?\n/u).find((line) => line.startsWith('data: {"type":"response.completed"'));
    const completedEvent = completedLine
      ? JSON.parse(completedLine.slice(6)) as { type?: string; response?: { output?: Array<{ type: string }> } }
      : undefined;
    expect(completedEvent?.response?.output?.map((item) => item.type)).toEqual(['message', 'reasoning']);

    const textFirst = await (await request('text-first')).text();
    expect(textFirst).toContain('"type":"response.output_text.delta","sequence_number":3');
    expect(textFirst).toContain('"type":"response.reasoning_summary_text.delta","sequence_number":6');
    expect(textFirst).toContain('"output_index":1');
    expect(textFirst).toContain('"output":[{"id":"msg-');

    const withoutThinking = await (await request('plain-model')).text();
    expect(withoutThinking).not.toContain('reasoning_summary_text');
    expect(withoutThinking).toContain('"type":"response.output_text.delta"');
  });

  it('lists only the authenticated consumer model IDs', async () => {
    const listModels = vi.fn(async () => ['allowed-model']);
    const server = await harness({
      authorize: async ({ credential }) => credential === CONSUMER_CREDENTIAL ? { consumerId: 'consumer-1' } : undefined,
      listModels,
      chatCompletions: vi.fn(),
    });
    const url = server.url + '/v1/models';
    expect((await fetch(url, { headers: { origin: ORIGIN } })).status).toBe(401);
    expect((await fetch(url, { headers: { origin: ORIGIN, authorization: 'Bearer invalid' } })).status).toBe(401);
    expect(listModels).not.toHaveBeenCalled();
    const response = await fetch(url, { headers: { origin: ORIGIN, authorization: 'Bearer ' + CONSUMER_CREDENTIAL } });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ object: 'list', data: [{ id: 'allowed-model', object: 'model', owned_by: 'tomny' }] });
    expect(listModels).toHaveBeenCalledWith({ consumerId: 'consumer-1' });
  });
  it('requires a separate consumer credential before reading model input', async () => {
    const authorize = vi.fn(async () => ({ consumerId: 'consumer-1' }));
    const server = await harness({
      authorize,
      chatCompletions: vi.fn(),
    });

    const response = await post(server, validBody, '');

    expect(response.status).toBe(401);
    expect((await response.json()).error.code).toBe('MODEL_CREDENTIAL_REQUIRED');
    expect(authorize).not.toHaveBeenCalled();
  });

  it('denies invalid credentials and malformed or oversized requests', async () => {
    const authorize = vi.fn(async ({ credential }: { credential: string }) =>
      credential === CONSUMER_CREDENTIAL ? { consumerId: 'consumer-1' } : undefined
    );
    const server = await harness({ authorize, chatCompletions: vi.fn() });

    const denied = await post(server, validBody, 'wrong');
    const malformed = await post(server, { model: 'gpt-test', messages: [] });
    const oversized = await post(server, {
      model: 'gpt-test',
      messages: [{ role: 'user', content: 'x'.repeat(70_000) }],
    });

    expect(denied.status).toBe(401);
    expect((await denied.json()).error.code).toBe('MODEL_CREDENTIAL_DENIED');
    expect(malformed.status).toBe(400);
    expect((await malformed.json()).error.code).toBe('INVALID_MODEL_REQUEST');
    expect(oversized.status).toBe(400);
  });

    it('relays upstream text deltas for Chat Completions and Responses', async () => {
    const server = await harness({
      authorize: async () => ({ consumerId: 'consumer-1' }),
      supportsTextStreaming: true,
      chatCompletions: async ({ model, onTextDelta }) => {
        await onTextDelta?.('hello');
        await onTextDelta?.(' world');
        return { model, content: 'hello world', usage: { prompt_tokens: 2, completion_tokens: 2 } };
      },
    });
    const chat = await post(server, { ...validBody, stream: true });
    expect(chat.headers.get('content-type')).toContain('text/event-stream');
    const chatBody = await chat.text();
    expect(chatBody).toContain('"content":"hello"');
    expect(chatBody).toContain('"content":" world"');
    expect(chatBody).toContain('data: [DONE]');
    const response = await fetch(server.url + '/v1/responses', { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json', authorization: 'Bearer ' + CONSUMER_CREDENTIAL }, body: JSON.stringify({ model: 'gpt-test', input: 'hello', stream: true }) });
    const body = await response.text();
    expect(body).toContain('"type":"response.output_text.delta"');
    expect(body).toContain('"type":"response.completed"');
    expect(body).toContain('"text":"hello world"');
  });
  it('rejects streaming until the broker has a streaming contract', async () => {
    const server = await harness({
      authorize: async () => ({ consumerId: 'consumer-1' }),
      chatCompletions: vi.fn(),
    });

    const response = await post(server, { ...validBody, stream: true });

    expect(response.status).toBe(400);
    expect((await response.json()).error.code).toBe('MODEL_STREAMING_UNSUPPORTED');
  });

  it('returns a normalized completion without exposing an upstream secret', async () => {
    const chatCompletions = vi.fn(
      async (input: { consumerId: string; model: string; messages: readonly unknown[]; signal: AbortSignal }) => {
        expect(input.consumerId).toBe('consumer-1');
        expect(input.model).toBe('gpt-test');
        expect(input.messages).toEqual(validBody.messages);
        expect(input.signal).toBeInstanceOf(AbortSignal);
        return { model: input.model, content: 'done', usage: { prompt_tokens: 1, completion_tokens: 1 } };
      }
    );
    const server = await harness({
      authorize: async ({ credential }) =>
        credential === CONSUMER_CREDENTIAL ? { consumerId: 'consumer-1' } : undefined,
      chatCompletions,
    });

    const response = await post(server, validBody);
    const result = await response.json();

    expect(response.status).toBe(200);
    expect(result.object).toBe('chat.completion');
    expect(result.choices[0].message.content).toBe('done');
    expect(JSON.stringify(result)).not.toContain(CONSUMER_CREDENTIAL);
    expect(chatCompletions).toHaveBeenCalledOnce();
  });

  it('propagates client cancellation to the Main-owned model service', async () => {
    let aborted: Promise<void> | undefined;
    const server = await harness({
      authorize: async () => ({ consumerId: 'consumer-1' }),
      chatCompletions: vi.fn(async ({ signal }: { signal: AbortSignal }) => {
        aborted = new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
        await aborted;
        throw new Error('cancelled');
      }),
    });
    const controller = new AbortController();
    const request = fetch(`${server.url}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        origin: ORIGIN,
        authorization: `Bearer ${CONSUMER_CREDENTIAL}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(validBody),
      signal: controller.signal,
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    controller.abort();
    await expect(request).rejects.toThrow();
    await expect(
      Promise.race([
        aborted,
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('abort not propagated')), 1_000)),
      ])
    ).resolves.toBeUndefined();
  });
  it('returns an explicit unknown quota without inferring a balance', async () => {
    const server = await harness({
      authorize: async ({ credential }) =>
        credential === CONSUMER_CREDENTIAL ? { consumerId: 'consumer-1' } : undefined,
      chatCompletions: vi.fn(),
      getQuota: async ({ consumerId, model }) => ({
        status: 'unknown',
        source: 'unsupported',
        unit: 'tokens',
        consumerId,
        ...(model === undefined ? {} : { model }),
      }),
    });
    const response = await fetch(`${server.url}/v1/model-quota?model=gpt-test`, {
      headers: { origin: ORIGIN, authorization: `Bearer ${CONSUMER_CREDENTIAL}` },
    });
    const result = await response.json();

    expect(response.status).toBe(200);
    expect(result.object).toBe('quota');
    expect(result.data).toEqual({
      status: 'unknown',
      source: 'unsupported',
      unit: 'tokens',
      consumerId: 'consumer-1',
      model: 'gpt-test',
    });
    expect(result.data.remaining).toBeUndefined();
    expect(result.data.limit).toBeUndefined();
  });

  it('exposes actor-scoped replay preview, export, and deletion controls', async () => {
    const replayPreview = vi.fn(async () => ({ enabled: true, count: 1, bytes: 42 }));
    const replayExport = vi.fn(async () => [{ sampleId: 'sample-1', input: { text: 'redacted' } }]);
    const deleteReplay = vi.fn(async (sampleId?: string) => (sampleId === 'sample-1' ? 1 : 0));
    const server = await harness({
      authorize: async () => ({ consumerId: 'consumer-1' }),
      chatCompletions: vi.fn(),
      replayPreview,
      replayExport,
      deleteReplay,
    });

    const preview = await fetch(`${server.url}/v1/model-replay`, {
      headers: { origin: ORIGIN, authorization: `Bearer ${CONSUMER_CREDENTIAL}` },
    });
    const exported = await fetch(`${server.url}/v1/model-replay/export`, {
      headers: { origin: ORIGIN, authorization: `Bearer ${CONSUMER_CREDENTIAL}` },
    });
    const deleted = await fetch(`${server.url}/v1/model-replay?sample_id=sample-1`, {
      method: 'DELETE',
      headers: { origin: ORIGIN, authorization: `Bearer ${CONSUMER_CREDENTIAL}` },
    });

    expect(preview.status).toBe(200);
    expect((await preview.json()).data).toEqual({ enabled: true, count: 1, bytes: 42 });
    expect(exported.status).toBe(200);
    expect((await exported.json()).data).toEqual([{ sampleId: 'sample-1', input: { text: 'redacted' } }]);
    expect(deleted.status).toBe(200);
    expect((await deleted.json()).deleted).toBe(1);
    expect(replayPreview).toHaveBeenCalledOnce();
    expect(replayExport).toHaveBeenCalledOnce();
    expect(deleteReplay).toHaveBeenCalledWith('sample-1');
  });

  it('exposes only the admitted consumer request history', async () => {
    const listRequestHistory = vi.fn(async ({ consumerId, model }: { consumerId?: string; model?: string }) => [
      { requestId: 'request-1', consumerId, model, actorDigest: 'private', status: 'completed' },
    ]);
    const server = await harness({
      authorize: async ({ credential }) =>
        credential === CONSUMER_CREDENTIAL ? { consumerId: 'consumer-1' } : undefined,
      chatCompletions: vi.fn(),
      listRequestHistory,
    });
    const response = await fetch(`${server.url}/v1/model-requests?status=completed&model=gpt-test`, {
      headers: { origin: ORIGIN, authorization: `Bearer ${CONSUMER_CREDENTIAL}` },
    });
    const result = await response.json();
    expect(response.status).toBe(200);
    expect(result.object).toBe('list');
    expect(result.data).toEqual([
      { requestId: 'request-1', consumerId: 'consumer-1', model: 'gpt-test', status: 'completed' },
    ]);
    expect(JSON.stringify(result)).not.toContain('private');
    expect(listRequestHistory).toHaveBeenCalledWith(
      expect.objectContaining({ consumerId: 'consumer-1', model: 'gpt-test', status: 'completed' })
    );
  });
  it('accepts bounded non-stream Responses requests and normalizes output', async () => {
    const chatCompletions = vi.fn(async (input: { messages: readonly unknown[]; model: string }) => {
      expect(input.model).toBe('gpt-test');
      expect(input.messages).toEqual([{ role: 'user', content: 'hello from responses' }]);
      return {
        model: input.model,
        content: 'response done',
        usage: {
          prompt_tokens: 2,
          completion_tokens: 3,
          total_tokens: 5,
          cached_tokens: 1,
          reasoning_tokens: 2,
        },
        receiptId: 'receipt-1',
      };
    });
    const server = await harness({
      authorize: async () => ({ consumerId: 'consumer-1' }),
      chatCompletions,
    });
    const response = await fetch(`${server.url}/v1/responses`, {
      method: 'POST',
      headers: {
        origin: ORIGIN,
        authorization: `Bearer ${CONSUMER_CREDENTIAL}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ model: 'gpt-test', input: 'hello from responses' }),
    });
    const result = await response.json();

    expect(response.status).toBe(200);
    expect(result.object).toBe('response');
    expect(result.status).toBe('completed');
    expect(result.output_text).toBe('response done');
    expect(result.output[0].content[0].type).toBe('output_text');
    expect(result.usage).toEqual({
      input_tokens: 2,
      output_tokens: 3,
      total_tokens: 5,
      input_tokens_details: { cached_tokens: 1 },
      output_tokens_details: { reasoning_tokens: 2 },
    });
    expect(result.tomni_receipt_id).toBe('receipt-1');
    expect(chatCompletions).toHaveBeenCalledOnce();
  });

  it('rejects non-loopback model ingress hosts', async () => {
    await expect(
      startTomniGateway({
        host: '0.0.0.0',
        auth: { sessionTokens: [SESSION], allowedOrigins: [ORIGIN] },
        services: {
          collections: {
            conversations: collection(),
            teams: collection(),
            companies: collection(),
            cron: collection(),
            mcp: collection(),
          },
          conversationMessages: async () => [],
          model: { authorize: async () => ({ consumerId: 'consumer-1' }), chatCompletions: vi.fn() },
        },
      })
    ).rejects.toThrow('Model ingress requires a loopback host');
  });

  it('rejects streaming Responses requests without faking SSE', async () => {
    const chatCompletions = vi.fn();
    const server = await harness({
      authorize: async () => ({ consumerId: 'consumer-1' }),
      chatCompletions,
    });
    const response = await fetch(`${server.url}/v1/responses`, {
      method: 'POST',
      headers: {
        origin: ORIGIN,
        authorization: `Bearer ${CONSUMER_CREDENTIAL}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ model: 'gpt-test', input: 'hello', stream: true }),
    });

    expect(response.status).toBe(400);
    expect((await response.json()).error.code).toBe('MODEL_STREAMING_UNSUPPORTED');
    expect(chatCompletions).not.toHaveBeenCalled();
  });
});
