import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseRichUiSpec } from '@/renderer/components/Markdown/richUi/richUiSpec';

const directory = resolve(process.cwd(), 'tools/rich-ui-testbench/fixtures');
const cases = [
  ['01-markdown.json', false], ['02-table.json', false], ['03-code-diff.json', false],
  ['04-actions.json', false], ['05-chart.json', false], ['06-scene3d-pendulum.json', false],
  ['07-scene3d-missing-asset.json', false], ['08-malformed.json', false],
  ['09-unknown-block.json', false], ['10-long-content.json', false], ['11-media.json', false],
  ['12-streaming.json', false], ['missing-fields.json', false],
  ['mixed-invalid.json', true], ['scene-projectile.json', true],
] as const;

describe('production Rich UI fixture contract', () => {
  it('covers every JSON fixture, including legacy envelopes and malformed input', () => {
    expect(readdirSync(directory).filter(name => name.endsWith('.json')).sort()).toEqual(cases.map(([name]) => name).sort());
  });
  it.each(cases)('%s: validates or safely falls back according to the production contract', (name, expected) => {
    const result = parseRichUiSpec(readFileSync(resolve(directory, name), 'utf8'));
    expect(result.ok).toBe(expected);
    if (!result.ok) expect(result.fallbackText.length).toBeGreaterThan(0);
    if (result.ok && name === 'mixed-invalid.json') expect(result.spec.blocks.map(block => block.type)).toEqual(['callouts']);
    if (result.ok && name === 'scene-projectile.json') expect(result.spec.blocks.map(block => block.type)).toEqual(['scene3d']);
  });
});
