/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */
import React from 'react';
import { useTranslation } from 'react-i18next';
import useNarration from '@/renderer/hooks/system/useNarration';
import type { RichUiScene, RichUiSceneIcon } from './richUiSpec';
import { ipcBridge } from '@/common';
import { CHARACTER_CATALOG } from './characterCatalog';

type Props = { scene: RichUiScene };
export type RichUiVideoFrame = { text: string; durationSec: number };

const waitForStableFrame = async (): Promise<void> => {
  await new Promise<void>((resolve) => {
    if (typeof requestAnimationFrame !== 'function') {
      resolve();
      return;
    }
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
  // Let CSS transitions settle so the captured pixels match the target frame.
  await new Promise<void>((resolve) => window.setTimeout(resolve, 320));
};

const blockRect = (element: HTMLElement): { x: number; y: number; width: number; height: number } => {
  const box = element.getBoundingClientRect();
  return {
    x: Math.max(0, Math.round(box.left)),
    y: Math.max(0, Math.round(box.top)),
    width: Math.max(32, Math.round(box.width)),
    height: Math.max(32, Math.round(box.height)),
  };
};

/**
 * Steps a motion block through its frames while the main process captures each
 * one, then saves an MP4. The caller owns the frame state so both motion
 * renderers share this driver.
 */
export const exportRichUiVideo = async (options: {
  element: HTMLElement;
  frames: RichUiVideoFrame[];
  label: string;
  showFrame: (index: number) => Promise<void>;
}): Promise<{ saved: boolean; filePath?: string }> => {
  const { sessionId } = await ipcBridge.richUiExport.begin.invoke({ rect: blockRect(options.element) });
  const language = document.documentElement.lang || 'vi-VN';
  try {
    for (let index = 0; index < options.frames.length; index += 1) {
      await options.showFrame(index);
      await waitForStableFrame();
      await ipcBridge.richUiExport.frame.invoke({ sessionId });
    }
    return await ipcBridge.richUiExport.finish.invoke({
      sessionId,
      frames: options.frames,
      language,
      label: options.label,
    });
  } catch (error) {
    await ipcBridge.richUiExport.cancel.invoke({ sessionId }).catch((): void => undefined);
    throw error;
  }
};
type Speed = 0.5 | 1 | 1.5 | 2;

/** Curated host glyphs; model data selects a name and never supplies markup. */
const SceneIcon: React.FC<{ name: RichUiSceneIcon }> = ({ name }) => (
  <svg
    className='tomni-scene-icon'
    viewBox='0 0 24 24'
    fill='none'
    stroke='currentColor'
    strokeWidth='1.7'
    strokeLinecap='round'
    strokeLinejoin='round'
    aria-hidden='true'
  >
    {name === 'server' && (
      <>
        <rect x='3' y='4' width='18' height='6' rx='1.6' />
        <rect x='3' y='14' width='18' height='6' rx='1.6' />
        <path d='M7 7h.01M7 17h.01M12 7h5M12 17h5' />
      </>
    )}
    {name === 'database' && (
      <>
        <ellipse cx='12' cy='5.5' rx='8' ry='3' />
        <path d='M4 5.5v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6M4 11.5v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6' />
      </>
    )}
    {name === 'cloud' && <path d='M7 18h9.5a4.5 4.5 0 0 0 .4-9 6 6 0 0 0-11.6-1.2A4.1 4.1 0 0 0 7 18Z' />}
    {name === 'browser' && (
      <>
        <rect x='3' y='4' width='18' height='16' rx='2' />
        <path d='M3 9h18M6.5 6.5h.01M9.5 6.5h.01' />
      </>
    )}
    {name === 'user' && (
      <>
        <circle cx='12' cy='8' r='3.6' />
        <path d='M4.5 20a7.5 7.5 0 0 1 15 0' />
      </>
    )}
    {name === 'lock' && (
      <>
        <rect x='4.5' y='10' width='15' height='10' rx='2' />
        <path d='M8 10V7a4 4 0 0 1 8 0v3M12 14v2' />
      </>
    )}
    {name === 'api' && (
      <>
        <path d='M8 4 4 12l4 8M16 4l4 8-4 8' />
        <path d='M12 8v8' />
      </>
    )}
    {name === 'ai' && (
      <path d='m12 2 1.7 6.3L20 10l-6.3 1.7L12 18l-1.7-6.3L4 10l6.3-1.7L12 2ZM19 15l.9 2.4L22 18l-2.1.6L19 21l-.9-2.4L16 18l2.1-.6L19 15Z' />
    )}
    {name === 'code' && <path d='m9 18-6-6 6-6M15 6l6 6-6 6' />}
    {name === 'chart' && (
      <>
        <path d='M4 20V4M4 20h16' />
        <path d='M8 16v-5M12 16V8M16 16v-3' />
      </>
    )}
    {name === 'phone' && (
      <>
        <rect x='7' y='2.5' width='10' height='19' rx='2.4' />
        <path d='M10.5 18.5h3' />
      </>
    )}
    {name === 'file' && (
      <>
        <path d='M6 2.5h8l4 4V21.5H6Z' />
        <path d='M14 2.5v4h4M9 12h6M9 16h6' />
      </>
    )}
    {name === 'network' && (
      <>
        <circle cx='12' cy='5' r='2.4' />
        <circle cx='5' cy='18' r='2.4' />
        <circle cx='19' cy='18' r='2.4' />
        <path d='m10.8 7.2-4.6 8.6M13.2 7.2l4.6 8.6M7.4 18h9.2' />
      </>
    )}
    {name === 'check' && (
      <>
        <circle cx='12' cy='12' r='9' />
        <path d='m7.5 12 3 3 6-6' />
      </>
    )}
    {name === 'gear' && (
      <>
        <circle cx='12' cy='12' r='3.2' />
        <path d='M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M18.7 5.3l-2.1 2.1M7.4 16.6l-2.1 2.1' />
      </>
    )}
    {name === 'bolt' && <path d='M13 2 4.5 13.5H11l-1 8.5L18.5 10H12Z' />}
  </svg>
);

/**
 * Compute whether the scene is a single horizontal lane and calculate safe
 * positions + per-object maximum percentage widths so nodes never overlap each
 * other or clip at the stage edges, and the stage height hugs its content.
 */
const computeSceneLayout = (
  scene: RichUiScene,
  frameObjects: RichUiScene['frames'][number]['objects'],
  expanded: boolean,
  stageWidth: number | null
) => {
  let minY = 50;
  let maxY = 50;
  for (const frame of scene.frames) {
    for (const obj of frame.objects) {
      if (obj.visible === false) continue;
      if (obj.y < minY) minY = obj.y;
      if (obj.y > maxY) maxY = obj.y;
    }
  }
  const ySpread = maxY - minY;
  const hasCharacters = scene.objects.some((item) => item.kind === 'character' || !!item.characterId);
  const isCompactLane = !hasCharacters && ySpread <= 18;

  const raw = new Map(frameObjects.map((item) => [item.id, item]));
  const visibleItems = scene.objects
    .map((entity) => raw.get(entity.id))
    .filter((item): item is NonNullable<typeof item> => !!item && item.visible !== false);

  const positions = new Map(raw);
  const staggerTwoRows =
    !expanded && isCompactLane && visibleItems.length >= 4 && (stageWidth === null || stageWidth < 680);
  if (staggerTwoRows) {
    const sorted = [...visibleItems].toSorted((a, b) => a.x - b.x);
    const topCount = Math.ceil(sorted.length / 2);
    const bottomCount = sorted.length - topCount;
    sorted.forEach((item, idx) => {
      const isTop = idx % 2 === 0;
      const rowIndex = Math.floor(idx / 2);
      const rowTotal = isTop ? topCount : bottomCount;
      const x = rowTotal === 1 ? 50 : 20 + (rowIndex / (rowTotal - 1)) * 60;
      const y = isTop ? 31 : 70;
      positions.set(item.id, { ...item, x, y });
    });
  }

  const maxWidthById = new Map<string, string>();
  const positionedVisible = [...positions.values()].filter((item) => item.visible !== false);
  for (const item of positionedVisible) {
    const sameRowNeighbors = positionedVisible.filter(
      (other) => other.id !== item.id && Math.abs(other.y - item.y) < 18
    );
    let minDx = Infinity;
    for (const other of sameRowNeighbors) {
      const dx = Math.abs(other.x - item.x);
      if (dx > 1 && dx < minDx) minDx = dx;
    }
    const edgeSpace = Math.max(12, Math.min(item.x, 100 - item.x) * 2 - 2);
    const slotCap = Number.isFinite(minDx) ? Math.max(12, minDx - 2.2) : 34;
    const pct = Math.max(11, Math.min(34, slotCap, edgeSpace));
    maxWidthById.set(item.id, `${Number(pct.toFixed(1))}%`);
  }

  return { positions, maxWidthById, isCompactLane };
};

const MotionScene: React.FC<Props> = ({ scene }) => {
  const { t } = useTranslation();
  const {
    enabled: narrationEnabled,
    setEnabled: setNarrationEnabled,
    speak,
    stop: stopNarration,
    prefetch,
    status: narrationStatus,
    supported: narrationSupported,
  } = useNarration();
  const [index, setIndex] = React.useState(0);
  const [playing, setPlaying] = React.useState(false);
  const [reverse, setReverse] = React.useState(false);
  const [speed, setSpeed] = React.useState<Speed>(1);
  const [selected, setSelected] = React.useState<string | null>(null);
  const [details, setDetails] = React.useState(true);
  const [expanded, setExpanded] = React.useState(false);
  const [stageWidth, setStageWidth] = React.useState<number | null>(null);
  const stageRef = React.useRef<HTMLDivElement>(null);
  const markerId = React.useId().replace(/:/g, '');
  const count = scene.frames.length;
  const activeIndex = Math.max(0, Math.min(index, count - 1));
  const frame = scene.frames[activeIndex];
  const entities = new Map(scene.objects.map((item) => [item.id, item]));
  const chosen = selected ? entities.get(selected) : undefined;
  const narrationText = frame.narration ?? [frame.title, frame.description].filter(Boolean).join('. ');

  React.useEffect(() => {
    if (!narrationEnabled || playing) return;
    speak(narrationText);
  }, [narrationEnabled, playing, narrationText, speak]);

  React.useEffect(() => {
    if (!narrationEnabled || playing) return;
    const next = scene.frames[activeIndex + (reverse ? -1 : 1)];
    if (!next) return;
    prefetch(next.narration ?? [next.title, next.description].filter(Boolean).join('. '));
  }, [narrationEnabled, playing, activeIndex, reverse, scene.frames, prefetch]);

  React.useEffect(() => {
    const element = stageRef.current;
    if (!element) return;
    const update = (next: number) => {
      if (next > 0 && Number.isFinite(next))
        setStageWidth((old) => (old === Math.round(next) ? old : Math.round(next)));
    };
    update(element.getBoundingClientRect().width);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      if (entries[0]) update(entries[0].contentRect.width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [expanded]);

  const { positions, maxWidthById, isCompactLane } = React.useMemo(
    () => computeSceneLayout(scene, frame.objects, expanded, stageWidth),
    [scene, frame.objects, expanded, stageWidth]
  );

  React.useEffect(() => {
    if (!playing) return;
    if ((reverse && activeIndex === 0) || (!reverse && activeIndex === count - 1)) {
      setPlaying(false);
      return;
    }
    const step = reverse ? -1 : 1;
    const base = Math.round((frame.durationMs ?? 1400) / speed);
    let cancelled = false;
    let timer = 0;
    const advance = () => {
      if (cancelled) return;
      setIndex((current) => Math.max(0, Math.min(count - 1, current + step)));
    };
    if (narrationEnabled && narrationSupported) {
      const started = speak(narrationText, {
        onEnd: (reason) => {
          if (reason !== 'stopped') advance();
        },
      });
      // Voice paces the frame; the timer only releases a stalled engine.
      timer = window.setTimeout(advance, started ? Math.max(base, narrationText.length * 90) + 8_000 : base);
    } else {
      timer = window.setTimeout(advance, base);
    }
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    playing,
    reverse,
    speed,
    activeIndex,
    count,
    frame.durationMs,
    narrationEnabled,
    narrationSupported,
    narrationText,
    speak,
  ]);

  React.useEffect(() => {
    if (!playing) return;
    const stopWhenHidden = () => {
      if (document.hidden) setPlaying(false);
    };
    document.addEventListener('visibilitychange', stopWhenHidden);
    return () => document.removeEventListener('visibilitychange', stopWhenHidden);
  }, [playing]);

  React.useEffect(() => {
    if (!expanded) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setExpanded(false);
    };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [expanded]);

  const [exporting, setExporting] = React.useState(false);
  const exportLabel = t('messages.richUiExportVideo', { defaultValue: 'Xuất video' });
  const exportVideo = async () => {
    const target = stageRef.current;
    if (exporting || !target) return;
    setPlaying(false);
    stopNarration();
    setExporting(true);
    try {
      await exportRichUiVideo({
        element: target,
        label: scene.frames[0]?.title ?? 'tomni-motion',
        frames: scene.frames.map((item) => ({
          text: [item.title, item.description].filter(Boolean).join('. '),
          durationSec: Math.max(0.8, Math.min(30, (item.durationMs ?? 1400) / 1000)),
        })),
        showFrame: async (index) => {
          setIndex(Math.max(0, Math.min(count - 1, index)));
        },
      });
    } catch {
      // A hidden or minimised window cannot be captured; the button re-enables.
    } finally {
      setExporting(false);
    }
  };
  const jump = (next: number) => {
    setPlaying(false);
    stopNarration();
    setIndex(Math.max(0, Math.min(count - 1, next)));
  };
  const play = () => {
    if (playing) {
      setPlaying(false);
      stopNarration();
      return;
    }
    if ((!reverse && activeIndex === count - 1) || (reverse && activeIndex === 0)) {
      setIndex(reverse ? count - 1 : 0);
    }
    if (!narrationEnabled && narrationSupported) setNarrationEnabled(true);
    setPlaying(true);
  };

  return (
    <section
      className={`tomni-scene${expanded ? ' tomni-scene--expanded' : ''}`}
      data-testid='tomni-motion-scene'
      data-template={scene.template}
      aria-label='Mô phỏng chuyển động có điều khiển'
    >
      <div className='tomni-scene-heading' aria-live='polite'>
        <strong>{frame.title}</strong>
        <span>
          Bước {activeIndex + 1}/{count} · {scene.template}
        </span>
        {details && frame.description && <p>{frame.description}</p>}
      </div>
      <div className='tomni-scene-progress' aria-hidden='true'>
        <span style={{ width: `${((activeIndex + 1) / count) * 100}%` }} />
      </div>
      <div
        className={`tomni-scene-stage${isCompactLane ? ' tomni-scene-stage--compact' : ''}`}
        ref={stageRef}
        data-testid='tomni-scene-stage'
        role='group'
        aria-label={'Cảnh ' + frame.title}
      >
        <svg className='tomni-scene-lines' aria-hidden='true' viewBox='0 0 100 100' preserveAspectRatio='none'>
          <defs>
            <marker
              id={`${markerId}-arrow`}
              viewBox='0 0 10 10'
              refX='8'
              refY='5'
              markerWidth='4'
              markerHeight='4'
              orient='auto-start-reverse'
            >
              <path d='M 0 1.5 L 8 5 L 0 8.5 z' fill='currentColor' />
            </marker>
          </defs>
          {scene.connections.map((line, i) => {
            const from = positions.get(line.from);
            const to = positions.get(line.to);
            if (!from || !to || from.visible === false || to.visible === false) return null;
            const isActive = line.activeIn?.includes(activeIndex) ?? false;
            return (
              <g key={i}>
                <line
                  x1={from.x}
                  y1={from.y}
                  x2={to.x}
                  y2={to.y}
                  className={isActive ? 'tomni-scene-line tomni-scene-line--active' : 'tomni-scene-line'}
                  stroke='currentColor'
                  strokeWidth={isActive ? 0.95 : 0.45}
                  opacity={isActive ? 0.95 : 0.35}
                  strokeDasharray={isActive ? '2.2 1.4' : '1.2 1.4'}
                  markerEnd={`url(#${markerId}-arrow)`}
                />
                {isActive && (
                  <circle className='tomni-scene-packet' r='0.9'>
                    <animateMotion
                      dur={`${1.35 / speed}s`}
                      repeatCount='indefinite'
                      path={`M ${from.x} ${from.y} L ${to.x} ${to.y}`}
                    />
                  </circle>
                )}
              </g>
            );
          })}
        </svg>
        {scene.objects.map((entity, order) => {
          const position = positions.get(entity.id);
          const visible = !!position && position.visible !== false;
          const character = entity.characterId ? CHARACTER_CATALOG[entity.characterId] : undefined;
          const maxWidth = maxWidthById.get(entity.id);
          return (
            <button
              type='button'
              key={entity.id}
              data-scene-object={entity.id}
              data-visible={String(visible)}
              data-icon={entity.icon ?? undefined}
              className={`tomni-scene-object tomni-scene-object--${entity.kind}${position?.highlight ? ' is-highlighted' : ''}`}
              disabled={!visible}
              title={entity.label}
              aria-label={character ? `${character.name}: ${entity.label}` : entity.label}
              aria-pressed={selected === entity.id}
              onClick={() => {
                setSelected(entity.id);
                setPlaying(false);
              }}
              style={{
                left: `${position?.x ?? 50}%`,
                top: `${position?.y ?? 50}%`,
                ...(maxWidth ? { maxWidth } : {}),
                ...({ '--scene-order': order } as React.CSSProperties),
                opacity: visible ? 1 : 0,
                transform: `translate(-50%, -50%) scale(${position?.scale ?? 1})`,
              }}
            >
              {character && (
                <span className='tomni-scene-actor' aria-hidden='true'>
                  {entity.characterId === 'tomi-robot' ? '🤖' : entity.characterId === 'mia-guide' ? '🧑‍🏫' : '🧑‍💻'}
                </span>
              )}
              {!character && entity.icon && (
                <span className='tomni-scene-glyph'>
                  <SceneIcon name={entity.icon} />
                </span>
              )}
              <span className='tomni-scene-object-label'>{entity.label}</span>
              {character && <small>{position?.action ?? 'idle'}</small>}
            </button>
          );
        })}
      </div>
      {chosen && (
        <div className='tomni-scene-inspect' role='status'>
          <strong>{chosen.label}</strong>
          <span>
            {chosen.description ?? (chosen.characterId ? CHARACTER_CATALOG[chosen.characterId].role : chosen.kind)}
          </span>
          <button type='button' onClick={() => setSelected(null)} aria-label='Đóng thông tin'>
            ×
          </button>
        </div>
      )}
      <div className='tomni-scene-player'>
        <div className='tomni-scene-player-buttons'>
          <button type='button' onClick={() => jump(0)} disabled={activeIndex === 0} aria-label='Về đầu'>
            ⏮
          </button>
          <button
            type='button'
            onClick={() => jump(activeIndex - 1)}
            disabled={activeIndex === 0}
            aria-label='Bước trước'
          >
            ‹
          </button>
          <button type='button' onClick={play} aria-label={playing ? 'Tạm dừng' : 'Phát'}>
            {playing ? 'Ⅱ' : '▶'}
          </button>
          <button
            type='button'
            onClick={() => jump(activeIndex + 1)}
            disabled={activeIndex === count - 1}
            aria-label='Bước tiếp'
          >
            ›
          </button>
          <button
            type='button'
            onClick={() => jump(count - 1)}
            disabled={activeIndex === count - 1}
            aria-label='Đến cuối'
          >
            ⏭
          </button>
        </div>
        <input
          type='range'
          aria-label='Tua chuyển động'
          min={0}
          max={count - 1}
          value={activeIndex}
          onChange={(event) => jump(Number(event.target.value))}
        />
        <label>
          Tốc độ{' '}
          <select
            value={speed}
            aria-label='Tốc độ chuyển động'
            onChange={(event) => setSpeed(Number(event.target.value) as Speed)}
          >
            <option value={0.5}>0.5×</option>
            <option value={1}>1×</option>
            <option value={1.5}>1.5×</option>
            <option value={2}>2×</option>
          </select>
        </label>
        <label>
          <input
            type='checkbox'
            checked={reverse}
            onChange={(event) => {
              setReverse(event.target.checked);
              setPlaying(false);
            }}
          />{' '}
          Ngược
        </label>
        <label>
          <input type='checkbox' checked={details} onChange={(event) => setDetails(event.target.checked)} /> Giải thích
        </label>
        <button
          type='button'
          aria-pressed={narrationEnabled}
          disabled={!narrationSupported}
          title={
            narrationSupported
              ? undefined
              : t('messages.richUiNarrationUnavailable', { defaultValue: 'Thiết bị chưa hỗ trợ giọng đọc.' })
          }
          aria-label={narrationEnabled ? 'Tắt giọng đọc' : 'Bật giọng đọc'}
          onClick={() => setNarrationEnabled(!narrationEnabled)}
        >
          {narrationEnabled ? 'Tắt giọng đọc' : 'Bật giọng đọc'}
        </button>
        {narrationEnabled && (
          <button type='button' aria-label='Đọc lại bước này' onClick={() => speak(narrationText, { force: true })}>
            {t('messages.richUiNarrationReplay', { defaultValue: 'Đọc lại' })}
          </button>
        )}
        {narrationStatus === 'speaking' && (
          <span className='tomni-scene-narrating' role='status'>
            {t('messages.richUiNarrating', { defaultValue: 'Đang đọc…' })}
          </span>
        )}
        <button type='button' onClick={exportVideo} disabled={exporting} aria-label={exportLabel}>
          {exporting ? t('messages.richUiExporting', { defaultValue: 'Đang xuất…' }) : exportLabel}
        </button>{' '}
        <button
          type='button'
          aria-label={expanded ? 'Thu nhỏ mô phỏng' : 'Mở rộng mô phỏng'}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? 'Thu nhỏ' : 'Mở rộng'}
        </button>
      </div>
      <p className='tomni-motion-accessible-summary' role='status'>
        {frame.title}. {frame.description ?? ''}.{' '}
        {frame.objects
          .filter((item) => item.visible !== false)
          .map((item) => entities.get(item.id)?.label ?? '')
          .join(', ')}
      </p>
    </section>
  );
};

export default MotionScene;
