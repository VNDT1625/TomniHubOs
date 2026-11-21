/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Pure helpers for rich-block export. Kept free of Electron and filesystem
 * imports so unit tests can exercise the sanitising and naming rules directly.
 */

/**
 * Removes anything executable or remote-fetching from exported markup. The
 * export is a display artefact: no script, no handler, no nested browsing
 * context, no `javascript:` destination.
 */
export const sanitizeExportHtml = (html: string): string =>
  html
    .replace(/<script\b[\s\S]*?<\/script\s*>/giu, '')
    .replace(/<script\b[^>]*\/?>/giu, '')
    .replace(/<iframe\b[\s\S]*?<\/iframe\s*>/giu, '')
    .replace(/<(iframe|object|embed|frame|frameset)\b[^>]*\/?>/giu, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/giu, '')
    .replace(/(href|src|action|formaction)\s*=\s*("|')\s*javascript:[^"']*\2/giu, '$1="#"')
    .replace(/<meta\b[^>]*http-equiv\s*=\s*("|')[^"']*refresh[^"']*\1[^>]*>/giu, '')
    .replace(/<link\b[^>]*\brel\s*=\s*("|')(import|prefetch|preload)\1[^>]*>/giu, '');

/** Reduces a model- or user-supplied label to a safe file stem plus extension. */
export const suggestedExportName = (label: string, extension: string): string => {
  const ext = extension.startsWith('.') ? extension : `.${extension}`;
  const stem =
    label
      .replace(/[^\p{L}\p{N}._ -]/gu, '')
      .trim()
      .replace(/\s+/gu, '-')
      .slice(0, 60)
      .toLowerCase() || 'tomni-export';
  return stem.endsWith(ext.slice(1)) ? stem : `${stem}${ext}`;
};

/** Still-frame duration used when no voice audio is available for a frame. */
export const estimateFrameSeconds = (text: string, fallbackMs = 1600): number => {
  const spoken = text.trim().length * 0.09 + 0.6;
  return Math.min(30, Math.max(fallbackMs / 1000, Math.round(spoken * 10) / 10));
};
