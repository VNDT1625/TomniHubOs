import { describe, expect, it } from 'vitest';

import {
  estimateFrameSeconds,
  sanitizeExportHtml,
  suggestedExportName,
} from '@process/visualArtifact/richUiExportHtml';

describe('rich block export helpers', () => {
  it('keeps readable markup but removes executable and remote-fetching parts', () => {
    const html = [
      '<section class="card"><h3>Gateway</h3>',
      '<script>alert(1)</script>',
      '<img src="x.png" onerror="steal()">',
      '<a href="javascript:alert(1)">tap</a>',
      '<iframe src="https://example.com"></iframe>',
      '</section>',
    ].join('');

    const clean = sanitizeExportHtml(html);

    expect(clean).toContain('<h3>Gateway</h3>');
    expect(clean).toContain('class="card"');
    expect(clean).not.toContain('<script');
    expect(clean).not.toContain('onerror');
    expect(clean).not.toContain('javascript:');
    expect(clean).not.toContain('<iframe');
  });

  it('builds a lowercase, extension-safe file name', () => {
    expect(suggestedExportName('MCP Pipeline / v2', 'html')).toBe('mcp-pipeline-v2.html');
    expect(suggestedExportName('   ', 'mp4')).toBe('tomni-export.mp4');
    expect(suggestedExportName('demo.mp4', 'mp4')).toBe('demo.mp4');
  });

  it('never returns a zero-length frame duration', () => {
    expect(estimateFrameSeconds('')).toBe(1.6);
    expect(estimateFrameSeconds('x'.repeat(400))).toBeLessThanOrEqual(30);
    expect(estimateFrameSeconds('a', 800)).toBe(0.8);
  });
});
