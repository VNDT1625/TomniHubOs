/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */
import React, { useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkBreaks from 'remark-breaks';
import { useTranslation } from 'react-i18next';
import {
  parseRichUiSpec,
  richUiNarrationText,
  type RichUiPart,
  type RichUiLessonSlide,
  type RichUiFeatureIcon,
} from './richUiSpec';
import useNarration from '@/renderer/hooks/system/useNarration';
import { ipcBridge } from '@/common';
import ImageGallery from './ImageGallery';
import RichUiErrorBoundary from './RichUiErrorBoundary';
import MotionExplainer from './MotionExplainer';
import MotionScene from './MotionScene';
import Scene3D from './scene3d/Scene3D';
import SceneEditor from './scene3d/SceneEditor';
import PracticeBlock from './PracticeBlock';
import InteractiveBlock from './InteractiveBlock';
import { PackageChatWidget } from './PackageChatWidget';
import { FormBlock } from './FormBlock';
import { SystemSnapshotBlock } from './SystemSnapshotBlock';
import ChartBlock from '../ChartBlock';
import KnowledgeExperience from './KnowledgeExperience';
import { FloorPlan, ProjectileMicrosim, VisualDiagram } from './VisualExplanation';
import {
  presentationRegistry,
  projectAdaptiveContent,
  selectAutomaticPresentation,
  supportedAdaptiveViews,
  type AdaptiveSource,
  type AdaptiveView,
} from './adaptivePresentation';

type LessonAnswer = { selected?: number; text?: string; submitted?: boolean; revealed?: boolean };

/** Markdown is display-only here: links and images cannot fetch content or navigate. */
const LessonCopy: React.FC<{ content: string }> = ({ content }) => (
  <div className='tomni-rich-ui-lesson-copy'>
    <ReactMarkdown
      remarkPlugins={[remarkGfm, remarkBreaks]}
      components={{
        a: ({ children }) => <span>{children}</span>,
        img: () => null,
      }}
    >
      {content}
    </ReactMarkdown>
  </div>
);

const RichUiLesson: React.FC<{ slides: readonly RichUiLessonSlide[] }> = ({ slides }) => {
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<number, LessonAnswer>>({});
  const slide = slides[index];
  const answer = answers[index] ?? {};
  const patchAnswer = (patch: Partial<LessonAnswer>) =>
    setAnswers((prev) => ({ ...prev, [index]: { ...prev[index], ...patch } }));
  const hasOptions = !!slide.options;
  const hasInput = slide.allowTextAnswer === true;
  const submitted = answer.submitted === true;
  const correct = submitted && hasOptions && answer.selected === slide.correctIndex;
  const hasQuiz = hasOptions || hasInput;

  return (
    <section className='tomni-rich-ui-lesson' data-testid='rich-ui-lesson' aria-label='Bài học tương tác'>
      <div className='tomni-rich-ui-lesson-progress'>
        Bước {index + 1} / {slides.length}
      </div>
      <div className='tomni-rich-ui-lesson-slide' key={index} aria-live='polite'>
        <strong>{slide.title}</strong>
        <LessonCopy content={slide.body} />
        {slide.question && (
          <div className='tomni-rich-ui-lesson-question'>
            <LessonCopy content={slide.question} />
          </div>
        )}
        {hasOptions && (
          <div className='tomni-rich-ui-lesson-options' role='group' aria-label='Chọn một đáp án'>
            {slide.options!.map((option, optionIndex) => (
              <label className='tomni-rich-ui-lesson-option' key={optionIndex}>
                <input
                  type='radio'
                  name={`lesson-answer-${index}`}
                  checked={answer.selected === optionIndex}
                  disabled={submitted}
                  onChange={() => patchAnswer({ selected: optionIndex })}
                />
                <span className='tomni-rich-ui-lesson-option-marker'>{String.fromCharCode(65 + optionIndex)}.</span>
                <span>{option}</span>
              </label>
            ))}
          </div>
        )}
        {hasInput && (
          <label className='tomni-rich-ui-lesson-input-label'>
            Câu trả lời của bạn
            <textarea
              rows={3}
              maxLength={1500}
              value={answer.text ?? ''}
              disabled={submitted}
              placeholder='Nhập câu trả lời tại đây…'
              onChange={(event) => patchAnswer({ text: event.target.value })}
            />
          </label>
        )}
        {hasQuiz && !submitted && (
          <button
            type='button'
            className='tomni-rich-ui-lesson-submit'
            disabled={hasOptions ? answer.selected === undefined : !answer.text?.trim()}
            onClick={() => patchAnswer({ submitted: true, revealed: true })}
          >
            {hasOptions ? 'Kiểm tra đáp án' : 'Gửi câu trả lời'}
          </button>
        )}
        {submitted && (
          <div className='tomni-rich-ui-lesson-feedback' role='status'>
            {hasOptions
              ? correct
                ? 'Chính xác!'
                : 'Chưa đúng. Hãy xem phần giải thích.'
              : 'Đã ghi nhận câu trả lời. Hãy tự đối chiếu với phần gợi ý bên dưới.'}
            <button type='button' onClick={() => setAnswers((prev) => ({ ...prev, [index]: {} }))}>
              Trả lời lại
            </button>
          </div>
        )}
        {slide.reveal && (
          <div className='tomni-rich-ui-lesson-reveal'>
            {answer.revealed || submitted ? (
              <div role='status'>
                <LessonCopy content={slide.reveal} />
              </div>
            ) : (
              <button type='button' onClick={() => patchAnswer({ revealed: true })}>
                Hiện giải thích / đáp án
              </button>
            )}
          </div>
        )}
      </div>
      <div className='tomni-rich-ui-lesson-actions'>
        <button type='button' disabled={index === 0} onClick={() => setIndex((v) => v - 1)}>
          Quay lại
        </button>
        <button type='button' disabled={index === slides.length - 1} onClick={() => setIndex((v) => v + 1)}>
          Tiếp theo
        </button>
      </div>
    </section>
  );
};

/** Curated vector glyphs: model data can select a name, never provide SVG/HTML. */
const FeatureIcon: React.FC<{ name?: RichUiFeatureIcon }> = ({ name }) => {
  const icon = name ?? 'list-tree';
  return (
    <svg
      className='tomni-rich-ui-feature-icon'
      viewBox='0 0 24 24'
      fill='none'
      stroke='currentColor'
      strokeWidth='1.8'
      strokeLinecap='round'
      strokeLinejoin='round'
      aria-hidden='true'
    >
      {icon === 'workflow' && (
        <>
          <rect x='2.5' y='2.5' width='7' height='7' rx='1.5' />
          <rect x='14.5' y='14.5' width='7' height='7' rx='1.5' />
          <path d='M6 9.5v5.5a3 3 0 0 0 3 3h5.5' />
        </>
      )}
      {icon === 'list-tree' && (
        <>
          <path d='M4 4v7h4M4 11v7h4M10 5h11M10 11h9M10 18h11' />
          <path d='m2.5 3.5 1.5 1.5 2-2M2.5 17.5 4 19l2-2' />
        </>
      )}
      {icon === 'book' && (
        <>
          <path d='M12 6c-3.3-2-6.4-2.2-9-1.4V19c3.1-.7 6-.4 9 1.5 3-1.9 5.9-2.2 9-1.5V4.6C18.4 3.8 15.3 4 12 6Z' />
          <path d='M12 6v14.5' />
        </>
      )}
      {icon === 'monitor' && (
        <>
          <rect x='3' y='4' width='18' height='14' rx='2' />
          <path d='M8 21h8M12 18v3m-5-11 3 3 7-7' />
        </>
      )}
      {icon === 'check' && (
        <>
          <circle cx='12' cy='12' r='9' />
          <path d='m7.5 12 3 3 6-6' />
        </>
      )}
      {icon === 'sparkles' && (
        <>
          <path d='m12 2 1.7 6.3L20 10l-6.3 1.7L12 18l-1.7-6.3L4 10l6.3-1.7L12 2ZM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16Z' />
        </>
      )}
    </svg>
  );
};

const FeatureCopy: React.FC<{ content: string }> = ({ content }) => (
  <div className='tomni-rich-ui-feature-copy'>
    <ReactMarkdown
      remarkPlugins={[remarkGfm, remarkBreaks]}
      components={{
        a: ({ children }) => <span>{children}</span>,
        img: () => null,
      }}
    >
      {content}
    </ReactMarkdown>
  </div>
);

const RichUiTabs: React.FC<{ tabs: readonly { label: string; body: string }[] }> = ({ tabs }) => {
  const [selected, setSelected] = useState(0);
  const id = React.useId();
  return (
    <div className='tomni-rich-ui-tabs' data-testid='rich-ui-tabs'>
      <div className='tomni-rich-ui-tablist' role='tablist' aria-label='Các phần nội dung'>
        {tabs.map((tab, index) => (
          <button
            type='button'
            role='tab'
            key={index}
            id={`${id}-tab-${index}`}
            aria-selected={index === selected}
            aria-controls={`${id}-panel-${index}`}
            tabIndex={index === selected ? 0 : -1}
            onClick={() => setSelected(index)}
            onKeyDown={(event) => {
              if (
                event.key !== 'ArrowLeft' &&
                event.key !== 'ArrowRight' &&
                event.key !== 'Home' &&
                event.key !== 'End'
              )
                return;
              event.preventDefault();
              const next =
                event.key === 'Home'
                  ? 0
                  : event.key === 'End'
                    ? tabs.length - 1
                    : (selected + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
              setSelected(next);
              event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <div
        role='tabpanel'
        id={`${id}-panel-${selected}`}
        aria-labelledby={`${id}-tab-${selected}`}
        className='tomni-rich-ui-tabpanel'
      >
        <FeatureCopy content={tabs[selected].body} />
      </div>
    </div>
  );
};

/**
 * One validated dataset can be viewed in different layouts without asking the
 * agent to rewrite it. ResizeObserver measures the actual agent tile, not the
 * browser window, and the Auto mode never invents or drops content.
 */
export const AdaptivePresentation: React.FC<{ block: AdaptiveSource }> = ({ block }) => {
  const dataset = useMemo(() => projectAdaptiveContent(block), [block]);
  const [mode, setMode] = useState<AdaptiveView>('auto');
  const [width, setWidth] = useState<number | null>(null);
  const root = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const element = root.current;
    if (!element) return;
    const update = (next: number) => {
      if (next > 0 && Number.isFinite(next)) setWidth((old) => (old === Math.round(next) ? old : Math.round(next)));
    };
    update(element.getBoundingClientRect().width);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      if (entries[0]) update(entries[0].contentRect.width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const selected = mode === 'auto' ? selectAutomaticPresentation(dataset.sourceType, width) : mode;
  const views = supportedAdaptiveViews(dataset.sourceType);
  return (
    <div
      className='tomni-adaptive'
      data-testid='tomni-adaptive'
      data-view={selected}
      data-mode={mode}
      ref={root}
      aria-label={`Bố cục ${presentationRegistry[dataset.sourceType].label}`}
    >
      <div className='tomni-adaptive-toolbar'>
        <label className='tomni-adaptive-label'>
          Kiểu xem
          <select
            aria-label='Kiểu hiển thị'
            value={mode}
            onChange={(event) => setMode(event.target.value as AdaptiveView)}
          >
            {views.map((view) => (
              <option key={view} value={view}>
                {view === 'auto'
                  ? 'Tự động'
                  : view === 'editorial'
                    ? 'Danh sách'
                    : view === 'cards'
                      ? 'Thẻ'
                      : view === 'table'
                        ? 'Bảng'
                        : 'Đọc'}
              </option>
            ))}
          </select>
        </label>
        {mode === 'auto' && (
          <span className='tomni-adaptive-current' aria-live='polite'>
            {selected === 'editorial'
              ? 'Danh sách'
              : selected === 'cards'
                ? 'Thẻ'
                : selected === 'table'
                  ? 'Bảng'
                  : 'Đọc'}
          </span>
        )}
      </div>
      {selected === 'editorial' && block.type === 'feature-list' && (
        <ol className='tomni-rich-ui-features' data-testid='rich-ui-feature-list'>
          {block.items.map((item, index) => (
            <li className='tomni-rich-ui-feature' key={index}>
              <span className='tomni-rich-ui-feature-symbol'>
                <FeatureIcon name={item.icon} />
              </span>
              <div className='tomni-rich-ui-feature-main'>
                <div className='tomni-rich-ui-feature-heading'>
                  <strong>
                    {index + 1}. {item.title}
                  </strong>
                  {item.badge && (
                    <span
                      className={`tomni-rich-ui-feature-badge tomni-rich-ui-feature-badge--${item.tone ?? 'neutral'}`}
                    >
                      {item.badge}
                    </span>
                  )}
                </div>
                <FeatureCopy content={item.description} />
              </div>
            </li>
          ))}
        </ol>
      )}
      {selected === 'table' && (
        <div className='tomni-rich-ui-table-scroll' data-testid='tomni-adaptive-table' role='region' tabIndex={0} aria-label='Scrollable data table'>
          <table className='tomni-rich-ui-table'>
            <thead>
              <tr>
                {dataset.columns.map((column, index) => (
                  <th scope='col' key={index}>
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {dataset.rows.map((row, index) => (
                <tr key={index} data-tone={row.tone ?? 'neutral'}>
                  <th scope='row'>{row.title}</th>
                  {row.fields.map((field, fieldIndex) => (
                    <td key={fieldIndex}>
                      <FeatureCopy content={field.value} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {selected === 'cards' && (
        <div className='tomni-rich-ui-grid tomni-rich-ui-cards' data-testid='tomni-adaptive-cards'>
          {dataset.rows.map((row, index) => (
            <article className={`tomni-rich-ui-tile tomni-rich-ui-tone-${row.tone ?? 'neutral'}`} key={index}>
              <strong>{row.title}</strong>
              <dl className='tomni-adaptive-fields'>
                {row.fields
                  .filter((field) => field.value)
                  .map((field, fieldIndex) => (
                    <div key={fieldIndex}>
                      <dt>{field.label}</dt>
                      <dd>
                        <FeatureCopy content={field.value} />
                      </dd>
                    </div>
                  ))}
              </dl>
            </article>
          ))}
        </div>
      )}
      {selected === 'read' && (
        <div className='tomni-adaptive-reading' data-testid='tomni-adaptive-read'>
          {dataset.rows.map((row, index) => (
            <section className='tomni-adaptive-reading-item' data-tone={row.tone ?? 'neutral'} key={index}>
              <strong>{row.title}</strong>
              <dl className='tomni-adaptive-fields'>
                {row.fields
                  .filter((field) => field.value)
                  .map((field, fieldIndex) => (
                    <div key={fieldIndex}>
                      <dt>{field.label}</dt>
                      <dd>
                        <FeatureCopy content={field.value} />
                      </dd>
                    </div>
                  ))}
              </dl>
            </section>
          ))}
        </div>
      )}
    </div>
  );
};

const RichUiPartView: React.FC<{ block: RichUiPart }> = ({ block }) => {
  switch (block.type) {
    case 'metrics':
      return (
        <div className='tomni-rich-ui-grid tomni-rich-ui-metrics'>
          {block.items.map((item, index) => (
            <div className={`tomni-rich-ui-tile tomni-rich-ui-tone-${item.tone ?? 'neutral'}`} key={index}>
              <div className='tomni-rich-ui-muted'>{item.label}</div>
              <div className='tomni-rich-ui-value' title={item.value}>
                {item.value}
              </div>
              {item.detail && <div className='tomni-rich-ui-muted'>{item.detail}</div>}
            </div>
          ))}
        </div>
      );
    case 'flow':
      return (
        <ol className='tomni-rich-ui-flow'>
          {block.steps.map((step, index) => (
            <li className='tomni-rich-ui-flow-step' key={index}>
              <div className='tomni-rich-ui-flow-node'>
                <strong>{step.title}</strong>
                {step.description && <span className='tomni-rich-ui-muted'>{step.description}</span>}
                {step.parallel && (
                  <ul className='tomni-rich-ui-parallel'>
                    {step.parallel.map((label, childIndex) => (
                      <li key={childIndex}>{label}</li>
                    ))}
                  </ul>
                )}
              </div>
            </li>
          ))}
        </ol>
      );
    case 'callouts':
      return (
        <div className='tomni-rich-ui-callouts' data-testid='rich-ui-callouts'>
          {block.items.map((item, index) => (
            <aside className={`tomni-rich-ui-callout tomni-rich-ui-tone-${item.tone ?? 'neutral'}`} key={index}>
              <strong>{item.title}</strong>
              <FeatureCopy content={item.body} />
            </aside>
          ))}
        </div>
      );
    case 'timeline':
      return (
        <ol className='tomni-rich-ui-timeline' data-testid='rich-ui-timeline'>
          {block.items.map((item, index) => (
            <li className={`tomni-rich-ui-timeline-entry tomni-rich-ui-tone-${item.tone ?? 'neutral'}`} key={index}>
              {item.when && <time className='tomni-rich-ui-timeline-when'>{item.when}</time>}
              <strong>{item.title}</strong>
              <FeatureCopy content={item.description} />
            </li>
          ))}
        </ol>
      );
    case 'accordion':
      return (
        <div className='tomni-rich-ui-accordion' data-testid='rich-ui-accordion'>
          {block.items.map((item, index) => (
            <details key={index}>
              <summary>{item.title}</summary>
              <FeatureCopy content={item.body} />
            </details>
          ))}
        </div>
      );
    case 'tabs':
      return <RichUiTabs tabs={block.tabs} />;
    case 'motion':
      return <MotionExplainer tokens={block.tokens} frames={block.frames} />;
    case 'motion-scene':
      return <MotionScene scene={block} />;
    case 'scene3d':
      return 'engine' in block ? <SceneEditor spec={block.spec} /> : <Scene3D scene={block} />;
    case 'diagram':
      return <VisualDiagram diagram={block} />;
    case 'floor-plan':
      return <FloorPlan plan={block} />;
            case 'text':
      return <FeatureCopy content={block.text} />;
                case 'chart':
      return <ChartBlock source={JSON.stringify(block.spec)}/>;
        case 'system-snapshot':
      return <SystemSnapshotBlock/>;
    case 'form':
      return <FormBlock key={JSON.stringify(block.spec)} spec={block.spec}/>;
    case 'package-widget':
      return <PackageChatWidget widgetKey={block.key} data={block.data} fallbackText={block.fallbackText}/>;
    case 'layout':
      return <section className='tomni-rich-ui-layout' data-direction={block.direction} aria-label={block.title}>
        {block.title && <strong>{block.title}</strong>}
        <div className='tomni-rich-ui-layout-content'>{block.children.map((child,index)=><div key={index} className='tomni-rich-ui-layout-cell' style={{minWidth:0,overflowWrap:'anywhere'}}><RichUiErrorBoundary key={JSON.stringify(child)} fallback={<p role='status'>This panel could not be displayed.</p>}><RichUiPartView block={child}/></RichUiErrorBoundary></div>)}</div>
      </section>;
    case 'interactive':
      return <InteractiveBlock key={JSON.stringify(block.spec)} spec={block.spec} />;
    case 'microsim':
      return <ProjectileMicrosim simulation={block} />;
    case 'knowledge':
      return <KnowledgeExperience knowledge={block} />;
    case 'feature-list':
      return <AdaptivePresentation block={block} />;
    case 'cards':
      return <AdaptivePresentation block={block} />;
    case 'lesson':
      return <RichUiLesson slides={block.slides} />;
    case 'gallery':
      return <ImageGallery images={block.images} targetCount={block.targetCount} />;
    case 'table':
      return <AdaptivePresentation block={block} />;
    case 'practice':
      return <PracticeBlock practice={block} />;
  }
};

const EXPORT_STYLE_LIMIT = 500_000;

/** Collects the app's own CSS so the exported file renders without the app. */
const collectExportStyles = (): string => {
  const chunks: string[] = [];
  let total = 0;
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      // Cross-origin sheets cannot be read; export still works without them.
      continue;
    }
    for (const rule of Array.from(rules)) {
      if (total > EXPORT_STYLE_LIMIT) return chunks.join('\n');
      chunks.push(rule.cssText);
      total += rule.cssText.length;
    }
  }
  return chunks.join('\n');
};

/** Serialises the rendered block into inert, self-contained HTML. */
const buildExportHtml = (element: HTMLElement, title: string): string => {
  const clone = element.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('[data-export-ignore], button, input, select, textarea').forEach((node) => node.remove());
  const canvasSources = Array.from(element.querySelectorAll('canvas'));
  clone.querySelectorAll('canvas').forEach((node, index) => {
    const source = canvasSources[index];
    if (!source) return;
    const image = document.createElement('img');
    try {
      image.src = source.toDataURL('image/png');
    } catch {
      return;
    }
    image.alt = source.getAttribute('aria-label') ?? '';
    image.style.display = 'block';
    image.style.width = '100%';
    image.style.height = '100%';
    node.replaceWith(image);
  });
  clone.querySelectorAll('details').forEach((node) => node.setAttribute('open', ''));
  const base =
    'body{margin:0;padding:32px;background:#0e1116;color:#e7e9ee;font-family:system-ui,-apple-system,"Segoe UI",sans-serif}';
  const safeTitle = title.replace(/[<>&]/gu, '');
  return `<!doctype html>
<html lang="${document.documentElement.lang || 'vi-VN'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${safeTitle}</title>
<style>${base}
${collectExportStyles()}</style>
</head>
<body>${clone.outerHTML}</body>
</html>`;
};

/** Saves the block as one portable HTML file through the native Save dialog. */
const RichUiExportControl: React.FC<{ getElement: () => HTMLElement | null; title: string }> = ({
  getElement,
  title,
}) => {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const label = t('messages.richUiExportHtml', { defaultValue: 'Xuất HTML' });
  const save = async () => {
    const element = getElement();
    if (!element || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      await ipcBridge.richUiExport.saveHtml.invoke({ html: buildExportHtml(element, title), label: title });
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className='tomni-rich-ui-narration' data-export-ignore='true'>
      <button type='button' onClick={save} disabled={busy} aria-label={label}>
        {busy ? t('messages.richUiExporting', { defaultValue: 'Đang xuất…' }) : label}
      </button>
      {failed && <span role='status'>{t('messages.richUiExportFailed', { defaultValue: 'Không thể xuất tệp.' })}</span>}
    </div>
  );
};
/** One block-level narration control. It speaks only on explicit request and
 * shares the page-wide speaker, so two blocks never talk over each other. */
const RichUiNarrationControl: React.FC<{ text: string }> = ({ text }) => {
  const { t } = useTranslation();
  const { speak, stop, status, supported } = useNarration();
  if (!text.trim() || !supported) return null;
  const speaking = status === 'speaking';
  return (
    <div className='tomni-rich-ui-narration'>
      {speaking ? (
        <button
          type='button'
          onClick={stop}
          aria-label={t('messages.richUiStopNarrating', { defaultValue: 'Dừng đọc' })}
        >
          {t('messages.richUiStopNarrating', { defaultValue: 'Dừng đọc' })}
        </button>
      ) : (
        <button
          type='button'
          onClick={() => speak(text, { force: true })}
          aria-label={t('messages.richUiNarrate', { defaultValue: 'Đọc nội dung' })}
        >
          {t('messages.richUiNarrate', { defaultValue: 'Đọc nội dung' })}
        </button>
      )}
      {speaking && <span role='status'>{t('messages.richUiNarrating', { defaultValue: 'Đang đọc…' })}</span>}
    </div>
  );
};

/**
 * Render a curated assistant-facing UI. AI output is strictly data, never JS, HTML,
 * event handlers or capability grants. Invalid/unsupported payloads stay readable.
 */
const RichUiBlock: React.FC<{ source: string }> = ({ source }) => {
  const { t } = useTranslation();
  const parsed = useMemo(() => parseRichUiSpec(source), [source]);
  const sectionRef = React.useRef<HTMLElement>(null);
  if (parsed.ok === false) {
    return (
      <div className='tomni-rich-ui tomni-rich-ui-fallback' data-testid='rich-ui-fallback' role='status'>
        <div>
          {t('messages.richUiUnavailable', {
            defaultValue: 'Không thể hiển thị giao diện; đang hiển thị nội dung văn bản.',
          })}
        </div>
        <pre>{parsed.fallbackText}</pre>
      </div>
    );
  }
  const { spec } = parsed;
  const editorialList = spec.blocks.every((part) => part.type === 'feature-list');
  return (
    <section
      className={`tomni-rich-ui${editorialList ? ' tomni-rich-ui--feature-list' : ''}`}
      ref={sectionRef}
      aria-label={spec.title}
      data-testid='rich-ui-block'
    >
      <header className='tomni-rich-ui-header'>
        <strong>{spec.title}</strong>
        {spec.description && <p className='tomni-rich-ui-muted'>{spec.description}</p>}
        <RichUiExportControl getElement={() => sectionRef.current} title={spec.title} />
      </header>
      <div className='tomni-rich-ui-body'>
        {spec.blocks.map((block, index) => {
          const narration = richUiNarrationText(block);
          return (
                        <RichUiErrorBoundary key={index+':'+JSON.stringify(block)} fallback={
              <div className='tomni-rich-ui-fallback' role='status' data-testid='rich-ui-part-fallback'>
                <p>{t('messages.richUiUnavailable',{defaultValue:'Không thể hiển thị giao diện; đang hiển thị nội dung văn bản.'})}</p>
                <p>{spec.fallbackText}</p>
              </div>
            }>
              <RichUiPartView block={block} />
              {narration && <RichUiNarrationControl text={narration} />}
            </RichUiErrorBoundary>
          );
        })}
      </div>
      <details className='tomni-rich-ui-details'>
        <summary>{t('messages.richUiTextVersion', { defaultValue: 'Xem bản văn bản' })}</summary>
        <p>{spec.fallbackText}</p>
      </details>
    </section>
  );
};

export default RichUiBlock;
