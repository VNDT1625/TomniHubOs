/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import mermaid from 'mermaid';
import SyntaxHighlighter from 'react-syntax-highlighter';
import { vs, vs2015 } from 'react-syntax-highlighter/dist/esm/styles/hljs';

import { copyText } from '@/renderer/utils/ui/clipboard';
import { Message } from '@arco-design/web-react';
import { Copy, PreviewOpen } from '@icon-park/react';
import { useOptionalPreviewContext } from '@/renderer/pages/conversation/Preview';
import PanZoomFrame from './PanZoomFrame';
import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

type MermaidBlockProps = {
  code: string;
  style?: React.CSSProperties;
  showOpenInPanelButton?: boolean;
};

const MERMAID_HEADER_ALIASES: ReadonlyArray<[RegExp, string]> = [
  [/^flowchart\b/i, 'flowchart'],
  [/^graph\b/i, 'graph'],
  [/^sequencediagram\b/i, 'sequenceDiagram'],
  [/^classdiagram\b/i, 'classDiagram'],
  [/^statediagram-v2\b/i, 'stateDiagram-v2'],
  [/^statediagram\b/i, 'stateDiagram'],
  [/^erdiagram\b/i, 'erDiagram'],
  [/^gitgraph\b/i, 'gitGraph'],
  [/^gantt\b/i, 'gantt'],
  [/^pie\b/i, 'pie'],
  [/^journey\b/i, 'journey'],
  [/^mindmap\b/i, 'mindmap'],
  [/^timeline\b/i, 'timeline'],
  [/^quadrantchart\b/i, 'quadrantChart'],
  [/^requirementdiagram\b/i, 'requirementDiagram'],
  [/^c4context\b/i, 'C4Context'],
];

/**
 * Normalize common LLM syntax slips (e.g. `flowChart LR`, zero-width spaces)
 * before passing the source to Mermaid's strict parser.
 */
export const normalizeMermaidSource = (raw: string): string => {
  const cleaned = raw.replaceAll(/[\u200B-\u200D\uFEFF]/g, '').trim();
  if (!cleaned) return '';
  const lines = cleaned.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.startsWith('%%')) continue;
    for (const [pattern, canonical] of MERMAID_HEADER_ALIASES) {
      if (pattern.test(trimmed)) {
        const leading = lines[i].slice(0, lines[i].indexOf(trimmed));
        lines[i] = leading + trimmed.replace(pattern, canonical);
        break;
      }
    }
    break;
  }
  return lines.join('\n');
};

const DIAGRAM_LABELS: ReadonlyArray<[RegExp, string]> = [
  [/^(?:flowchart|graph)\b/i, 'Flowchart'],
  [/^sequencediagram\b/i, 'Sequence Diagram'],
  [/^classdiagram\b/i, 'Class Diagram'],
  [/^statediagram(?:-v2)?\b/i, 'State Diagram'],
  [/^erdiagram\b/i, 'Entity-Relationship'],
  [/^gitgraph\b/i, 'Git Graph'],
  [/^gantt\b/i, 'Gantt Chart'],
  [/^pie\b/i, 'Pie Chart'],
  [/^mindmap\b/i, 'Mindmap'],
  [/^timeline\b/i, 'Timeline'],
  [/^journey\b/i, 'User Journey'],
  [/^quadrantchart\b/i, 'Quadrant Chart'],
  [/^c4context\b/i, 'C4 Architecture'],
];

export const detectMermaidDiagramLabel = (source: string): string => {
  const firstLine = source
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0 && !line.startsWith('%%'));
  if (!firstLine) return 'Sơ đồ Mermaid';
  for (const [pattern, label] of DIAGRAM_LABELS) {
    if (pattern.test(firstLine)) return label;
  }
  return 'Sơ đồ Mermaid';
};

