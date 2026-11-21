import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPublicSearchMcpServer, commonsSearchQuery } from
  '@process/resources/builtinMcp/publicSearchServer';
import {
  createBuiltinSurfaceManifests,
  createSurfaceRegistry,
} from '@process/agentRuntime/surfaceRegistry';
import {
  BUILTIN_AVAILABLE_CAPABILITIES,
  resolveCoreToolCatalogPolicy,
} from '@process/experimentalCore/experimentalCoreRuntime';
import { createElectronSurfaceCapabilityHosts } from '@process/experimentalCore/electronSurfaceCapabilityHosts';
import { renderToolNameGuide } from '@process/toolselect/builtinToolCatalog';
import { startPublicSearchMcpHost, stopPublicSearchMcpHost } from
  '@process/resources/builtinMcp/publicSearchMcpHost';

const connections: Client[] = [];
afterEach(async () => {
    await Promise.all(connections.splice(0).map((client) => client.close()));
  await stopPublicSearchMcpHost();
});

const connect = async (deps: Parameters<typeof createPublicSearchMcpServer>[0] = {}) => {
  const server = createPublicSearchMcpServer(deps);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: 'public-search-test', version: '1.0.0' });
  await client.connect(clientTransport);
  connections.push(client);
  return client;
};

const resultText = (output: Awaited<ReturnType<Client['callTool']>>): Record<string, unknown> =>
  JSON.parse((output.content[0] as { text: string }).text) as Record<string, unknown>;

