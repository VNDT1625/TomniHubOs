import { describe, expect, it } from 'vitest';
import { parseRichUiSpec, richUiNarrationText } from '@/renderer/components/Markdown/richUi/richUiSpec';

const valid = {
  version: 1,
  title: 'MCP pipeline',
  fallbackText: 'ChatGPT > gateway > tools',
  blocks: [
    { type: 'metrics', items: [{ label: 'Latency', value: '2.5s' }] },
    {
      type: 'flow',
      steps: [{ title: 'ChatGPT' }, { title: 'Gateway', parallel: ['Read', 'Search'] }, { title: 'Results' }],
    },
    { type: 'cards', items: [{ title: 'Read', description: 'File operations' }] },
    { type: 'table', columns: ['Tool', 'Time'], rows: [['Read', '1.6s']] },
  ],
};

describe('schema-validated rich message blocks', () => {
  it('accepts all supported display-only blocks and preserves fallback text', () => {
    const parsed = parseRichUiSpec(JSON.stringify(valid));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.spec.blocks).toHaveLength(4);
      expect(parsed.spec.fallbackText).toBe('ChatGPT > gateway > tools');
    }
  });

  it('validates editorial feature lists and projects away arbitrary icon/style/HTML actions', () => {
    const parsed = parseRichUiSpec(
      JSON.stringify({
        ...valid,
        blocks: [
          {
            type: 'feature-list',
            items: [
              {
                title: 'Sơ đồ Mermaid',
                description: 'Render a `sequenceDiagram`',
                icon: 'workflow',
                badge: 'Ưu tiên 1',
                tone: 'success',
                onClick: 'alert(1)',
                html: '<script>',
              },
              { title: 'Mục lục', description: 'Căn lề rõ ràng', icon: 'book', background: 'red' },
              {
                title: 'Giữ an toàn',
                description: 'Không chạy lệnh',
                icon: '<svg onload=alert(1)>',
                tone: 'rgb(255,0,0)',
              },
            ],
          },
        ],
      })
    );
    expect(parsed.ok).toBe(true);
    if (parsed.ok && parsed.spec.blocks[0].type === 'feature-list') {
      const features = parsed.spec.blocks[0].items;
      expect(features).toHaveLength(3);
      expect(features[0]).toEqual({
        title: 'Sơ đồ Mermaid',
        description: 'Render a `sequenceDiagram`',
        icon: 'workflow',
        badge: 'Ưu tiên 1',
        tone: 'success',
      });
      expect(features[1]).toEqual({ title: 'Mục lục', description: 'Căn lề rõ ràng', icon: 'book' });
      expect(features[2]).toEqual({ title: 'Giữ an toàn', description: 'Không chạy lệnh' });
    }
    for (const items of [
      [{ title: 'one', description: 'only one' }],
      [
        { title: 'one', description: 'yes' },
        { title: 'two', description: '' },
      ],
      Array.from({ length: 9 }, (_, i) => ({ title: `Item ${i}`, description: 'Valid' })),
    ]) {
      expect(parseRichUiSpec(JSON.stringify({ ...valid, blocks: [{ type: 'feature-list', items }] })).ok).toBe(false);
    }
  });

  it('parses bounded callout, timeline, accordion and tabs without executable properties', () => {
    const blocks = [
      { type: 'callouts', items: [{ title: 'Cảnh báo', body: 'Không chạy code', tone: 'warning', onClick: 'evil()' }] },
      {
        type: 'timeline',
        items: [
          { title: 'Thiết kế', description: 'Schema', when: 'Q1' },
          { title: 'Kiểm thử', description: 'Vitest' },
        ],
      },
      { type: 'accordion', items: [{ title: 'Chi tiết', body: '**Nội dung**' }] },
      {
        type: 'tabs',
        tabs: [
          { label: 'Mô tả', body: 'Text' },
          { label: 'Thông số', body: 'Details' },
        ],
      },
    ];
    const result = parseRichUiSpec(JSON.stringify({ ...valid, blocks }));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.spec.blocks.map((block) => block.type)).toEqual(['callouts', 'timeline', 'accordion', 'tabs']);
      expect(result.spec.blocks[0]).not.toHaveProperty('onClick');
      expect(result.spec.blocks[0]).toEqual({
        type: 'callouts',
        items: [{ title: 'Cảnh báo', body: 'Không chạy code', tone: 'warning' }],
      });
    }
    for (const item of [
      { type: 'timeline', items: [{ title: 'Chỉ một', description: 'Sai' }] },
      { type: 'tabs', tabs: [{ label: 'Chỉ một', body: 'Sai' }] },
      { type: 'accordion', items: [{ title: '', body: 'Sai' }] },
    ])
      expect(parseRichUiSpec(JSON.stringify({ ...valid, blocks: [item] })).ok).toBe(false);
  });

  it('rejects unknown blocks but keeps an accessible text fallback', () => {
    const parsed = parseRichUiSpec(JSON.stringify({ ...valid, blocks: [{ type: 'execute', command: 'rm -rf' }] }));
    expect(parsed).toEqual({ ok: false, fallbackText: valid.fallbackText });
  });

  it('rejects malformed, oversized, unsupported and empty components', () => {
    expect(parseRichUiSpec('{broken').ok).toBe(false);
    expect(parseRichUiSpec('x'.repeat(24_001)).ok).toBe(false);
    expect(parseRichUiSpec(JSON.stringify({ ...valid, version: 2 })).ok).toBe(false);
    expect(parseRichUiSpec(JSON.stringify({ ...valid, blocks: [] })).ok).toBe(false);
    expect(
      parseRichUiSpec(JSON.stringify({ ...valid, blocks: [{ type: 'flow', steps: [{ title: 'Only one' }] }] })).ok
    ).toBe(false);
  });

  it('limits block data and projects away unknown markup and event properties', () => {
    const withExtras = {
      ...valid,
      onclick: 'alert(1)',
      blocks: [
        {
          type: 'cards',
          items: [{ title: '<script>alert(1)</script>', description: 'safe', html: '<img onerror=alert(1)>' }],
        },
      ],
    };
    const parsed = parseRichUiSpec(JSON.stringify(withExtras));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.spec).not.toHaveProperty('onclick');
      expect(parsed.spec.blocks[0]).not.toHaveProperty('html');
      expect(parsed.spec.blocks[0]).toEqual({
        type: 'cards',
        items: [{ title: '<script>alert(1)</script>', description: 'safe' }],
      });
    }
  });

  it('validates interactive lessons without accepting executable code', () => {
    const parsed = parseRichUiSpec(
      JSON.stringify({
        ...valid,
        blocks: [
          {
            type: 'lesson',
            slides: [
              { title: 'One', body: 'Question', reveal: 'Answer', onclick: 'run()' },
              { title: 'Two', body: 'Question' },
            ],
          },
        ],
      })
    );
    expect(parsed.ok).toBe(true);
    if (parsed.ok && parsed.spec.blocks[0].type === 'lesson') {
      expect(parsed.spec.blocks[0].slides[0]).toEqual({ title: 'One', body: 'Question', reveal: 'Answer' });
    }
    expect(
      parseRichUiSpec(
        JSON.stringify({ ...valid, blocks: [{ type: 'lesson', slides: [{ title: 'Too few', body: 'No' }] }] })
      ).ok
    ).toBe(false);
  });

  it('validates quiz data and never accepts JavaScript callbacks or invalid answer indices', () => {
    const validSlide = {
      title: 'Quiz',
      body: 'Question',
      question: 'Which is correct?',
      options: ['First', 'Second', 'Third', 'Fourth'],
      correctIndex: 2,
      onClick: 'alert(1)',
    };
    const slides = [validSlide, { title: 'Finish', body: 'Done' }];
    const parsed = parseRichUiSpec(JSON.stringify({ ...valid, blocks: [{ type: 'lesson', slides }] }));
    expect(parsed.ok).toBe(true);
    if (parsed.ok && parsed.spec.blocks[0].type === 'lesson') {
      expect(parsed.spec.blocks[0].slides[0]).not.toHaveProperty('onClick');
      expect(parsed.spec.blocks[0].slides[0].correctIndex).toBe(2);
    }
    const fails = [
      { ...validSlide, correctIndex: 4 },
      { ...validSlide, correctIndex: -1 },
      { ...validSlide, correctIndex: 1.5 },
      { ...validSlide, allowTextAnswer: true },
      { ...validSlide, options: ['Only one'] },
    ];
    for (const slide of fails) {
      expect(
        parseRichUiSpec(JSON.stringify({ ...valid, blocks: [{ type: 'lesson', slides: [slide, slides[1]] }] })).ok
      ).toBe(false);
    }
    expect(
      parseRichUiSpec(
        JSON.stringify({
          ...valid,
          blocks: [
            {
              type: 'lesson',
              slides: [
                { title: 'Free', body: 'x', question: 'Answer?', allowTextAnswer: true },
                { title: 'Done', body: 'y' },
              ],
            },
          ],
        })
      ).ok
    ).toBe(true);
  });

  it('accepts only semantic accent tones and drops arbitrary styling', () => {
    const parsed = parseRichUiSpec(
      JSON.stringify({
        ...valid,
        blocks: [
          {
            type: 'cards',
            items: [
              { title: 'Good', description: 'Safe', tone: 'success' },
              { title: 'Unsafe', description: 'Safe', tone: 'rgb(0,0,0)', style: 'position: fixed' },
            ],
          },
        ],
      })
    );
    expect(parsed.ok).toBe(true);
    if (parsed.ok && parsed.spec.blocks[0].type === 'cards') {
      expect(parsed.spec.blocks[0].items[0].tone).toBe('success');
      expect(parsed.spec.blocks[0].items[1].tone).toBeUndefined();
      expect(parsed.spec.blocks[0].items[1]).not.toHaveProperty('style');
    }
  });

  it('requires meaningful fallback text and rejects mismatched table widths', () => {
    expect(parseRichUiSpec(JSON.stringify({ ...valid, fallbackText: '' })).ok).toBe(false);
    expect(
      parseRichUiSpec(JSON.stringify({ ...valid, blocks: [{ type: 'table', columns: ['A', 'B'], rows: [['x']] }] })).ok
    ).toBe(false);
  });

  it('drops only invalid blocks so one bad block cannot hide a valid rich view', () => {
    const parsed = parseRichUiSpec(
      JSON.stringify({
        ...valid,
        blocks: [
          { type: 'metrics', items: [{ label: 'Latency', value: '2.5s' }] },
          { type: 'gallery', images: [{ src: 'not-a-public-url', alt: 'x' }] },
        ],
      })
    );
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.spec.blocks).toHaveLength(1);
      expect(parsed.spec.blocks[0]?.type).toBe('metrics');
    }
  });

  it('accepts bounded practice blocks and rejects answers or permutations outside the options', () => {
    const blocks = [
      {
        type: 'practice',
        mode: 'choice',
        prompt: 'Đâu là bước đầu tiên?',
        options: ['Nhận yêu cầu', 'Trả lời'],
        answer: 'Nhận yêu cầu',
        hint: 'Đọc câu hỏi',
        explanation: 'Đúng vậy.',
      },
      { type: 'practice', mode: 'type', prompt: 'Viết từ còn thiếu', target: 'token' },
      { type: 'practice', mode: 'speak', prompt: 'Đọc câu này', target: 'Xin chào' },
      { type: 'practice', mode: 'order', prompt: 'Sắp xếp', options: ['Một', 'Hai', 'Ba'], answerOrder: [2, 0, 1] },
    ];
    const parsed = parseRichUiSpec(JSON.stringify({ ...valid, blocks }));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.spec.blocks.map((block) => block.type)).toEqual(['practice', 'practice', 'practice', 'practice']);
      expect(parsed.spec.blocks[0]).not.toHaveProperty('onClick');
    }
    for (const block of [
      { type: 'practice', mode: 'choice', prompt: 'Sai đáp án', options: ['A', 'B'], answer: 'C' },
      { type: 'practice', mode: 'choice', prompt: 'Thiếu đáp án', options: ['A', 'B'] },
      { type: 'practice', mode: 'type', prompt: 'Thiếu đích' },
      { type: 'practice', mode: 'speak', prompt: 'Có tùy chọn', target: 'A', options: ['A', 'B'] },
      { type: 'practice', mode: 'order', prompt: 'Thiếu hoán vị', options: ['A', 'B', 'C'] },
      { type: 'practice', mode: 'order', prompt: 'Trùng chỉ số', options: ['A', 'B', 'C'], answerOrder: [0, 0, 2] },
      { type: 'practice', mode: 'order', prompt: 'Ngoài phạm vi', options: ['A', 'B', 'C'], answerOrder: [0, 1, 3] },
      { type: 'practice', mode: 'hack', prompt: 'Chế độ lạ', target: 'A' },
    ]) {
      expect(parseRichUiSpec(JSON.stringify({ ...valid, blocks: [block] })).ok).toBe(false);
    }
  });
});