/** High-contrast, preset-safe outlines for Mermaid nodes on light and dark surfaces. */
export const mermaidOutlineColor = (foreground: string, background: string, fallback: string): string => {
  if (!/^#[0-9a-f]{6}$/iu.test(foreground) || !/^#[0-9a-f]{6}$/iu.test(background)) return fallback;
  const blendChannel = (start: number): string => {
    const channel = Math.round(
      (Number.parseInt(foreground.slice(start, start + 2), 16) +
        Number.parseInt(background.slice(start, start + 2), 16)) / 2
    );
    return channel.toString(16).padStart(2, '0');
  };
  return `#${blendChannel(1)}${blendChannel(3)}${blendChannel(5)}`;
};

let initializedPalette: string | null = null;
const ensureMermaidInitialized = (theme: 'light' | 'dark') => {
  // Use the app's actual palette, including custom presets, not Mermaid's unrelated defaults.
  const css = getComputedStyle(document.documentElement);
  const token = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  const background = token('--md-surface', token('--bg-1', theme === 'dark' ? '#141414' : '#ffffff'));
  const surface = token('--md-card', token('--bg-2', theme === 'dark' ? '#242424' : '#f6f6f6'));
  const foreground = token('--md-text', token('--text-primary', theme === 'dark' ? '#e7e7e7' : '#232323'));
      const border = mermaidOutlineColor(
    foreground,
    surface,
    token('--md-border', token('--text-tertiary', theme === 'dark' ? '#454545' : '#cdcdcd'))
  );
  const accent = token('--md-h2', token('--brand', theme === 'dark' ? '#a3d2be' : '#216955'));
  const palette = JSON.stringify([theme, background, surface, foreground, border, accent]);
  if (palette === initializedPalette) return;
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    suppressErrorRendering: true,
            theme: 'base',
        themeCSS:
      '.node rect, .node circle, .node ellipse, .node polygon, .node path, .cluster rect { stroke-width: 2px; } .nodeLabel, .edgeLabel, foreignObject div { white-space: normal !important; word-break: break-word; overflow-wrap: anywhere; text-align: center; line-height: 1.35; }',
    themeVariables: {
      fontFamily: 'system-ui, sans-serif',
    fontSize: '15px',
      primaryColor: surface,
      primaryTextColor: foreground,
      primaryBorderColor: border,
      secondaryColor: background,
      secondaryTextColor: foreground,
      secondaryBorderColor: border,
      tertiaryColor: surface,
      tertiaryTextColor: foreground,
      tertiaryBorderColor: border,
      lineColor: accent,
      textColor: foreground,
      mainBkg: surface,
      nodeBorder: border,
      clusterBkg: background,
      clusterBorder: border,
      edgeLabelBackground: background,
    },
    flowchart: { useMaxWidth: false, htmlLabels: true, wrappingWidth: 220, nodeSpacing: 32, rankSpacing: 46, padding: 12 },
  });
  initializedPalette = palette;
};

/**
 * Keep oversized diagrams at a legible intrinsic width, rather than shrinking
 * thousands of pixels of Mermaid text into a 700px chat bubble.
 */
