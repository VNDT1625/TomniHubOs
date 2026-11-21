/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */
/** App-owned capability manifest; agent cannot specify runtime asset URLs.
 * These are placeholder identities, not licensed Rive assets. Provider adapter
 * must verify license, local asset integrity, supported inputs and lifecycle.
 */
export const CHARACTER_CATALOG = Object.freeze({
  'tomi-robot': { name: 'Tomi', role: 'AI assistant', actions: ['idle', 'talk', 'point', 'think', 'wave'] },
  'mia-guide': { name: 'Mia', role: 'Teacher', actions: ['idle', 'talk', 'point', 'think', 'wave'] },
  'alex-dev': { name: 'Alex', role: 'Developer', actions: ['idle', 'talk', 'point', 'think', 'wave'] },
} as const);
export type CharacterId = keyof typeof CHARACTER_CATALOG;
export type CharacterAction = 'idle' | 'talk' | 'point' | 'think' | 'wave';
export const isCharacterId = (value: unknown): value is CharacterId =>
  typeof value === 'string' && Object.hasOwn(CHARACTER_CATALOG, value);
export const isCharacterAction = (value: unknown): value is CharacterAction =>
  value === 'idle' || value === 'talk' || value === 'point' || value === 'think' || value === 'wave';
/** A real provider must implement this boundary and load only host-approved,
 * licensed assets; a model cannot inject a third-party script or file.
 */
export type CharacterProvider = Readonly<{
  id: 'rive' | 'live2d' | 'lottie';
  available: boolean;
  catalog: readonly CharacterId[];
}>;
export const CHARACTER_PROVIDERS: readonly CharacterProvider[] = Object.freeze([
  { id: 'rive', available: false, catalog: [] },
  { id: 'live2d', available: false, catalog: [] },
  { id: 'lottie', available: false, catalog: [] },
]);
