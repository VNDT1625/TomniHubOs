import { describe, expect, it } from 'vitest';
import { renderTelegramReplyHtml } from '@process/services/telegram/formatReply';

describe('Telegram Agent response formatting', () => {
  it('renders headings, nested inline styles and lists into Telegram native HTML', () => {
    expect(renderTelegramReplyHtml('# Kết quả\n- **Hoàn thành**\n1. *Bước một*\n~~cũ~~')).toBe(
      '<b>Kết quả</b>\n• <b>Hoàn thành</b>\n1. <i>Bước một</i>\n<s>cũ</s>'
    );
  });

  it('escapes untrusted HTML in plain text, inline code, and fenced code blocks', () => {
    const result = renderTelegramReplyHtml(
      'Hi <script>alert(1)</script> & hello\n\n`x < y`\n```ts\nconst x = "<unsafe>";\n```'
    );
    expect(result).not.toContain('<script>');
    expect(result).toContain('&lt;script&gt;');
    expect(result).toContain('<code>x &lt; y</code>');
    expect(result).toContain('<pre>const x = &quot;&lt;unsafe&gt;&quot;;</pre>');
  });

  it('renders https links but leaves unsafe links as readable text', () => {
    expect(renderTelegramReplyHtml('[Docs](https://example.com/page?a=1&b=2)')).toBe(
      '<a href="https://example.com/page?a=1&amp;b=2">Docs</a>'
    );
    expect(renderTelegramReplyHtml('[wrong](javascript:alert(1))')).toContain('[wrong](javascript:alert(1))');
  });

  it('makes tables readable and closes unclosed code fences', () => {
    const html = renderTelegramReplyHtml('| Name | Value |\n|---|---|\n| A | 5 |\n```py\nprint("ok")');
    expect(html).toContain('Name │ Value');
    expect(html).toContain('A │ 5');
    expect(html).not.toContain('|---|---|');
    expect(html).toContain('<pre>print(&quot;ok&quot;)</pre>');
  });
});
