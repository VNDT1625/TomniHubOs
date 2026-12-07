import { describe, expect, it } from 'vitest';
import { listBuiltinMcpToolCatalog, renderComposedToolGuide } from '@/process/toolselect/builtinToolCatalog';
import { keywordFilter } from '@/process/toolselect/keywordFilter';

describe('composed per-toolset guide map', () => {
  const servers = [
    { name: 'Docs', url: 'https://docs.example.test/mcp', toolGuide: [
      ...Array.from({ length: 12 }, (_, index) => ({ name: `fetch_${index}`, description: `Fetch document ${index}` })),
      { name: 'private', description: 'Must stay hidden' },
    ] },
    { name: 'Another Source', url: 'https://other.example.test/mcp', toolGuide: [
      { name: 'lookup', description: 'Look up articles' },
    ] },
  ];

  it('combines all authorized MCP toolsets without a top-5 or top-8 truncation', () => {
    const guide = renderComposedToolGuide(
      { mode: 'surface', patterns: ['tomny_read', 'mcp__Docs__fetch_*', 'mcp__Another_Source__*'] },
      servers
    );
    expect(guide).toContain('tomny_read');
    expect(guide).toContain('- MCP Docs:');
    for (let index = 0; index < 12; index++) expect(guide).toContain(`mcp__Docs__fetch_${index}`);
    expect(guide).toContain('mcp__Another_Source__lookup');
    expect(guide).not.toContain('mcp__Docs__private');
  });

  it('respects the active surface, deduplicates and uses the Super alias namespace', () => {
    const guide = renderComposedToolGuide(
      { mode: 'super', patterns: ['mcp__Docs__fetch_1'] },
      [servers[0]!, { ...servers[0]!, toolGuide: [{ name: 'fetch_1' }] }]
    );
    expect(guide).toContain('tomny_mcp__Docs__fetch_1');
    expect(guide.match(/tomny_mcp__Docs__fetch_1/g)).toHaveLength(1);
    expect(guide).not.toContain('fetch_2');
  });

    it('includes all authorized connector tools in the same Guide Map without full schemas or long descriptions',()=>{
    const guide=renderComposedToolGuide({mode:'surface',patterns:['mcp__connector-gmail__*']},[{name:'connector-gmail',registryId:'gmail',url:'https://gmailmcp.googleapis.com/mcp/v1',toolGuide:Array.from({length:20},(_,i)=>({name:'get_'+i,description:'very long description '.repeat(50)}))}]);
        for(let i=0;i<20;i++)expect(guide).toMatch(new RegExp('mcp__connector-gmail__get_'+i+'\\b'));
    expect(guide).not.toContain('+16 more');
    expect(guide).not.toContain('very long description '.repeat(3));
    expect(guide).not.toContain('inputSchema');
    expect(guide.length).toBeLessThan(1800);
  });
    it('filters Connector tools with the same Guide Map authority as built-in tools',()=>{
    const guide=renderComposedToolGuide({mode:'surface',patterns:['mcp__connector-gmail__get_message']},[{name:'connector-gmail',registryId:'gmail',url:'https://gmailmcp.googleapis.com/mcp/v1',toolGuide:[{name:'get_message',description:'Read a message'},{name:'send_message',description:'Send a message'}]}]);
    expect(guide).toContain('mcp__connector-gmail__get_message');
    expect(guide).not.toContain('send_message');
  });
    it('advertises Browser and Office only when their hosts are attached to the turn', () => {
    const policy = { mode: 'surface' as const, patterns: ['browser_*', 'office_*'] };
    expect(renderComposedToolGuide(policy, [])).toBe('');
    expect(renderComposedToolGuide(policy, [{ name: 'tomny-browser-control', url:'http://127.0.0.1:1234/sse' }])).toContain('browser_open');
    expect(renderComposedToolGuide(policy, [{ name: 'tomny-browser-control', url:'http://127.0.0.1:1234/sse' }])).not.toContain('office_read_document');
    expect(renderComposedToolGuide(policy, [])).not.toContain('browser_open');
  });
  it('does not advertise unregistered or out-of-scope toolsets', () => {
    expect(renderComposedToolGuide({ mode: 'surface', patterns: [] }, servers)).toBe('');
  });
});

describe('built-in MCP tool catalog', () => {
  it('makes child-agent orchestration discoverable through tools_search metadata', () => {
    const matches = keywordFilter(
      'Spawn a Team of agents in parallel, delegate work and collect their reports',
      listBuiltinMcpToolCatalog(),
      { limit: 5 }
    );

    expect(matches.map((match) => match.entry.name)).toContain('agent_spawn');

    const resultMatches = keywordFilter(
      'Collect the result report and output from a child agent',
      listBuiltinMcpToolCatalog(),
      {
        limit: 5,
      }
    );
    expect(resultMatches.map((match) => match.entry.name)).toContain('agent_result');
  });

  it('makes required repository inspection and command tools discoverable', () => {
    const matches = keywordFilter(
      'Read and search source code in the repository then run tests in the terminal',
      listBuiltinMcpToolCatalog(),
      { limit: 10 }
    );
    const names = matches.map((match) => match.entry.name);

    expect(names).toContain('tomny_read');
    expect(names).toContain('tomny_search');
    expect(names).toContain('tomny_command');
  });

  it('makes the bounded repository research tool discoverable for supported question types', () => {
    for (const query of [
      'Diagnose this bug and find the root cause',
      'Trace the message flow through the repository',
      'Explain the logic in this subsystem',
      'What is this file used for?',
    ]) {
      const names = keywordFilter(query, listBuiltinMcpToolCatalog(), { limit: 5 }).map((match) => match.entry.name);
      expect(names, query).toContain('ide_research');
    }
  });

    it('uses the shared canonical cleanup definition in discovery, not its transport alias', () => {
    const entries = listBuiltinMcpToolCatalog();
    expect(entries.filter(entry => entry.name === 'storage_cleanup')).toHaveLength(1);
    expect(entries.some(entry => entry.name === 'omni_storage_cleanup')).toBe(false);
    expect(renderComposedToolGuide({ mode: 'surface', patterns: ['storage_cleanup'] }, [])).toContain('storage_cleanup');
    expect(renderComposedToolGuide({ mode: 'surface', patterns: ['tomny_read'] }, [])).not.toContain('storage_cleanup');
  });

  it('keeps compatibility aliases out of public tool discovery', () => {
    const names = listBuiltinMcpToolCatalog().map((entry) => entry.name);
    for (const alias of [
      'ide_read_file',
      'ide_glob',
      'ide_search',
      'ide_grep',
      'ide_map',
      'ide_analyze',
      'ide_command',
      'terminal_run',
    ]) {
      expect(names).not.toContain(alias);
    }
    for (const canonical of [
      'tomny_read',
      'tomny_glob',
      'tomny_search',
      'tomny_map',
      'tomny_analyze',
      'tomny_command',
    ]) {
      expect(names).toContain(canonical);
    }
  });
});
