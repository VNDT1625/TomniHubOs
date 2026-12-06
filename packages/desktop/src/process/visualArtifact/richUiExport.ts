/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Rich UI export — turns a chat block into a file the user can keep or share.
 *
 * Two outputs share one capture session:
 *
 *  - **HTML** the renderer serialises the block; main sanitises it and writes
 *    it to a path chosen in a native Save dialog.
 *  - **MP4**  the renderer steps a motion block through its frames; main
 *    captures each frame with `webContents.capturePage(rect)`, speaks the
 *    narration when a local engine is ready, and muxes the sequence with the
 *    bundled `ffmpeg-static` binary via `exportFinalVideo`.
 *
 * The renderer never receives file paths or pixel buffers: it gets a session
 * id, frame acknowledgements, and the saved path of its own export.
 *
 * Known limit: capture needs a visible, non-minimised window, so a background
 * export degrades with an explicit error instead of writing a blank video.
 *
 * Process boundary: Main-process (Node.js) module. No DOM APIs.
 */

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import {disposeSceneVideoEncoders} from './sceneVideoEncoder';
import { BrowserWindow, dialog, type SaveDialogOptions } from 'electron';

import type { LocalTtsSynthesisResult } from '@/common/types/provider/localVoice';
import { exportFinalVideo, type ExportSegment } from '@process/makevideo/finalExport';

import { estimateFrameSeconds, sanitizeExportHtml, suggestedExportName } from './richUiExportHtml';

export { estimateFrameSeconds, sanitizeExportHtml, suggestedExportName } from './richUiExportHtml';

/** Upper bounds keep a hostile renderer from filling the disk or the heap. */
const MAX_HTML_BYTES = 8 * 1024 * 1024;
const MAX_FRAMES = 240;
const MIN_FRAME_SIDE = 32;
const MAX_FRAME_AREA = 4096 * 4096;

export type ExportRect = { x: number; y: number; width: number; height: number };

export type ExportFrameRequest = {
  /** Frame narration; spoken when a local engine is ready, otherwise timed. */
  text?: string;
  durationSec?: number;
};

export type ExportSaveResult = { saved: boolean; filePath?: string };

export type RichUiExportDeps = {
  saveDialog?: (win: BrowserWindow, options: SaveDialogOptions) => Promise<{ canceled: boolean; filePath?: string }>;
  speak?: (text: string, language: string) => Promise<LocalTtsSynthesisResult | null>;
  exportVideo?: typeof exportFinalVideo;
  tmpRoot?: string;
};

type CaptureSession = {
  id: string;
  win: BrowserWindow;
  rect: ExportRect;
  dir: string;
  frames: string[];
};

const sessions = new Map<string, CaptureSession>();

/** The window whose pixels are captured: focused first, else first visible. */
export const resolveExportWindow = (): BrowserWindow | null => {
  const focused = BrowserWindow.getFocusedWindow();
  if (focused && !focused.isDestroyed()) return focused;
  return BrowserWindow.getAllWindows().find((window) => !window.isDestroyed() && window.isVisible()) ?? null;
};

const asRect = (value: unknown): ExportRect => {
  if (typeof value !== 'object' || value === null) throw new Error('RICH_UI_EXPORT_RECT_INVALID');
  const record = value as Record<string, unknown>;
  const rect: ExportRect = {
    x: Math.round(Number(record['x'])),
    y: Math.round(Number(record['y'])),
    width: Math.round(Number(record['width'])),
    height: Math.round(Number(record['height'])),
  };
  const finite = Object.values(rect).every((part) => Number.isFinite(part));
  if (
    !finite ||
    rect.x < 0 ||
    rect.y < 0 ||
    rect.width < MIN_FRAME_SIDE ||
    rect.height < MIN_FRAME_SIDE ||
    rect.width * rect.height > MAX_FRAME_AREA
  ) {
    throw new Error('RICH_UI_EXPORT_RECT_INVALID');
  }
  return rect;
};

const asFrames = (value: unknown): ExportFrameRequest[] => {
  if (!Array.isArray(value) || value.length === 0) throw new Error('RICH_UI_EXPORT_FRAMES_INVALID');
  if (value.length > MAX_FRAMES) throw new Error('RICH_UI_EXPORT_FRAMES_TOO_MANY');
  return value.map((entry) => {
    if (typeof entry !== 'object' || entry === null) throw new Error('RICH_UI_EXPORT_FRAMES_INVALID');
    const record = entry as Record<string, unknown>;
    const durationSec = record['durationSec'];
    return {
      text: typeof record['text'] === 'string' ? record['text'].slice(0, 2_000) : undefined,
      durationSec:
        typeof durationSec === 'number' && Number.isFinite(durationSec) && durationSec > 0
          ? Math.min(30, durationSec)
          : undefined,
    };
  });
};

/** Writes sanitised HTML to the path the user picks in the native dialog. */
export const saveExportHtml = async (
  win: BrowserWindow | null,
  html: unknown,
  label: string,
  deps: RichUiExportDeps = {}
): Promise<ExportSaveResult> => {
  if (!win || win.isDestroyed()) throw new Error('RICH_UI_EXPORT_WINDOW_MISSING');
  if (typeof html !== 'string' || html.trim().length === 0) throw new Error('RICH_UI_EXPORT_HTML_INVALID');
  const body = sanitizeExportHtml(html);
  if (Buffer.byteLength(body, 'utf8') > MAX_HTML_BYTES) throw new Error('RICH_UI_EXPORT_HTML_TOO_LARGE');

  const pick =
    deps.saveDialog ?? ((target: BrowserWindow, opts: SaveDialogOptions) => dialog.showSaveDialog(target, opts));
  const chosen = await pick(win, {
    title: 'Save rich block',
    defaultPath: suggestedExportName(label, '.html'),
    filters: [{ name: 'HTML document', extensions: ['html'] }],
  });
  if (chosen.canceled || !chosen.filePath) return { saved: false };

  await fs.promises.writeFile(chosen.filePath, body, 'utf8');
  return { saved: true, filePath: chosen.filePath };
};

