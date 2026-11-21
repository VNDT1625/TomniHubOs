/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */
import React from 'react';
import { useTranslation } from 'react-i18next';
import useNarration from '@/renderer/hooks/system/useNarration';
import type { RichUiMotionFrame, RichUiMotionToken } from './richUiSpec';
import { exportRichUiVideo } from './MotionScene';

type Props = {
  tokens: readonly RichUiMotionToken[];
  frames: readonly RichUiMotionFrame[];
};

const FRAME_MS = 1650;

/** Native motion without an HTML sandbox. The host controls every coordinate,
 * frame and transition; model data is text and allowlisted token identities only.
 * Stable keyed tokens animate position as CSS left changes between frames.
 */
const MotionExplainer: React.FC<Props> = ({ tokens, frames }) => {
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
  const frameIndex = Math.min(index, frames.length - 1);
  const frame = frames[frameIndex];
  const slotCount = frame.slots.length;
  const tokensById = React.useMemo(() => new Map(tokens.map((token) => [token.id, token])), [tokens]);
  const narrationText = frame.narration ?? [frame.title, frame.description].filter(Boolean).join('. ');

  React.useEffect(() => {
    if (!narrationEnabled || playing) return;
    speak(narrationText);
  }, [narrationEnabled, playing, narrationText, speak]);

  React.useEffect(() => {
    if (!narrationEnabled || playing) return;
    const next = frames[frameIndex + 1];
    if (!next) return;
    prefetch(next.narration ?? [next.title, next.description].filter(Boolean).join('. '));
  }, [narrationEnabled, playing, frameIndex, frames, prefetch]);

  React.useEffect(() => {
    if (!playing) return;
    if (frameIndex >= frames.length - 1) {
      setPlaying(false);
      return;
    }
    let cancelled = false;
    let timer = 0;
    const advance = () => {
      if (!cancelled) setIndex((current) => Math.min(current + 1, frames.length - 1));
    };
    if (narrationEnabled && narrationSupported) {
      const started = speak(narrationText, {
        onEnd: (reason) => {
          if (reason !== 'stopped') advance();
        },
      });
      // Voice paces the frame; the timer only releases a stalled engine.
      timer = window.setTimeout(advance, started ? Math.max(FRAME_MS, narrationText.length * 90) + 8_000 : FRAME_MS);
    } else {
      timer = window.setTimeout(advance, FRAME_MS);
    }
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [playing, frameIndex, frames.length, narrationEnabled, narrationSupported, narrationText, speak]);

  React.useEffect(() => {
    if (!playing) return;
    const onVisibility = () => {
      if (document.hidden) setPlaying(false);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [playing]);

  const trackRef = React.useRef<HTMLDivElement>(null);
  const [exporting, setExporting] = React.useState(false);
  const exportLabel = t('messages.richUiExportVideo', { defaultValue: 'Xuất video' });
  const exportVideo = async () => {
    const target = trackRef.current;
    if (exporting || !target) return;
    setPlaying(false);
    stopNarration();
    setExporting(true);
    try {
      await exportRichUiVideo({
        element: target,
        label: frames[0]?.title ?? 'tomni-motion',
        frames: frames.map((item) => ({
          text: [item.title, item.description].filter(Boolean).join('. '),
          durationSec: Math.max(0.8, Math.min(30, FRAME_MS / 1000)),
        })),
        showFrame: async (index) => {
          setIndex(Math.max(0, Math.min(frames.length - 1, index)));
        },
      });
    } catch {
      // A hidden or minimised window cannot be captured; the button re-enables.
    } finally {
      setExporting(false);
    }
  };
  const moveTo = (next: number) => {
    setPlaying(false);
    stopNarration();
    setIndex(Math.min(Math.max(next, 0), frames.length - 1));
  };
  const togglePlayback = () => {
    if (playing) {
      setPlaying(false);
      stopNarration();
      return;
    }
    if (frameIndex >= frames.length - 1) setIndex(0);
    if (!narrationEnabled && narrationSupported) setNarrationEnabled(true);
    setPlaying(true);
  };
  const tokenPosition = (id: string): number => {
    const current = frame.slots.indexOf(id);
    if (current !== -1) return current;
    // Keep invisible token nodes at their last known location, enabling stable
    // entry/exit without unmounting or exposing hidden text to screen readers.
    for (let step = frameIndex - 1; step >= 0; step -= 1) {
      const previous = frames[step].slots.indexOf(id);
      if (previous !== -1) return previous;
    }
    for (let step = frameIndex + 1; step < frames.length; step += 1) {
      const upcoming = frames[step].slots.indexOf(id);
      if (upcoming !== -1) return upcoming;
    }
    return 0;
  };

  return (
    <section className='tomni-rich-ui-motion' data-testid='tomni-motion' aria-label='Giải thích bằng chuyển động'>
      <div className='tomni-rich-ui-motion-head' aria-live='polite' aria-atomic='true'>
        <strong>{frame.title}</strong>
        <span className='tomni-rich-ui-motion-count'>
          Bước {frameIndex + 1}/{frames.length}
        </span>
        {frame.description && <p>{frame.description}</p>}
      </div>
      <div
        className='tomni-rich-ui-motion-track'
        ref={trackRef}
        data-testid='tomni-motion-track'
        style={{ '--motion-slots': slotCount } as React.CSSProperties}
      >
        <div
          className='tomni-rich-ui-motion-slots'
          aria-hidden='true'
          style={{ gridTemplateColumns: `repeat(${slotCount}, minmax(0, 1fr))` }}
        >
          {frame.slots.map((_, slot) => (
            <div className='tomni-rich-ui-motion-slot' key={slot} />
          ))}
        </div>
        {tokens.map((token) => {
          const active = frame.slots.includes(token.id);
          const position = tokenPosition(token.id);
          return (
            <span
              key={token.id}
              aria-hidden='true'
              data-token={token.id}
              data-active={String(active)}
              className={`tomni-rich-ui-motion-token tomni-rich-ui-tone-${token.tone ?? 'neutral'}`}
              style={{ left: `${((position + 0.5) / slotCount) * 100}%` }}
            >
              {tokensById.get(token.id)?.text}
            </span>
          );
        })}
      </div>
      <p className='tomni-motion-accessible-summary' role='status'>
        {frame.slots.map((id) => (id ? tokensById.get(id)?.text : 'Ô trống')).join(' · ')}
      </p>
      <div className='tomni-rich-ui-motion-controls'>
        <button
          type='button'
          onClick={() => moveTo(frameIndex - 1)}
          disabled={frameIndex === 0}
          aria-label='Bước trước'
        >
          Trước
        </button>
        <button
          type='button'
          onClick={togglePlayback}
          aria-label={playing ? 'Tạm dừng chuyển động' : 'Phát chuyển động'}
        >
          {playing ? 'Tạm dừng' : 'Phát'}
        </button>
        <button
          type='button'
          onClick={() => moveTo(frameIndex + 1)}
          disabled={frameIndex === frames.length - 1}
          aria-label='Bước tiếp'
        >
          Tiếp
        </button>
        <button type='button' onClick={exportVideo} disabled={exporting} aria-label={exportLabel}>
          {exporting ? t('messages.richUiExporting', { defaultValue: 'Đang xuất…' }) : exportLabel}
        </button>{' '}
        <input
          type='range'
          min={0}
          max={frames.length - 1}
          value={frameIndex}
          onChange={(event) => moveTo(Number(event.target.value))}
          aria-label='Chọn bước chuyển động'
        />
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
        {narrationStatus === 'speaking' && (
          <span className='tomni-rich-ui-motion-narration' role='status'>
            {t('messages.richUiNarrating', { defaultValue: 'Đang đọc…' })}
          </span>
        )}
      </div>
    </section>
  );
};

export default MotionExplainer;