describe('visual explanation contracts', () => {
  it('accepts a bounded projectile microsim and projects only its safe fields', () => {
    const parsed = parseRichUiSpec(
      JSON.stringify({
        ...valid,
        blocks: [
          {
            type: 'microsim',
            title: 'Projectile prediction',
            prompt: 'Predict what changes when launch speed increases.',
            speed: 12,
            angleDeg: 45,
            gravity: 9.81,
            assumptions: ['No air resistance', 'Level ground'],
            script: 'alert(1)',
          },
        ],
      })
    );

    expect(parsed.ok).toBe(true);
    if (parsed.ok && parsed.spec.blocks[0]?.type === 'microsim') {
      expect(parsed.spec.blocks[0]).toEqual({
        type: 'microsim',
        title: 'Projectile prediction',
        prompt: 'Predict what changes when launch speed increases.',
        speed: 12,
        angleDeg: 45,
        gravity: 9.81,
        assumptions: ['No air resistance', 'Level ground'],
      });
      expect(richUiNarrationText(parsed.spec.blocks[0])).toContain('No air resistance');
    }
  });

  it('rejects microsims outside the bounded projectile model', () => {
    const base = {
      type: 'microsim',
      title: 'Projectile prediction',
      prompt: 'Predict the path.',
      speed: 12,
      angleDeg: 45,
      gravity: 9.81,
      assumptions: ['No air resistance'],
    };
    for (const invalid of [
      { ...base, speed: 3 },
      { ...base, angleDeg: 81 },
      { ...base, gravity: 21 },
      { ...base, assumptions: [] },
    ]) {
      expect(parseRichUiSpec(JSON.stringify({ ...valid, blocks: [invalid] })).ok).toBe(false);
    }
  });

  it('accepts a governed architecture diagram and projects away arbitrary fields', () => {
    const parsed = parseRichUiSpec(
      JSON.stringify({
        ...valid,
        blocks: [
          {
            type: 'diagram',
            title: 'Governed run lifecycle',
            nodes: [
              { id: 'user', label: 'User', description: 'Goal and consent', x: 150, y: 280 },
              { id: 'hub', label: 'Hub policy', description: 'Capabilities', x: 420, y: 280, tone: 'warning' },
              {
                id: 'receipt',
                label: 'Receipt',
                description: 'Durable audit',
                x: 720,
                y: 280,
                tone: 'success',
                onclick: 'evil()',
              },
            ],
            edges: [
              { from: 'user', to: 'hub' },
              { from: 'hub', to: 'receipt', label: 'untrusted' },
            ],
            legend: ['Hub decides policy', 'Each run creates a receipt'],
            script: 'alert(1)',
          },
        ],
      })
    );

    expect(parsed.ok).toBe(true);
    if (parsed.ok && parsed.spec.blocks[0]?.type === 'diagram') {
      expect(parsed.spec.blocks[0]).toEqual({
        type: 'diagram',
        title: 'Governed run lifecycle',
        nodes: [
          { id: 'user', label: 'User', description: 'Goal and consent', x: 150, y: 280 },
          { id: 'hub', label: 'Hub policy', description: 'Capabilities', x: 420, y: 280, tone: 'warning' },
          { id: 'receipt', label: 'Receipt', description: 'Durable audit', x: 720, y: 280, tone: 'success' },
        ],
        edges: [
          { from: 'user', to: 'hub' },
          { from: 'hub', to: 'receipt' },
        ],
        legend: ['Hub decides policy', 'Each run creates a receipt'],
      });
      expect(richUiNarrationText(parsed.spec.blocks[0])).toContain('Hub policy');
    }
  });

  it('accepts a bounded floor plan with circulation and assumptions', () => {
    const parsed = parseRichUiSpec(
      JSON.stringify({
        ...valid,
        blocks: [
          {
            type: 'floor-plan',
            title: 'Passive home plan',
            rooms: [
              { id: 'living', label: 'Living', x: 80, y: 100, width: 280, height: 180, tone: 'info' },
              { id: 'courtyard', label: 'Courtyard', x: 440, y: 100, width: 220, height: 180, tone: 'success' },
            ],
            circulation: [{ from: 'living', to: 'courtyard', onclick: 'evil()' }],
            assumptions: ['Conceptual plan', 'Not for construction'],
            script: 'alert(1)',
          },
        ],
      })
    );
    expect(parsed.ok).toBe(true);
    if (parsed.ok && parsed.spec.blocks[0]?.type === 'floor-plan') {
      expect(parsed.spec.blocks[0].circulation).toEqual([{ from: 'living', to: 'courtyard' }]);
      expect(richUiNarrationText(parsed.spec.blocks[0])).toContain('Conceptual plan');
    }
  });

  it('rejects diagrams with unknown edge endpoints or nodes outside the visual boundary', () => {
    const base = {
      type: 'diagram',
      title: 'Architecture',
      nodes: [
        { id: 'user', label: 'User', x: 150, y: 280 },
        { id: 'hub', label: 'Hub', x: 420, y: 280 },
      ],
      edges: [{ from: 'user', to: 'hub' }],
    };
    for (const invalid of [
      { ...base, edges: [{ from: 'user', to: 'unknown' }] },
      { ...base, nodes: [{ id: 'user', label: 'User', x: 99, y: 280 }, base.nodes[1]] },
      {
        ...base,
        nodes: [
          { id: 'user', label: 'User', x: 150, y: 280 },
          { id: 'user', label: 'Hub', x: 420, y: 280 },
        ],
      },
    ]) {
      expect(parseRichUiSpec(JSON.stringify({ ...valid, blocks: [invalid] })).ok).toBe(false);
    }
  });
});

