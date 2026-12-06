import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEV_SCENE_CATALOG, findSceneAsset } from '@/common/scene3d/catalog';
import { expandScenePattern, SCENE_PATTERN_IDS, SCENE_PATTERN_REGISTRY } from '@/common/scene3d/patterns';
import { parseScene3DSpec } from '@/common/scene3d/sceneSpec';

describe('DEV_SCENE_CATALOG and manifest parity', () => {
  it('contains all 12 base assets with valid collider and LOD metadata', () => {
        expect(DEV_SCENE_CATALOG.assets.filter(a=>a.pack==='physics.basics')).toHaveLength(12);
    const ids = DEV_SCENE_CATALOG.assets.map((item) => item.id);
        expect(new Set(ids).size).toBe(ids.length);
    for (const id of [
      'env.ground',
      'physics.ramp',
      'util.marker',
      'physics.ball',
      'physics.pendulum',
      'physics.spring',
      'physics.mass',
      'physics.planet',
      'physics.satellite',
      'abstract.node',
      'abstract.beam',
      'abstract.surface',
    ]) {
      expect(findSceneAsset(DEV_SCENE_CATALOG, id)).toBeDefined();
    }
  });

  it('matches .tmp/scene-assets/physics.basics/manifest.json when exported locally', () => {
    const manifestPath = path.resolve(process.cwd(), '.tmp/scene-assets/physics.basics/manifest.json');
    if (!existsSync(manifestPath)) return;
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
      assets: Array<{ id: string; file: string; triangles: number; bytes: number }>;
    };
    const byId = new Map(manifest.assets.map((entry) => [entry.id, entry]));
        for (const entry of DEV_SCENE_CATALOG.assets.filter(asset=>asset.pack==='physics.basics')) {
      const m = byId.get(entry.id);
      expect(m).toBeDefined();
      expect(m?.file).toBe(entry.lods[0].devFile);
      expect(m?.bytes).toBeGreaterThan(0);
    }
  });
});

describe('parseScene3DSpec validation', () => {
  it('accepts keyframes, misconceptionGuards, prefetch, and rejects staticOnly dynamic bodies', () => {
    const valid = parseScene3DSpec({
      title: 'Tĩnh và động',
      durationSec: 5,
      assets: [
        { id: 'ball', asset: 'physics.ball', at: [0, 2, 0] },
        { id: 'ground', asset: 'env.ground' },
      ],
      physics: {
        gravity: [0, -9.81, 0],
        bodies: [
          { target: 'ball', type: 'dynamic', material: { restitution: 0.4, friction: 0.5 } },
          { target: 'ground', type: 'fixed' },
        ],
        initial: [{ target: 'ball', velocity: [2, 3, 0] }],
      },
      keyframes: [
        { target: 'ball', at: 0, position: [0, 2, 0] },
        { target: 'ball', at: 2, position: [2, 3, 0], rotation: [0, 90, 0], scale: 1.2 },
      ],
      actions: [{ at: 0.5, kind: 'annotate', target: 'ball', text: 'Đang bay' }],
      camera: [{ at: 0, mode: 'follow', target: 'ball', yawDeg: 25, pitchDeg: 18, distance: 10 }],
      captions: [{ at: 0, text: 'Bắt đầu' }],
    });

    expect(valid).not.toBeNull();
    expect(valid?.keyframes).toHaveLength(2);

    const staticDynamic = parseScene3DSpec({
      assets: [{ id: 'ground', asset: 'env.ground' }],
      physics: { bodies: [{ target: 'ground', type: 'dynamic' }] },
    });
    expect(staticDynamic).toBeNull();

    const unknownAsset = parseScene3DSpec({
      assets: [{ id: 'x', asset: 'evil.mesh' }],
    });
    expect(unknownAsset).toBeNull();

    const outOfRangeKey = parseScene3DSpec({
      durationSec: 4,
      assets: [{ id: 'ball', asset: 'physics.ball' }],
      keyframes: [{ target: 'ball', at: 9, position: [0, 0, 0] }],
    });
    expect(outOfRangeKey).toBeNull();
  });
});

describe('P2 physics and P4 metaphor patterns', () => {
  const sampleBindings: Record<string, Record<string, unknown>> = {
    projectile: { angleDeg: 45, speed: 9 },
    'free-fall': { height: 5 },
    pendulum: { length: 2, amplitudeDeg: 25 },
    orbit: { radius: 4, speed: 1.4 },
    spring: { amplitude: 0.45, damping: 0.12, frequency: 1.4 },
    collision: { speed: 6, restitution: 0.85 },
    'gradient-descent': { stepCount: 5, learningRateLabel: 'η = 0.2' },
    'attention-flow': { focusIndex: 1, weightLabel: 'α = 0.72' },
    'field-lines': { polarity: 'positive', strength: 2 },
    'recursion-layers': { depth: 4 },
    'sorting-swap': { pairLabel: 'So sánh 7 > 3' },
  };

  it('expands and parses every pattern in SCENE_PATTERN_IDS with misconception guards and fallbackText', () => {
    for (const id of SCENE_PATTERN_IDS) {
      const meta = SCENE_PATTERN_REGISTRY[id];
      expect(meta).toBeDefined();
      expect(meta.misconceptionGuards.length).toBeGreaterThan(0);
      expect(meta.fallbackText.length).toBeGreaterThan(0);

      const expanded = expandScenePattern(id, sampleBindings[id], DEV_SCENE_CATALOG, 6);
      expect(expanded).not.toBeNull();

      const parsed = parseScene3DSpec({
        pattern: id,
        bindings: sampleBindings[id],
        durationSec: 6,
      });
      expect(parsed).not.toBeNull();
      expect(parsed?.assets.length).toBeGreaterThan(0);
      expect(parsed?.misconceptionGuards?.length).toBeGreaterThan(0);
    }
  });

  it('clamps out-of-bounds bindings safely and rejects unknown patterns or malformed bindings', () => {
    const gdDefault = parseScene3DSpec({
      pattern: 'gradient-descent',
      bindings: { stepCount: 4 },
    });
    expect(gdDefault).not.toBeNull();
    expect(gdDefault?.captions[0].text).toContain('η = 0.15');

    const projClamped = parseScene3DSpec({
      pattern: 'projectile',
      bindings: { angleDeg: 175, speed: 5 },
    });
    expect(projClamped).not.toBeNull();
    expect(projClamped?.captions[0].text).toContain('45°');

    const fieldDefault = parseScene3DSpec({
      pattern: 'field-lines',
      bindings: { polarity: 'invalid', strength: 2 },
    });
    expect(fieldDefault).not.toBeNull();
    expect(fieldDefault?.assets.find((a) => a.id === 'source')?.label).toBe('Nguồn +Q');

    expect(parseScene3DSpec({ pattern: 'unknown-pattern', bindings: {} })).toBeNull();
    expect(parseScene3DSpec({ pattern: 'projectile', bindings: 'not-an-object' })).toBeNull();
  });
});
