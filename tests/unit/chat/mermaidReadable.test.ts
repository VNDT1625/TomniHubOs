import { describe, expect, it } from 'vitest';
import { mermaidOutlineColor, withResponsiveSvg } from '@/renderer/components/Markdown/MermaidBlock';

describe('Mermaid readable sizing', () => {
  it('uses clearly visible node outlines that follow the current palette', () => {
    expect(mermaidOutlineColor('#f4f6fa', '#1b1d21', '#aaaaaa')).toBe('#888a8e');
    expect(mermaidOutlineColor('#0a0b0d', '#ececea', '#aaaaaa')).toBe('#7b7c7c');
    expect(mermaidOutlineColor('rgba(255,255,255,.2)', '#1b1d21', '#aaaaaa')).toBe('#aaaaaa');
  });
  it('preserves readable intrinsic width for complex diagrams instead of shrinking text', () => {
    const svg = '<svg viewBox="0 0 1800 800" style="color:red"><text>Gateway</text></svg>';
    const result = withResponsiveSvg(svg);
    expect(result).toContain('width:1800px;max-width:none');
    expect(result).toContain('color:red');
  });
  it('keeps compact diagrams at readable natural size by default', () => {
    const result = withResponsiveSvg('<svg viewBox="0 0 420 280"></svg>');
    expect(result).toContain('width:420px;max-width:none');
    expect(result).toContain('data-tomni-fit="false"');
  });

  it('fits compact diagrams within chat when the overview fit mode is selected', () => {
    expect(withResponsiveSvg('<svg viewBox="0 0 420 280"></svg>', 'overview')).toContain('max-width:100%');
  });

  it('shows a complete overview in narrow agent tiles while preserving an explorable detail view', () => {
    const svg = '<svg viewBox="0 0 1800 800" style="color:red"><text>Gateway</text></svg>';
    const overview = withResponsiveSvg(svg, 'overview');
    const detail = withResponsiveSvg(svg, 'detail');
    expect(overview).toContain('width:100%;max-width:100%');
    expect(overview).toContain('<text>Gateway</text>');
    expect(overview).not.toContain('width:1800px');
    expect(detail).toContain('width:1800px;max-width:none');
  });
});