/** Opens a capture session for the block rectangle the renderer reported. */
export const beginVideoExport = (
  win: BrowserWindow | null,
  rect: unknown,
  deps: RichUiExportDeps = {}
): { sessionId: string } => {
  if (!win || win.isDestroyed()) throw new Error('RICH_UI_EXPORT_WINDOW_MISSING');
  if (win.isMinimized()) throw new Error('RICH_UI_EXPORT_WINDOW_HIDDEN');

  const session: CaptureSession = {
    id: randomUUID(),
    win,
    rect: asRect(rect),
    dir: path.join(deps.tmpRoot ?? os.tmpdir(), `tomni-rich-ui-${randomUUID()}`),
    frames: [],
  };
  sessions.set(session.id, session);
  return { sessionId: session.id };
};

/** Captures what is on screen right now; the renderer controls the timing. */
export const captureVideoFrame = async (sessionId: unknown): Promise<{ frame: number }> => {
  const session = typeof sessionId === 'string' ? sessions.get(sessionId) : undefined;
  if (!session) throw new Error('RICH_UI_EXPORT_SESSION_UNKNOWN');
  if (session.win.isDestroyed() || session.win.isMinimized()) throw new Error('RICH_UI_EXPORT_WINDOW_HIDDEN');

  const image = await session.win.webContents.capturePage(session.rect);
  const png = image.toPNG();
  if (png.length === 0) throw new Error('RICH_UI_EXPORT_FRAME_EMPTY');

  if (session.frames.length === 0) await fs.promises.mkdir(session.dir, { recursive: true });
  const framePath = path.join(session.dir, `frame-${String(session.frames.length).padStart(4, '0')}.png`);
  await fs.promises.writeFile(framePath, png);
  session.frames.push(framePath);
  return { frame: session.frames.length - 1 };
};

/**
 * Speaks each frame (when a local engine is ready), muxes image + audio into
 * one MP4, and asks the user where to save it. Unusable voice audio degrades to
 * a timed still frame instead of failing the export.
 */
export const finishVideoExport = async (
  sessionId: unknown,
  payload: { frames?: unknown; language?: unknown; label?: unknown },
  deps: RichUiExportDeps = {}
): Promise<ExportSaveResult> => {
  const session = typeof sessionId === 'string' ? sessions.get(sessionId) : undefined;
  if (!session) throw new Error('RICH_UI_EXPORT_SESSION_UNKNOWN');
  if (session.frames.length === 0) throw new Error('RICH_UI_EXPORT_FRAME_EMPTY');

  const requested = asFrames(payload.frames);
  const label = typeof payload.label === 'string' ? payload.label : 'tomni-motion';
  const language = typeof payload.language === 'string' ? payload.language : 'vi-VN';

  const audioByIndex = new Map<number, string>();
  for (let index = 0; index < requested.length && deps.speak; index++) {
    const text = requested[index].text;
    if (!text) continue;
    try {
      const audio = await deps.speak(text, language);
      if (!audio) break;
      const audioPath = path.join(session.dir, `voice-${String(index).padStart(4, '0')}.wav`);
      await fs.promises.writeFile(audioPath, Buffer.from(audio.base64, 'base64'));
      audioByIndex.set(index, audioPath);
      if (requested[index].durationSec === undefined) {
        requested[index].durationSec = Math.min(30, Math.max(0.6, audio.durationSeconds));
      }
    } catch {
      // Voice is optional: keep the visual timeline and continue silently.
      break;
    }
  }

  const segments: ExportSegment[] = session.frames.slice(0, requested.length).map((imagePath, index) => ({
    imagePath,
    audioPath: audioByIndex.get(index) ?? null,
    durationSec: requested[index]?.durationSec ?? estimateFrameSeconds(requested[index]?.text ?? ''),
  }));

  const pick =
    deps.saveDialog ?? ((target: BrowserWindow, opts: SaveDialogOptions) => dialog.showSaveDialog(target, opts));
  const chosen = await pick(session.win, {
    title: 'Save motion video',
    defaultPath: suggestedExportName(label, '.mp4'),
    filters: [{ name: 'MP4 video', extensions: ['mp4'] }],
  });
  if (chosen.canceled || !chosen.filePath) {
    await cancelVideoExport(session.id);
    return { saved: false };
  }

  const runExport = deps.exportVideo ?? exportFinalVideo;
  try {
    await runExport(segments, chosen.filePath);
    return { saved: true, filePath: chosen.filePath };
  } finally {
    await cancelVideoExport(session.id);
  }
};

/** Drops a session and its temporary frames. Safe to call twice. */
export const cancelVideoExport = async (sessionId: unknown): Promise<void> => {
  if (typeof sessionId !== 'string') return;
  const session = sessions.get(sessionId);
  if (!session) return;
  sessions.delete(sessionId);
  await fs.promises.rm(session.dir, { force: true, recursive: true }).catch((): void => undefined);
};

/** Called on app quit so abandoned sessions do not leave frames behind. */
export const disposeRichUiExports = async (): Promise<void> => {
  await Promise.all([...sessions.keys()].map((id) => cancelVideoExport(id)));
  await disposeSceneVideoEncoders();
};