describe('rich block narration text', () => {
  const narrate = (block: unknown): string => {
    const parsed = parseRichUiSpec(JSON.stringify({ ...valid, blocks: [block] }));
    if (!parsed.ok) throw new Error('block did not parse');
    return richUiNarrationText(parsed.spec.blocks[0]);
  };

  it('flattens display-only blocks into readable plain text', () => {
    expect(narrate({ type: 'metrics', items: [{ label: 'Latency', value: '2.5s', detail: 'p95' }] })).toBe(
      'Latency: 2.5s, p95'
    );
    expect(
      narrate({ type: 'flow', steps: [{ title: 'ChatGPT' }, { title: 'Gateway', description: 'Routes tools' }] })
    ).toBe('ChatGPT. Gateway. Routes tools');
    expect(narrate({ type: 'cards', items: [{ title: 'Read', description: 'File operations' }] })).toBe(
      'Read. File operations'
    );
    expect(
      narrate({
        type: 'knowledge',
        intro: 'Network basics',
        concepts: [{ term: 'Prefix', definition: 'Leading bits' }],
      })
    ).toBe('Network basics. Prefix. Leading bits');
  });

  it('returns nothing for parts that own their own controls', () => {
    expect(narrate({ type: 'table', columns: ['Tool', 'Time'], rows: [['Read', '1.6s']] })).toBe('');
    expect(narrate({ type: 'practice', mode: 'type', prompt: 'Viết từ còn thiếu', target: 'token' })).toBe('');
  });

  it('accepts a bounded scene3d block and keeps narration host-owned', () => {
    const block = {
      type: 'scene3d',
      grid: true,
      axes: true,
      solids: [
        { id: 'ball', shape: 'sphere', size: [1, 1, 1], tone: 'info' },
        { id: 'floor', shape: 'plane', size: [6, 0, 6] },
        { id: 'arrow', shape: 'arrow', size: [2, 0, 0] },
      ],
      frames: [
        { title: 'Drop', narration: 'Quả bóng rơi tự do', poses: [{ id: 'ball', position: [0, 5, 0] }] },
        {
          title: 'Impact',
          durationMs: 1500,
          physics: [{ preset: 'fall', target: 'ball', origin: [0, 5, 0], gravity: 9.81, trail: true }],
          camera: { yawDeg: 45, pitchDeg: 20, distance: 12 },
        },
      ],
    };
    const parsed = parseRichUiSpec(JSON.stringify({ ...valid, blocks: [block] }));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      const part = parsed.spec.blocks[0];
      expect(part?.type).toBe('scene3d');
      if (part?.type === 'scene3d') {
        expect(part.solids).toHaveLength(3);
        expect(part.frames[1]?.physics?.[0]).toMatchObject({ preset: 'fall', target: 'ball', trail: true });
      }
      expect(richUiNarrationText(part!)).toBe('');
    }
  });

  it('rejects scene3d payloads that escape host bounds', () => {
    const base = {
      type: 'scene3d',
      solids: [{ id: 'ball', shape: 'sphere' }],
      frames: [{ title: 'Start', poses: [{ id: 'ball', position: [0, 1, 0] }] }],
    };
    const reject = (extra: Record<string, unknown>) =>
      expect(parseRichUiSpec(JSON.stringify({ ...valid, blocks: [{ ...base, ...extra }] })).ok).toBe(false);
    reject({ solids: [{ id: 'ball', shape: 'torus' }] });
    reject({ solids: [{ id: 'ball', shape: 'sphere', size: [999, 1, 1] }] });
    reject({ frames: [{ title: 'Start', poses: [{ id: 'ghost', position: [0, 1, 0] }] }] });
    reject({
      frames: [{ title: 'Start', physics: [{ preset: 'fall', target: 'ball', gravity: 900 }] }],
    });
    reject({
      frames: [{ title: 'Start', physics: [{ preset: 'linear', target: 'ball' }] }],
    });
    reject({ frames: [{ title: 'Start', camera: { yawDeg: 0, pitchDeg: 120, distance: 10 } }] });
    reject({ frames: [{ title: 'Start', durationMs: 9000 }], solids: [] });
  });

  it('expands the bounded asset scene pattern without accepting renderer-controlled geometry', () => {
    const parsed = parseRichUiSpec(
      JSON.stringify({
        ...valid,
        blocks: [
          {
            type: 'scene3d',
            engine: 'assets',
            pattern: 'projectile',
            bindings: { angleDeg: 30, speed: 7 },
            durationSec: 3,
            captions: [{ at: 0, text: 'Quả bóng rời mặt đất.', narration: 'Bắt đầu chuyển động ném.' }],
          },
        ],
      })
    );
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      const part = parsed.spec.blocks[0];
      expect(part).toMatchObject({ type: 'scene3d', engine: 'assets' });
      if (part?.type === 'scene3d' && 'engine' in part) {
        expect(part.spec.assets.map((asset) => asset.asset)).toEqual(['env.ground', 'physics.ball', 'util.marker']);
        expect(part.spec.physics?.initial[0]?.velocity[0]).toBeGreaterThan(0);
      }
      expect(richUiNarrationText(part!)).toBe('Bắt đầu chuyển động ném.');
    }
  });

  it('rejects untrusted asset-scene identifiers, geometry and unknown patterns', () => {
    const base = { type: 'scene3d', engine: 'assets', title: 'Test', durationSec: 3, captions: [] };
    const reject = (block: Record<string, unknown>) =>
      expect(parseRichUiSpec(JSON.stringify({ ...valid, blocks: [{ ...base, ...block }] })).ok).toBe(false);
    reject({ pattern: 'unknown' });
    reject({ assets: [{ id: 'mesh', asset: 'https://example.test/ball.glb', at: [0, 0, 0] }] });
    reject({ assets: [{ id: 'mesh', asset: 'physics.ball', at: [0, 0, 0], scale: [100, 1, 1] }] });
  });
});