export const withResponsiveSvg = (svg: string, mode: 'detail' | 'overview' = 'detail'): string => {
  const match = /<svg\b([^>]*)>/i.exec(svg);
  if (!match) return svg;
  const attrs = match[1];
  const viewBox = /\bviewBox=["'][\d.\s-]+\s([\d.]+)\s+([\d.]+)["']/i.exec(attrs);
  const declaredWidth = /\bwidth=["']([\d.]+)(?:px)?["']/i.exec(attrs);
  const naturalWidth = Number(viewBox?.[1] ?? declaredWidth?.[1] ?? 0);
  const natural = Number.isFinite(naturalWidth) && naturalWidth > 0 ? Math.min(Math.ceil(naturalWidth), 2600) : null;
  // Overview squeezes the map into the bubble; detail keeps the legible intrinsic
  // width so the frame scrolls horizontally instead of shrinking every label.
  let sizing = 'max-width:100%;';
  if (mode === 'overview') sizing = 'width:100%;max-width:100%;';
  else if (natural) sizing = `width:${natural}px;max-width:none;`;
  const styleAttr = /\sstyle=(["'])(.*?)\1/i.exec(attrs);
  const originalStyle = styleAttr?.[2] ?? '';
  const cleanAttrs = styleAttr ? attrs.replace(styleAttr[0], '') : attrs;
  return svg.replace(match[0], `<svg${cleanAttrs} data-tomni-fit="${mode === 'overview' ? 'true' : 'false'}" style="${originalStyle};${sizing}height:auto;display:block;">`);
};

function MermaidBlock({ code, style, showOpenInPanelButton = true }: MermaidBlockProps) {
  const { t } = useTranslation();
    const previewContext = useOptionalPreviewContext();
    const blockIdRef = useRef(`mermaid-${Math.random().toString(36).slice(2, 10)}`);
  const containerRef = useRef<HTMLDivElement>(null);
  const preferredViewModeRef = useRef<'preview' | 'source' | null>(null);
    const [svg, setSvg] = useState<string | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [isNarrow, setIsNarrow] = useState(false);
  const [themeRevision, setThemeRevision] = useState(0);
  const [isRendering, setIsRendering] = useState(false);
  const [viewMode, setViewMode] = useState<'preview' | 'source'>('source');
  // Zoom and pan are opt-in, so a diagram keeps flowing with the message until the reader wants to explore it.
  const [zoomMode, setZoomMode] = useState(false);
  // Overview fits the bubble; detail keeps the diagram's own width and scrolls.
  const [fitMode, setFitMode] = useState(false);
  const [debouncedCode, setDebouncedCode] = useState(code);
  const [currentTheme, setCurrentTheme] = useState<'light' | 'dark'>(() => {
    return (document.documentElement.getAttribute('data-theme') as 'light' | 'dark') || 'light';
  });

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedCode(code), 300);
    return () => clearTimeout(timer);
  }, [code]);

    useEffect(() => {
    const root = containerRef.current;
    if (!root) return;
    const update = (width: number) => {
      if (width > 0) setIsNarrow(width < 460);
    };
    update(root.getBoundingClientRect().width);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      if (entries[0]) update(entries[0].contentRect.width);
    });
    observer.observe(root);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const updateTheme = () => {
      const theme = (document.documentElement.getAttribute('data-theme') as 'light' | 'dark') || 'light';
      setCurrentTheme(theme);
      setThemeRevision((revision) => revision + 1);
    };

    const observer = new MutationObserver(updateTheme);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'class', 'style'],
    });

    return () => observer.disconnect();
  }, []);

    useEffect(() => {
    let cancelled = false;
    const source = normalizeMermaidSource(debouncedCode);

    if (!source) {
      setSvg(null);
      setRenderError(null);
      setIsRendering(false);
      setViewMode('source');
      return () => {
        cancelled = true;
      };
    }

    setSvg(null);
    setRenderError(null);
    setIsRendering(true);

    const renderDiagram = async () => {
      try {
        ensureMermaidInitialized(currentTheme);

        const { svg: renderedSvg } = await mermaid.render(`${blockIdRef.current}-${Date.now()}`, source);

        if (!cancelled) {
          setSvg(renderedSvg);
          setRenderError(null);
          setIsRendering(false);
          setViewMode(preferredViewModeRef.current === 'source' ? 'source' : 'preview');
        }
      } catch (err) {
        if (!cancelled) {
          const message = err instanceof Error ? err.message : 'Cú pháp Mermaid chưa hợp lệ';
          setSvg(null);
          setRenderError(message.split('\n')[0].slice(0, 140));
          setIsRendering(false);
          setViewMode('source');
        }
      }
    };

    void renderDiagram();

    return () => {
      cancelled = true;
    };
  }, [debouncedCode, currentTheme, themeRevision]);

    const diagramSvg = svg ? withResponsiveSvg(svg, fitMode ? 'overview' : 'detail') : null;
  const codeTheme = currentTheme === 'dark' ? vs2015 : vs;
  const shouldShowLoading = isRendering && preferredViewModeRef.current !== 'source';
  const diagramLabel = detectMermaidDiagramLabel(normalizeMermaidSource(code));
  const summary = code
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
  const previewTitle =
    summary && summary.length > 0
      ? `${t('preview.mermaidTitle')}: ${summary.slice(0, 48)}${summary.length > 48 ? '...' : ''}`
      : t('preview.mermaidTitle');

  const handleDownloadSvg = () => {
    if (!svg) return;
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${diagramLabel.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-') || 'mermaid'}.svg`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
        <div ref={containerRef} className='tomni-mermaid-container' style={style}>
      <div className='tomni-mermaid-frame'>
                <div className='tomni-mermaid-toolbar'>
          <div className='tomni-mermaid-toolbar-main'>
            <span className='tomni-mermaid-badge'>
              <span className='tomni-mermaid-badge-dot' aria-hidden='true' />
              <span>{diagramLabel}</span>
            </span>
            {svg && (
              <div className='tomni-mermaid-tabs'>
                <button
                  type='button'
                  className='tomni-mermaid-tab'
                  aria-pressed={viewMode === 'preview'}
                  onClick={() => {
                    preferredViewModeRef.current = 'preview';
                    setViewMode('preview');
                  }}
                >
                  {t('preview.preview')}
                </button>
                <button
                  type='button'
                  className='tomni-mermaid-tab'
                  aria-pressed={viewMode === 'source'}
                  onClick={() => {
                    preferredViewModeRef.current = 'source';
                    setViewMode('source');
                  }}
                >
                  {t('preview.source')}
                </button>
              </div>
            )}
          </div>
          <div className='tomni-mermaid-actions'>
            {showOpenInPanelButton && (
              <PreviewOpen
                data-testid='mermaid-open-in-panel'
                theme='outline'
                size='18'
                style={{ cursor: 'pointer', flexShrink: 0 }}
                fill='var(--md-muted)'
                title={t('preview.openInPanelTooltip')}
                onClick={() => {
                  previewContext?.openPreview(`\`\`\`mermaid\n${code}\n\`\`\``, 'markdown', {
                    title: previewTitle,
                    editable: false,
                  });
                }}
              />
            )}
            {svg && viewMode === 'preview' && (
              <>
                <button
                  type='button'
                  className='tomni-mermaid-zoom'
                  aria-pressed={fitMode}
                  data-testid='mermaid-fit-toggle'
                  onClick={() => setFitMode((value) => !value)}
                >
                  {fitMode ? 'Kích thước thật' : 'Vừa khung'}
                </button>
                <button
                  type='button'
                  className='tomni-mermaid-zoom'
                  aria-pressed={zoomMode}
                  data-testid='mermaid-zoom-toggle'
                  onClick={() => setZoomMode((value) => !value)}
                >
                  {zoomMode ? 'Thu gọn' : 'Phóng to / kéo'}
                </button>
                <button
                  type='button'
                  className='tomni-mermaid-icon-btn'
                  title='Tải SVG'
                  aria-label='Tải SVG'
                  data-testid='mermaid-download-svg'
                  onClick={handleDownloadSvg}
                >
                  <svg width='15' height='15' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='2' strokeLinecap='round' strokeLinejoin='round' aria-hidden='true'>
                    <path d='M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' />
                    <polyline points='7 10 12 15 17 10' />
                    <line x1='12' y1='15' x2='12' y2='3' />
                  </svg>
                </button>
              </>
            )}
            <Copy
              data-testid='mermaid-copy'
              theme='outline'
              size='18'
              style={{ cursor: 'pointer', flexShrink: 0 }}
              fill='var(--md-muted)'
              onClick={() => {
                void copyText(code)
                  .then(() => {
                    Message.success(t('common.copySuccess'));
                  })
                  .catch(() => {
                    Message.error(t('common.copyFailed'));
                  });
              }}
            />
          </div>
        </div>

        {svg && viewMode === 'preview' && zoomMode ? (
          <div className='tomni-mermaid-zoom-frame'>
            <PanZoomFrame svgMarkup={withResponsiveSvg(svg, 'detail')} filename='so-do' label='Sơ đồ' height={isNarrow ? 340 : 560} testId='mermaid-zoom' />
          </div>
        ) : diagramSvg && viewMode === 'preview' ? (
          <div
            data-testid='mermaid-diagram'
            aria-label='Sơ đồ Mermaid, cuộn để xem phần nằm ngoài khung'
            className='tomni-mermaid-diagram'
            data-layout={fitMode ? 'overview' : 'detail'}
            dangerouslySetInnerHTML={{ __html: diagramSvg }}
          />
        ) : shouldShowLoading ? (
          <div
            data-testid='mermaid-loading'
            style={{
              backgroundColor: 'transparent',
              padding: '20px 12px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '8px',
              color: 'var(--md-muted)',
              fontSize: '13px',
              lineHeight: '20px',
            }}
          >
            <div
              aria-hidden='true'
              className='loading'
              style={{
                width: '12px',
                height: '12px',
                borderRadius: '999px',
                border: '2px solid var(--md-border)',
                borderTopColor: 'var(--md-link, #60a5fa)',
                flexShrink: 0,
              }}
            />
            <span>{t('preview.loading')}</span>
          </div>
        ) : (
          <>
            {renderError && (
              <div className='tomni-mermaid-error' data-testid='mermaid-error' role='status'>
                <span>Chưa thể dựng sơ đồ: {renderError}</span>
              </div>
            )}
            <div className='tomni-mermaid-source'>
              <SyntaxHighlighter
                children={code}
                language='mermaid'
                style={codeTheme}
                PreTag='div'
                customStyle={{
                  margin: 0,
                  padding: 0,
                  borderRadius: 0,
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--md-text)',
                  overflowX: 'auto',
                  maxWidth: '100%',
                }}
                codeTagProps={{ style: { color: 'var(--text-primary)' } }}
              />
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export default React.memo(MermaidBlock);
