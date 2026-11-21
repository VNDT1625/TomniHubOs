import { describe, expect, it, vi } from 'vitest';
import { parseRichUiSpec } from '@/renderer/components/Markdown/richUi/richUiSpec';
import {
        galleryQueryFromRequest,
  contextualGalleryQueries,
  galleryToolSearchQuery,
  prohibitsSourcedGallery,
  gallerySourceContext,
  normalizeGallerySearchQuery,
  resolveGallerySourceRequest,
  renderSourcedGalleryBlock,
  searchPublicGalleryImages,
  stripModelGalleryBlocks,
} from '@process/services/chatPipeline/gallerySourceSearch';

const result = {
  query: {
    pages: {
      '1': {
        title: 'File:Rocket launch.jpg',
        imageinfo: [
          {
            url: 'https://upload.wikimedia.org/wikipedia/commons/a/a1/Rocket_launch.jpg',
            thumburl:
              'https://upload.wikimedia.org/wikipedia/commons/thumb/a/a1/Rocket_launch.jpg/960px-Rocket_launch.jpg',
            descriptionurl: 'https://commons.wikimedia.org/wiki/File:Rocket_launch.jpg',
            mime: 'image/jpeg',
          },
        ],
      },
      '2': {
        title: 'File:Unsafe.jpg',
        imageinfo: [
          {
            url: 'https://127.0.0.1/unsafe.jpg',
            descriptionurl: 'https://commons.wikimedia.org/wiki/File:Unsafe.jpg',
            mime: 'image/jpeg',
          },
        ],
      },
    },
  },
};
describe('public gallery source discovery', () => {
    it('does not turn a native Motion/Video renderer test into Commons video cards', async () => {
    const prompt = [
      '# TOMNI ULTIMATE PRESENTATION TEST — ALL 4 SYSTEMS',
      'TEST 1 — ADAPTIVE PRESENTATION: Markdown table',
      'TEST 2 — MOTION ENGINE: motion and motion-scene native animation',
      'TEST 3 — CHARACTER: use characterId tomi-robot',
      'TEST 4 — KNOWLEDGE: YouTube video_search, concepts and sources',
      'Use tomni-ui fences. Do not generate HTML or CSS.',
    ].join('\n');
    const fetchImpl = vi.fn(async () => ({ ok: true, json: async () => result }));
    expect(prohibitsSourcedGallery(prompt)).toBe(true);
    expect(galleryQueryFromRequest(prompt)).toBeNull();
    expect(await resolveGallerySourceRequest(prompt, { fetchImpl })).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(galleryToolSearchQuery('image_search', { query: 'motion' }, prompt)).toBeNull();
    expect(galleryToolSearchQuery('image_search', { query: 'Motion Video' }, prompt)).toBeNull();
    expect(galleryToolSearchQuery('image_search', { query: 'motion' }, 'Giải thích kiến trúc LLM')).toBeNull();
    expect(galleryToolSearchQuery('image_search', { query: 'Number Nine Motion 331 video card' }, prompt)).toBeNull();
    // A clearly named real-photo subject remains available for explicit mixed demonstrations.
    expect(prohibitsSourcedGallery(prompt + '\nChủ đề ảnh: tên lửa NASA')).toBe(false);
    expect(galleryQueryFromRequest(prompt + '\nChủ đề ảnh: tên lửa NASA')).toBe('tên lửa NASA');
    expect(galleryToolSearchQuery('image_search', { query: 'rocket launch' }, 'Cho xem ảnh tên lửa')).toBe('rocket launch');
  });

  it('only searches when a user asks explicitly for image gallery', () => {
    expect(galleryQueryFromRequest('gallery ảnh về tên lửa')).toContain('tên lửa');
    expect(galleryQueryFromRequest('galley ảnh tên lửa')).toContain('tên lửa');
    expect(galleryQueryFromRequest('hãy dùng gallay image để nói về các tên lửa')).toContain('tên lửa');
    expect(galleryQueryFromRequest('cho tôi xem ảnh tên lửa')).toBe('tên lửa');
    expect(galleryQueryFromRequest('hiển thị vài hình ảnh máy bay')).toBe('máy bay');
    expect(galleryQueryFromRequest('gallery tên lửa')).toBe('tên lửa');
    expect(galleryQueryFromRequest('hãy dùng gallery về tàu vũ trụ')).toBe('tàu vũ trụ');
    expect(galleryQueryFromRequest('tạo ảnh tên lửa mới')).toBeNull();
    expect(galleryQueryFromRequest('Tell me about rocket motors')).toBeNull();
        expect(galleryQueryFromRequest('gallery ảnh')).toBeNull();
    const longShowcase = `${'Kiểm thử Markdown, code, bảng và sơ đồ.\\n'.repeat(90)}\nChủ đề ảnh: tên lửa NASA`;
    expect(longShowcase.length).toBeGreaterThan(1800);
    expect(galleryQueryFromRequest(longShowcase)).toBe('tên lửa NASA');
    expect(galleryQueryFromRequest('Gallery ảnh tên lửa\n## Bảng biểu\nĐừng thêm sơ đồ Mermaid vào gallery.')).toBe('tên lửa');
  });
    it('understands natural requests for sourced images without requiring a magic gallery keyword', () => {
    expect(galleryQueryFromRequest('bạn có thể thêm hình minh họa tên lửa được không?')).toContain('tên lửa');
    expect(galleryQueryFromRequest('kèm hình chụp máy bay vào phần giải thích')).toContain('máy bay');
    expect(galleryQueryFromRequest('mình muốn nhìn tên lửa ngoài đời trông như thế nào')).toContain('tên lửa');
    expect(galleryQueryFromRequest('show me what a rocket looks like in real life')).toContain('rocket');
    expect(galleryQueryFromRequest('hãy vẽ sơ đồ Mermaid kiến trúc AI')).toBeNull();
    expect(galleryQueryFromRequest('giải thích ảnh hưởng của AI')).toBeNull();
    expect(galleryQueryFromRequest('đừng thêm ảnh vào lời giải thích về máy bay')).toBeNull();
  });

    it('shares bilingual query planning with agent image_search and preserves unknown proper nouns', () => {
    expect(normalizeGallerySearchQuery('mèo')).toBe('cat');
    expect(normalizeGallerySearchQuery('vệ tinh và tên lửa')).toBe('satellite rocket');
    expect(normalizeGallerySearchQuery('Sơn Đoòng')).toBe('Sơn Đoòng');
  });

      it('recognizes galary misspelling and recovers comparison subjects from prior user prompts', async () => {
    expect(galleryQueryFromRequest('tôi cần bạn dùng ảnh galary')).toBeNull();
    expect(contextualGalleryQueries(['Giải thích sự khác biệt giữa Falcon 9, Saturn V và Starship.']))
      .toEqual(['Falcon 9', 'Saturn V', 'Starship']);
    const fetchImpl = vi.fn(async (url: string) => {
      const subject = new URL(url).searchParams.get('gsrsearch') ?? '';
      const name = subject.replace(/ /gu, '_');
      return { ok: true, json: async () => ({ query: { pages: { '1': {
        title: `File:${subject} rocket.jpg`, imageinfo: [{
          url: `https://upload.wikimedia.org/wikipedia/commons/a/a1/${name}_rocket.jpg`,
          descriptionurl: `https://commons.wikimedia.org/wiki/File:${name}_rocket.jpg`, mime: 'image/jpeg',
        }],
      } } } }) };
    });
    const resolved = await resolveGallerySourceRequest('tôi cần bạn dùng ảnh galary', {
      previousUserPrompts: ['Giải thích sự khác biệt giữa Falcon 9, Saturn V và Starship.'], fetchImpl,
    });
    expect(resolved?.images).toHaveLength(3);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(resolved?.context).toContain('Falcon 9 · Saturn V · Starship');
    expect(await resolveGallerySourceRequest('tôi cần bạn dùng ảnh galary', { fetchImpl })).toBeNull();
    expect(contextualGalleryQueries(['Tài liệu có api_key=SECRET giá trị quan trọng'])).toEqual([]);
  });

  it('accepts model-driven image-search subjects without requiring image words in the user prompt', () => {
    expect(galleryQueryFromRequest('Giải thích các loại tên lửa')).toBeNull();
    expect(galleryToolSearchQuery('image_search', { query: 'rocket launch' })).toBe('rocket launch');
    expect(galleryToolSearchQuery('mcp__public_search__image_search', { query: 'tên lửa' })).toBe('rocket');
    expect(galleryToolSearchQuery('web_search', { query: 'rocket launch' })).toBeNull();
    expect(galleryToolSearchQuery('image_search', { query: 'x' })).toBeNull();
    expect(galleryToolSearchQuery('image_search', { query: 'a'.repeat(151) })).toBeNull();
    expect(galleryToolSearchQuery('image_search', { query: 'rocket', url: 'http://127.0.0.1/private' })).toBe('rocket');
    expect(prohibitsSourcedGallery('Đừng thêm ảnh về tên lửa')).toBe(true);
    expect(prohibitsSourcedGallery('Tạo ảnh tên lửa mới')).toBe(true);
    expect(prohibitsSourcedGallery('Giải thích các loại tên lửa')).toBe(false);
  });

  it('returns attributed safe URLs from a fixed Commons origin without following model links', async () => {
    const fetchImpl = vi.fn(async (_url: string) => ({ ok: true, json: async () => result }));
    const images = await searchPublicGalleryImages('rocket', { fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0]?.[0]).toMatch(/^https:\/\/commons\.wikimedia\.org\/w\/api\.php\?/);
    expect(images).toHaveLength(1);
    expect(images[0]?.source).toBe('https://commons.wikimedia.org/wiki/File:Rocket_launch.jpg');
    expect(images[0]?.src).toMatch(/^https:\/\/upload\.wikimedia\.org\//);
  });
  it('normalizes thumbnails from thumb.wikimedia.org to the reachable upload host', async () => {
    const thumbResult = {
      query: {
        pages: {
          '1': {
            title: 'File:Rocket launch.jpg',
            imageinfo: [
              {
                url: 'https://upload.wikimedia.org/wikipedia/commons/a/a1/Rocket_launch.jpg?utm_source=commons.wikimedia.org&utm_content=original',
                thumburl:
                  'https://thumb.wikimedia.org/wikipedia/commons/thumb/a/a1/Rocket_launch.jpg/960px-Rocket_launch.jpg?utm_source=commons.wikimedia.org&utm_content=thumbnail',
                descriptionurl: 'https://commons.wikimedia.org/wiki/File:Rocket_launch.jpg',
                mime: 'image/jpeg',
              },
            ],
          },
        },
      },
    };
    const fetchImpl = vi.fn(async (_url: string) => ({ ok: true, json: async () => thumbResult }));
    const images = await searchPublicGalleryImages('rocket', { fetchImpl });
    expect(images).toHaveLength(1);
    expect(images[0]?.src).toMatch(/^https:\/\/upload\.wikimedia\.org\/wikipedia\/commons\/thumb\//);
  });
  it('degrades without fabricating URLs when API fails', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: false, json: async () => ({}) }));
    const context = await gallerySourceContext('gallery ảnh về rocket', { fetchImpl });
    expect(context).toContain('no public image URLs were retrieved');
    expect(context).toContain('"images":[]');
    expect(await gallerySourceContext('Explain a normal story', { fetchImpl })).toBe('');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
  it('maps common Vietnamese visual subjects to Commons queries and retains source attribution', async () => {
    const fetchImpl = vi.fn(async (_url: string) => ({ ok: true, json: async () => result }));
    const context = await gallerySourceContext('gallery ảnh tên lửa', { fetchImpl });
    expect(fetchImpl.mock.calls[0]?.[0]).toContain('rocket');
    expect(context).toContain('Wikimedia Commons');
    expect(context).toContain('Rocket_launch.jpg');
  });
  it('produces a valid sourced Gallery block without relying on a CLI image tool', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, json: async () => result }));
    const source = await resolveGallerySourceRequest('hãy dùng gallay image để nói về các tên lửa', { fetchImpl });
    expect(source?.images).toHaveLength(1);
    expect(new URL(fetchImpl.mock.calls[0]?.[0] ?? 'https://commons.wikimedia.org').searchParams.get('gsrsearch')).toBe(
      'rocket'
    );
    expect(source?.context).toContain('will display a sourced gallery automatically');
    const markdown = renderSourcedGalleryBlock(source?.images ?? []);
    expect(markdown).toContain('```tomni-ui');
    const serialized = markdown.match(/```tomni-ui\n([^\n]+)\n```/u)?.[1] ?? '{}';
    const spec = JSON.parse(serialized);
    expect(parseRichUiSpec(serialized).ok).toBe(true);
    expect(spec.blocks[0]).toMatchObject({
      type: 'gallery',
      targetCount: 1,
      images: [{ sourceLabel: 'Wikimedia Commons' }],
    });
    expect(renderSourcedGalleryBlock([])).toBe('');
  });
  it('treats natural image phrasing as a request but not model-type words', () => {
    expect(galleryQueryFromRequest('ảnh tên lửa vũ trụ')).toContain('tên lửa vũ trụ');
    expect(galleryQueryFromRequest('muốn xem ảnh máy bay')).toContain('máy bay');
    expect(galleryQueryFromRequest('photos of rocket')).toContain('rocket');
    expect(galleryQueryFromRequest('tìm hiểu mô hình AI')).toBeNull();
    expect(galleryQueryFromRequest('phân tích mô hình ngôn ngữ')).toBeNull();
  });
  it('expands Vietnamese subjects to focused English queries for Commons', async () => {
    const fetchImpl = vi.fn(async (_url: string) => ({ ok: true, json: async () => result }));
    await resolveGallerySourceRequest('ảnh tên lửa vũ trụ', { fetchImpl });
    const search = new URL(fetchImpl.mock.calls[0]?.[0] ?? 'https://commons.wikimedia.org').searchParams.get(
      'gsrsearch'
    );
    expect(search).toContain('rocket');
    expect(search).toContain('space');
  });
  it('never sends leftover Vietnamese to Commons and skips when nothing is translatable', async () => {
    const fetchImpl = vi.fn(async (_url: string) => ({ ok: true, json: async () => result }));
    await resolveGallerySourceRequest('ảnh minh họa LLM hiểu ngôn ngữ tự nhiên', { fetchImpl });
    const search =
      new URL(fetchImpl.mock.calls[0]?.[0] ?? 'https://commons.wikimedia.org').searchParams.get('gsrsearch') ?? '';
    expect(search).toMatch(/^[\x20-\x7F]+$/u);
    expect(search).toContain('LLM');
    expect(search).toContain('natural language');
    expect(search).not.toContain('minh');
    const untranslatable = vi.fn(async (_url: string) => ({ ok: true, json: async () => result }));
        // Unknown Vietnamese proper nouns are no longer discarded without a lookup.
    // Commons supports Unicode search and can index Vietnamese descriptions.
    const unknown = await resolveGallerySourceRequest('gallery ảnh về chuyện phiêu lưu kỳ bí', { fetchImpl: untranslatable });
    expect(unknown).not.toBeNull();
    expect(untranslatable).toHaveBeenCalledTimes(1);
  });
    it('does not attach an unrelated gallery when Commons titles do not match the subject', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, json: async () => ({ query: { pages: {
      '1': { title: 'File:Unrelated landscape.jpg', imageinfo: [{
        url: 'https://upload.wikimedia.org/wikipedia/commons/c/c1/Unrelated_landscape.jpg',
        descriptionurl: 'https://commons.wikimedia.org/wiki/File:Unrelated_landscape.jpg', mime: 'image/jpeg',
      }] },
    } } }) }));
    expect(await searchPublicGalleryImages('rocket launch', { fetchImpl })).toEqual([]);
  });

  it('ranks on-topic candidates ahead of unrelated ones', async () => {
    const mixed = {
      query: {
        pages: {
          '1': {
            title: 'File:Random unrelated landscape.jpg',
            imageinfo: [
              {
                url: 'https://upload.wikimedia.org/wikipedia/commons/b/b2/Random_unrelated_landscape.jpg',
                thumburl:
                  'https://thumb.wikimedia.org/wikipedia/commons/thumb/b/b2/Random_unrelated_landscape.jpg/960px-Random_unrelated_landscape.jpg',
                descriptionurl: 'https://commons.wikimedia.org/wiki/File:Random_unrelated_landscape.jpg',
                mime: 'image/jpeg',
              },
            ],
          },
          '2': {
            title: 'File:Rocket launch.jpg',
            imageinfo: [
              {
                url: 'https://upload.wikimedia.org/wikipedia/commons/a/a1/Rocket_launch.jpg',
                thumburl:
                  'https://thumb.wikimedia.org/wikipedia/commons/thumb/a/a1/Rocket_launch.jpg/960px-Rocket_launch.jpg',
                descriptionurl: 'https://commons.wikimedia.org/wiki/File:Rocket_launch.jpg',
                mime: 'image/jpeg',
              },
            ],
          },
        },
      },
    };
    const fetchImpl = vi.fn(async (_url: string) => ({ ok: true, json: async () => mixed }));
    const images = await searchPublicGalleryImages('rocket', { fetchImpl });
    expect(images.map((image) => image.caption)).toEqual(['Rocket launch']);
  });
});
describe('model-authored gallery fences are stripped in favor of the host gallery', () => {
  const gallery = {
    version: 1,
    title: 'Hình minh họa Transformer',
    fallbackText: 'Kiến trúc Transformer, embedding space và attention.',
    blocks: [{ type: 'gallery', images: [{ src: 'https://upload.wikimedia.org/x.png', alt: 'Transformer' }] }],
  };
  it('removes a model gallery fence entirely', () => {
    expect(stripModelGalleryBlocks('Đây là giải thích.\n\n```tomni-ui\n' + JSON.stringify(gallery) + '\n```')).toBe(
      'Đây là giải thích.\n\n'
    );
  });
  it('keeps the fence when it still carries other supported blocks', () => {
    const mixed = {
      ...gallery,
      blocks: [...gallery.blocks, { type: 'flow', steps: [{ title: 'A' }, { title: 'B' }] }],
    };
    const stripped = stripModelGalleryBlocks('```tomni-ui\n' + JSON.stringify(mixed) + '\n```');
    expect(stripped).toContain('"type":"flow"');
    expect(stripped).not.toContain('"type":"gallery"');
  });
  it('leaves non-gallery and malformed fences untouched for the renderer', () => {
    const flow = {
      version: 1,
      title: 'T',
      fallbackText: 'F',
      blocks: [{ type: 'flow', steps: [{ title: 'A' }, { title: 'B' }] }],
    };
    expect(stripModelGalleryBlocks('```tomni-ui\n' + JSON.stringify(flow) + '\n```')).toContain('"type":"flow"');
    expect(stripModelGalleryBlocks('```tomni-ui\n{broken}\n```')).toBe('```tomni-ui\n{broken}\n```');
  });
});