describe('public web/image MCP tools', () => {
  it('exposes four bounded read-only research tools', async () => {
    const client = await connect();
    const tools = (await client.listTools()).tools;
    expect(tools.map((tool) => tool.name)).toEqual(['web_search', 'image_search', 'video_search', 'article_read']);
    for (const tool of tools) {
      expect(JSON.stringify(tool.inputSchema)).not.toContain('url');
      expect(JSON.stringify(tool.inputSchema)).toContain(tool.name === 'article_read' ? 'title' : 'query');
    }
  });

  it('returns source-attributed public web results and removes invalid link schemes', async () => {
    const search = vi.fn(async () => [
      { title: 'Satellite launch', snippet: 'Rocket launches a satellite.', url: 'https://www.wikipedia.org/wiki/Rocket' },
            { title: 'Bad source', snippet: 'untrusted text', url: 'javascript:alert(1)' },
      { title: 'Local source', snippet: 'never include', url: 'http://127.0.0.1:3000/private' },
      { title: 'Internal source', snippet: 'never include', url: 'http://internal.local/search' },
    ]);
    const client = await connect({ search });
    const response = await client.callTool({ name: 'web_search', arguments: { query: 'rocket', limit: 3 } });
    expect(response.isError).not.toBe(true);
    const body = resultText(response);
    expect(body.results).toEqual([
      { title: 'Satellite launch', snippet: 'Rocket launches a satellite.', url: 'https://www.wikipedia.org/wiki/Rocket' },
    ]);
    expect(body.count).toBe(1);
    expect(search).toHaveBeenCalledWith('rocket', expect.objectContaining({ limit: 3 }));
  });

  it('returns Commons image URLs and source for rendering a real Gallery', async () => {
    const images = vi.fn(async () => [
      {
        src: 'https://upload.wikimedia.org/wikipedia/commons/a/a1/Rocket.jpg',
        alt: 'Rocket launch',
        caption: 'Rocket launch',
        source: 'https://commons.wikimedia.org/wiki/File:Rocket.jpg',
        sourceLabel: 'Wikimedia Commons',
      },
    ]);
    const client = await connect({ images });
    const response = await client.callTool({
      name: 'image_search', arguments: { query: 'tên lửa', limit: 5 },
    });
    expect(resultText(response).images).toEqual(expect.arrayContaining([
      expect.objectContaining({ sourceLabel: 'Wikimedia Commons', alt: 'Rocket launch' }),
    ]));
    expect(images).toHaveBeenCalledWith('rocket', { maxImages: 5 });
    expect(commonsSearchQuery('máy bay và tàu vũ trụ')).toBe('aircraft spacecraft');
    expect(commonsSearchQuery('mèo')).toBe('cat');
  });

    it('discovers real video URLs without treating metadata as watched content', async () => {
    const search = vi.fn(async () => [
      { url: 'https://www.youtube.com/watch?v=M7lc1UVf-VE', title: 'YouTube demo', snippet: 'Indexed snippet' },
      { url: 'https://youtube.com.evil.invalid/watch?v=M7lc1UVf-VE', title: 'Fake', snippet: 'Untrusted' },
      { url: 'https://vimeo.com/123456789', title: 'Vimeo demo', snippet: 'Metadata only' },
    ]);
    const client = await connect({ search });
    const response = await client.callTool({ name: 'video_search', arguments: { query: 'How tokenization works', limit: 2 } });
    expect(response.isError).not.toBe(true);
    expect(resultText(response).videos).toEqual([
      expect.objectContaining({ provider: 'youtube', id: 'M7lc1UVf-VE', title: 'YouTube demo' }),
      expect.objectContaining({ provider: 'vimeo', id: '123456789', title: 'Vimeo demo' }),
    ]);
    expect(search).toHaveBeenCalledWith(expect.stringContaining('tokenization'), expect.anything());
  });

  it('reads bounded Wikipedia text using fixed origins, never a user-supplied URL', async () => {
    const fetching = vi.fn(async (url: string) => {
      expect(url).toMatch(/^https:\/\/vi\.wikipedia\.org\/w\/api\.php\?/u);
      return new Response(JSON.stringify({
        query: { pages: [{ title: 'Token', extract: 'Định nghĩa token '.repeat(900) }] },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    vi.stubGlobal('fetch', fetching);
    try {
      const client = await connect();
      const response = await client.callTool({ name: 'article_read', arguments: {
        title: 'Token', language: 'vi',
      } });
      const body = resultText(response);
      expect(body.found).toBe(true);
      expect((body.text as string).length).toBeLessThanOrEqual(8500);
      expect(body.truncated).toBe(true);
      expect(body.url).toBe('https://vi.wikipedia.org/wiki/Token');
      expect(fetching).toHaveBeenCalledTimes(1);
    } finally { vi.unstubAllGlobals(); }
  });

  it('keeps search unavailable results explicit and never invents Gallery links', async () => {
    const client = await connect({
      search: vi.fn(async () => []),
      images: vi.fn(async () => []),
    });
    expect(resultText(await client.callTool({ name: 'web_search', arguments: { query: 'no results' } })))
      .toMatchObject({ count: 0, results: [] });
    expect(resultText(await client.callTool({ name: 'image_search', arguments: { query: 'no images' } })))
      .toMatchObject({ count: 0, images: [] });
    const rejected = await client.callTool({ name: 'image_search', arguments: { query: 'x' } });
    expect(rejected.isError).toBe(true);
  });

    it('serves authenticated MCP tools via Main loopback without exposing them to unauthenticated callers', async () => {
    const host = await startPublicSearchMcpHost();
    expect((await fetch(host.url)).status).toBe(401);
    const authorization = host.headers[0].value;
    const transport = new SSEClientTransport(new URL(host.url), {
      requestInit: { headers: { Authorization: authorization } },
      eventSourceInit: {
        fetch: (input, init) => fetch(input, {
          ...init,
          headers: { ...(init?.headers as Record<string, string>), Authorization: authorization },
        }),
      },
    });
    const client = new Client({ name: 'main-public-search-test', version: '1.0.0' });
    await client.connect(transport);
    connections.push(client);
    expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual(['web_search', 'image_search', 'video_search', 'article_read']);
  });

  it('advertises both tools to Chat with read-only permission and without Browser Control', () => {
    const registry = createSurfaceRegistry({
      manifests: createBuiltinSurfaceManifests(), defaultSurfaceId: 'chat',
    });
    const result = registry.resolve({
      surfaceId: 'chat',
      model: { targetKind: 'cli', protocol: 'acp' },
      permissionMode: 'read-only',
      grantedPermissionScopes: [],
      availableCapabilityIds: ['core.public-search'],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const toolPolicy = resolveCoreToolCatalogPolicy(result.value);
    expect(toolPolicy.patterns).toEqual(expect.arrayContaining(['web_search', 'image_search', 'video_search', 'article_read']));
    expect(toolPolicy.patterns).not.toContain('browser_*');
    expect(renderToolNameGuide(['search'], toolPolicy.patterns)).toContain('web_search, image_search');
    expect(createElectronSurfaceCapabilityHosts().names()).toContain('tomny-public-search');

  });

  it('includes public search in the Core capability baseline', () => {
    expect(BUILTIN_AVAILABLE_CAPABILITIES).toContain('core.public-search');
    const registry = createSurfaceRegistry({ manifests: createBuiltinSurfaceManifests(), defaultSurfaceId: 'chat' });
    const result = registry.resolve({
      surfaceId: 'chat',
      model: { targetKind: 'cli', protocol: 'acp' },
      permissionMode: 'read-only',
      grantedPermissionScopes: [],
      availableCapabilityIds: [...BUILTIN_AVAILABLE_CAPABILITIES],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(resolveCoreToolCatalogPolicy(result.value).patterns).toContain('web_search');
  });
});
