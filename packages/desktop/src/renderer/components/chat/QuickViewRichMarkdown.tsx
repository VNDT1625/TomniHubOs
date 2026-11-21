import React from 'react';
import { useTranslation } from 'react-i18next';
import { copyQuickViewText } from './QuickViewCopyMenu';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';

import MermaidBlock from '@/renderer/components/Markdown/MermaidBlock';
import AdaptiveMarkdownTable from '@/renderer/components/Markdown/AdaptiveMarkdownTable';
import RichUiBlock from '@/renderer/components/Markdown/richUi/RichUiBlock';
import { convertLatexDelimiters } from '@/renderer/utils/chat/latexDelimiters';

const MAX_MERMAID_SOURCE = 20_000;
type ParsedCodeNode = {
  type?: string;
  value?: string;
  properties?: { className?: string | string[] };
  children?: ParsedCodeNode[];
};

type QuickViewRichMarkdownProps = {
  source: string;
  /** Keep caller-provided safe link/image and search-highlight overrides. */
  components?: React.ComponentProps<typeof ReactMarkdown>['components'];
};

/** Static component identity keeps Mermaid diagrams mounted when QuickView
 * search/highlighting or the document toolbar changes. */
const QuickViewCodePre: React.FC<React.ComponentProps<'pre'> & { node?: unknown }> = ({ children, node }) => {
  const { t } = useTranslation();
  const [copied, setCopied] = React.useState(false);
  // Read the parsed HAST code node: search highlighting may remove className
  // from the rendered <code> child or wrap its text in <mark>.
  const parsed = (node as { children?: ParsedCodeNode[] } | undefined)?.children?.find(
    (item) => item.type === 'element'
  );
  const className = parsed?.properties?.className;
  const classes = Array.isArray(className) ? className.join(' ') : className ?? '';
  const codeSource = parsed?.children?.filter((child) => child.type === 'text')
    .map((child) => child.value ?? '').join('') ?? null;

      const isMermaid = /(?:^|\s)language-mermaid(?:\s|$)/i.test(classes) &&
    !!codeSource && codeSource.length <= MAX_MERMAID_SOURCE;
  // Reuse the exact validated schema and adaptive renderer used by Chat.
  const isRichUi = /(?:^|\s)language-(?:tomni-ui|rich-ui)(?:\s|$)/i.test(classes) &&
    !!codeSource && codeSource.length <= 24_000;
  const fallbackSource = (value: React.ReactNode): string =>
    React.Children.toArray(value).map((child) => {
      if (typeof child === 'string' || typeof child === 'number') return String(child);
      return React.isValidElement<{ children?: React.ReactNode }>(child)
        ? fallbackSource(child.props.children) : '';
    }).join('');
  const original = codeSource ?? fallbackSource(children);
  return <div className='attachment-quick-view__code-wrap'>
    <button type='button' className='attachment-quick-view__code-copy'
      aria-label={t('common.attachmentQuickView.copyCode')}
      onClick={() => {
        void copyQuickViewText(original).then(() => setCopied(true)).catch(() => setCopied(false));
      }}>{t(copied ? 'common.attachmentQuickView.copied' : 'common.attachmentQuickView.copyCode')}</button>
    {isMermaid ? <div className='attachment-quick-view__diagram'>
      <MermaidBlock code={original} showOpenInPanelButton={false} />
        </div> : isRichUi ? <RichUiBlock source={original} /> : <pre>{children}</pre>}
  </div>;
};

const REMARK_PLUGINS = [remarkGfm, remarkMath];
const REHYPE_PLUGINS = [rehypeKatex];

/** Rich Markdown within the already-admitted QuickView text stream.
 * No raw HTML, remote media, or native file links are added by this component.
 * Mermaid reuses the app's securityLevel=strict renderer, without opening a preview tab. */
const QuickViewRichMarkdown: React.FC<QuickViewRichMarkdownProps> = ({ source, components }) => {
  const normalized = React.useMemo(() => convertLatexDelimiters(source), [source]);
  const safeComponents = React.useMemo(() => ({
    a: ({ children }: React.ComponentProps<'a'>) =>
      <span className='attachment-quick-view__link'>{children}</span>,
    img: ({ alt }: React.ComponentProps<'img'>) =>
      <span className='attachment-quick-view__image-label'>{alt}</span>,
        ...components,
    table: components?.table ?? AdaptiveMarkdownTable,
    pre: QuickViewCodePre,
  }), [components]);

  return <ReactMarkdown
    remarkPlugins={REMARK_PLUGINS}
    rehypePlugins={REHYPE_PLUGINS}
    components={safeComponents}
  >{normalized}</ReactMarkdown>;
};

export default QuickViewRichMarkdown;
