/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

import { isSafePublicImageUrl } from './gallerySource';
import { parseInteractiveSpec, type InteractiveSpec } from './interactiveSpec';
import { parseFormSpec, type FormSpec } from './formSpec';
import { parseChartSpec, type ChartSpec } from '../chartSvg';
import { isCharacterAction, isCharacterId, type CharacterId, type CharacterAction } from './characterCatalog';
import { parseScene3DSpec, type Scene3DSpec } from '@/common/scene3d/sceneSpec';

/** Versioned, display-only assistant UI contract. No HTML, code or privileged actions. */
export type RichUiTone = 'neutral' | 'info' | 'success' | 'warning';
export type RichUiMetric = Readonly<{ label: string; value: string; detail?: string; tone?: RichUiTone }>;
export type RichUiStep = Readonly<{ title: string; description?: string; parallel?: readonly string[] }>;
export type RichUiCard = Readonly<{ title: string; description: string; tag?: string; tone?: RichUiTone }>;
/** Editorial list: separate outline icons, accessible headings, optional semantic badges. */
export type RichUiFeatureIcon = 'workflow' | 'list-tree' | 'book' | 'monitor' | 'check' | 'sparkles';
export type RichUiFeature = Readonly<{
  title: string;
  description: string;
  icon?: RichUiFeatureIcon;
  badge?: string;
  tone?: RichUiTone;
}>;
export type RichUiCallout = Readonly<{ title: string; body: string; tone?: RichUiTone }>;
export type RichUiTimelineEntry = Readonly<{ title: string; description: string; when?: string; tone?: RichUiTone }>;
export type RichUiExpandable = Readonly<{ title: string; body: string }>;
export type RichUiTab = Readonly<{ label: string; body: string }>;
/** Stable token identities allow native CSS transitions across explanatory frames.
 * A frame contains fixed slots; null represents an empty slot. */
export type RichUiMotionToken = Readonly<{ id: string; text: string; tone?: RichUiTone }>;
export type RichUiMotionFrame = Readonly<{
  title: string;
  description?: string;
  narration?: string;
  slots: readonly (string | null)[];
}>;
/** Curated scene glyphs. Model data selects a name; the host owns all artwork. */
export type RichUiSceneIcon =
  | 'server'
  | 'database'
  | 'cloud'
  | 'browser'
  | 'user'
  | 'lock'
  | 'api'
  | 'ai'
  | 'code'
  | 'chart'
  | 'phone'
  | 'file'
  | 'network'
  | 'check'
  | 'gear'
  | 'bolt';
/** Native 2D scene; normalized coordinates and identity, no executable data. */
export type RichUiSceneObject = Readonly<{
  id: string;
  label: string;
  kind: 'node' | 'token' | 'character' | 'card';
  description?: string;
  icon?: RichUiSceneIcon;
  characterId?: import('./characterCatalog').CharacterId;
}>;
export type RichUiSceneState = Readonly<{
  id: string;
  x: number;
  y: number;
  scale?: number;
  visible?: boolean;
  highlight?: boolean;
  action?: import('./characterCatalog').CharacterAction;
}>;
export type RichUiSceneFrame = Readonly<{
  title: string;
  description?: string;
  narration?: string;
  durationMs?: number;
  objects: readonly RichUiSceneState[];
}>;
export type RichUiScene = Readonly<{
  template:
    | 'text'
    | 'token'
    | 'object'
    | 'flow'
    | 'graph'
    | 'algorithm'
    | 'code'
    | 'state'
    | 'data'
    | 'ai'
    | 'network'
    | 'math'
    | 'physics'
    | 'spatial'
    | 'media'
    | 'interactive'
    | 'character';
  objects: readonly RichUiSceneObject[];
  connections: readonly Readonly<{ from: string; to: string; activeIn?: readonly number[] }>[];
  frames: readonly RichUiSceneFrame[];
}>;
export type RichUiKnowledge = Readonly<{
  intro?: string;
  videos: readonly Readonly<{ provider: 'youtube' | 'vimeo'; id: string; title: string; note?: string }>[];
  concepts: readonly Readonly<{ term: string; definition: string; body?: string; sourceUrl?: string }>[];
  sources: readonly Readonly<{ title: string; url: string; supports?: string }>[];
  followUps: readonly string[];
}>;

export type RichUiImage = Readonly<{
  src: string;
  alt: string;
  caption?: string;
  source?: string;
  sourceLabel?: string;
}>;
/** Optional quiz controls: 2–4 choices with a known correct index, or text entry.
 * No options / allowTextAnswer means a purely explanatory slide. */
export type RichUiLessonSlide = Readonly<{
  title: string;
  body: string;
  reveal?: string;
  question?: string;
  options?: readonly string[];
  correctIndex?: number;
  allowTextAnswer?: boolean;
}>;

/** Host-owned practice gate: the model supplies a prompt and a bounded answer key,
 * never a scorer, microphone permission or network call. */
export type RichUiPracticeMode = 'choice' | 'type' | 'speak' | 'order';
export type RichUiPractice = Readonly<{
  mode: RichUiPracticeMode;
  prompt: string;
  target?: string;
  options?: readonly string[];
  answer?: string;
  answerOrder?: readonly number[];
  hint?: string;
  explanation?: string;
}>;

/** Bounded 3D scene: model data names primitives and phases; the host owns every pixel. */
export type RichUiVec3 = readonly [number, number, number];
export type RichUiSolid3DShape = 'box' | 'sphere' | 'plane' | 'arrow' | 'line' | 'label' | 'point';
export type RichUiSolid3D = Readonly<{
  id: string;
  shape: RichUiSolid3DShape;
  label?: string;
  size?: RichUiVec3;
  tone?: RichUiTone;
}>;
export type RichUiPose3D = Readonly<{
  id: string;
  position: RichUiVec3;
  rotation?: RichUiVec3;
  visible?: boolean;
  highlight?: boolean;
}>;
export type RichUiPhysics3DPreset = 'linear' | 'projectile' | 'fall' | 'pendulum' | 'orbit' | 'spring' | 'wave';
/** Host-computed motion driver. Values are bounded numbers, never code. */
export type RichUiPhysics3D = Readonly<{
  preset: RichUiPhysics3DPreset;
  target: string;
  origin?: RichUiVec3;
  end?: RichUiVec3;
  speed?: number;
  angleDeg?: number;
  gravity?: number;
  length?: number;
  pivot?: RichUiVec3;
  center?: RichUiVec3;
  radius?: number;
  periodSec?: number;
  amplitude?: number;
  axis?: 'x' | 'y' | 'z';
  phaseDeg?: number;
  trail?: boolean;
}>;
export type RichUiCamera3D = Readonly<{ yawDeg: number; pitchDeg: number; distance: number; target?: RichUiVec3 }>;
export type RichUiFrame3D = Readonly<{
  title: string;
  description?: string;
  narration?: string;
  durationMs?: number;
  camera?: RichUiCamera3D;
  poses?: readonly RichUiPose3D[];
  physics?: readonly RichUiPhysics3D[];
}>;
export type RichUiScene3D = Readonly<{
  grid: boolean;
  axes: boolean;
  solids: readonly RichUiSolid3D[];
  frames: readonly RichUiFrame3D[];
}>;
export type RichUiDiagram = Readonly<{
  title: string;
  nodes: readonly Readonly<{
    id: string;
    label: string;
    description?: string;
    x: number;
    y: number;
    tone?: RichUiTone;
  }>[];
  edges: readonly Readonly<{ from: string; to: string }>[];
  legend: readonly string[];
}>;
/** Host-drawn plan. Rooms and circulation are bounded rectangles; it is not CAD or an executable walkthrough. */
export type RichUiFloorPlan = Readonly<{
  title: string;
  rooms: readonly Readonly<{
    id: string;
    label: string;
    detail?: string;
    x: number;
    y: number;
    width: number;
    height: number;
    tone?: RichUiTone;
  }>[];
  circulation: readonly Readonly<{ from: string; to: string }>[];
  assumptions: readonly string[];
}>;
export type RichUiMicrosim = Readonly<{
  title: string;
  prompt: string;
  speed: number;
  angleDeg: number;
  gravity: number;
  assumptions: readonly string[];
}>;
export type RichUiPart =
  | Readonly<{ type: 'system-snapshot' }>

    | Readonly<{ type: 'form'; spec: FormSpec }>
  | Readonly<{ type: 'chart'; spec: ChartSpec }>

  | Readonly<{ type: 'layout'; direction: 'row' | 'column'; children: readonly RichUiPart[]; title?: string }>
    | Readonly<{ type: 'text'; text: string }>
  | Readonly<{ type: 'package-widget'; key: string; data: string; fallbackText: string }>

  | Readonly<{ type: 'metrics'; items: readonly RichUiMetric[] }>
  | Readonly<{ type: 'flow'; steps: readonly RichUiStep[] }>
  | Readonly<{ type: 'cards'; items: readonly RichUiCard[] }>
  | Readonly<{ type: 'feature-list'; items: readonly RichUiFeature[] }>
  | Readonly<{ type: 'callouts'; items: readonly RichUiCallout[] }>
  | Readonly<{ type: 'timeline'; items: readonly RichUiTimelineEntry[] }>
  | Readonly<{ type: 'accordion'; items: readonly RichUiExpandable[] }>
  | Readonly<{ type: 'tabs'; tabs: readonly RichUiTab[] }>
  | Readonly<{ type: 'motion'; tokens: readonly RichUiMotionToken[]; frames: readonly RichUiMotionFrame[] }>
  | Readonly<{ type: 'motion-scene' } & RichUiScene>
  | Readonly<{ type: 'scene3d' } & RichUiScene3D>
  | Readonly<{ type: 'scene3d'; engine: 'assets'; spec: Scene3DSpec }>
  | Readonly<{ type: 'knowledge' } & RichUiKnowledge>
  | Readonly<{ type: 'diagram' } & RichUiDiagram>
  | Readonly<{ type: 'floor-plan' } & RichUiFloorPlan>
    | Readonly<{ type: 'interactive'; spec: InteractiveSpec }>
  | Readonly<{ type: 'microsim' } & RichUiMicrosim>
  | Readonly<{ type: 'table'; columns: readonly string[]; rows: readonly (readonly string[])[] }>
  | Readonly<{ type: 'lesson'; slides: readonly RichUiLessonSlide[] }>
  | Readonly<{ type: 'practice' } & RichUiPractice>
  | Readonly<{ type: 'gallery'; images: readonly RichUiImage[]; targetCount?: number }>;

export type RichUiSpec = Readonly<{
  version: 1;
  title: string;
  description?: string;
  fallbackText: string;
  blocks: readonly RichUiPart[];
}>;

export type RichUiParseResult =
  Readonly<{ ok: true; spec: RichUiSpec }> | Readonly<{ ok: false; fallbackText: string }>;

const joinNarration = (...parts: readonly (string | undefined)[]): string =>
  parts
    .map((part) => part?.trim() ?? '')
    .filter((part) => part !== '')
    .join('. ');

/**
 * Plain-text narration for a display-only part. The host reads it aloud; model
 * text stays data and no part can request audio, a microphone or the network.
 * Parts that own their own media controls return an empty string.
 */
export const richUiNarrationText = (part: RichUiPart): string => {
  switch (part.type) {
    case 'metrics':
      return joinNarration(
        ...part.items.map((item) => `${item.label}: ${item.value}${item.detail ? `, ${item.detail}` : ''}`)
      );
    case 'flow':
      return joinNarration(...part.steps.map((step) => joinNarration(step.title, step.description)));
    case 'cards':
      return joinNarration(...part.items.map((item) => `${item.title}. ${item.description}`));
    case 'feature-list':
      return joinNarration(...part.items.map((item) => `${item.title}. ${item.description}`));
    case 'callouts':
      return joinNarration(...part.items.map((item) => `${item.title}. ${item.body}`));
    case 'timeline':
      return joinNarration(...part.items.map((item) => `${item.when ?? ''} ${item.title}. ${item.description}`));
    case 'accordion':
      return joinNarration(...part.items.map((item) => `${item.title}. ${item.body}`));
    case 'tabs':
      return joinNarration(...part.tabs.map((tab) => `${tab.label}. ${tab.body}`));
    case 'lesson':
      return joinNarration(...part.slides.flatMap((slide) => [slide.title, slide.body]));
    case 'knowledge':
      return joinNarration(part.intro, ...part.concepts.map((concept) => `${concept.term}. ${concept.definition}`));
    case 'scene3d':
      return 'engine' in part
        ? joinNarration(...part.spec.captions.map((caption) => caption.narration ?? caption.text))
        : '';
    case 'diagram':
      return joinNarration(part.title, ...part.nodes.map((node) => joinNarration(node.label, node.description)));
    case 'floor-plan':
      return joinNarration(
        part.title,
        ...part.rooms.map((room) => joinNarration(room.label, room.detail)),
        `Assumptions: ${part.assumptions.join(', ')}`
      );
    case 'microsim':
      return joinNarration(part.title, part.prompt, `Assumptions: ${part.assumptions.join(', ')}`);
    default:
      return '';
  }
};

const MAX_SOURCE_LENGTH = 24_000;
const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

const label = (value: unknown, max = 160): string | undefined =>
  typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max ? value.trim() : undefined;

const optionalLabel = (value: unknown, max = 500): string | undefined => (value === undefined ? '' : label(value, max));

const strings = (value: unknown, min: number, max: number, width = 160): string[] | null => {
  if (!Array.isArray(value) || value.length < min || value.length > max) return null;
  const items = value.map((item: unknown) => label(item, width));
  return items.every((item): item is string => item !== undefined) ? items : null;
};

/** Display-only HTTPS references; never passed to a network-fetch tool. */
export const isSafeExternalReference = (value: unknown): value is string => {
  if (typeof value !== 'string' || value.length > 1800) return false;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase().replace(/\.$/u, '');
    return (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      !url.hash.startsWith('#:~:text=') &&
      host.includes('.') &&
      !/^(?:\d+\.){3}\d+$/u.test(host) &&
      !host.startsWith('[') &&
      !['localhost', 'local', 'internal', 'test', 'invalid', 'example'].some(
        (suffix) => host === suffix || host.endsWith('.' + suffix)
      )
    );
  } catch {
    return false;
  }
};

const toneValue = (value: unknown): RichUiTone | undefined =>
  value === 'neutral' || value === 'info' || value === 'success' || value === 'warning' ? value : undefined;

const SCENE_ICONS: readonly RichUiSceneIcon[] = [
  'server',
  'database',
  'cloud',
  'browser',
  'user',
  'lock',
  'api',
  'ai',
  'code',
  'chart',
  'phone',
  'file',
  'network',
  'check',
  'gear',
  'bolt',
];
const sceneIconValue = (value: unknown): RichUiSceneIcon | undefined =>
  typeof value === 'string' && (SCENE_ICONS as readonly string[]).includes(value)
    ? (value as RichUiSceneIcon)
    : undefined;

const finiteNumber = (value: unknown, min: number, max: number): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : undefined;

const vec3 = (value: unknown, limit = 50): RichUiVec3 | null => {
  if (!Array.isArray(value) || value.length !== 3) return null;
  const parts = value.map((item) => finiteNumber(item, -limit, limit));
  return parts.every((item): item is number => item !== undefined)
    ? [parts[0] as number, parts[1] as number, parts[2] as number]
    : null;
};
const parsePart = (value: unknown, depth = 0, budget = { remaining: 32 }): RichUiPart | null => {
  if (depth > 3 || --budget.remaining < 0) return null;
  const part = record(value);
  if (!part) return null;
    if (part.type === 'package-widget') {
    const key = label(part.key, 361);
    const fallbackText = label(part.fallbackText, 1800);
    if (!key || !/^[a-z0-9]+(?:[.-][a-z0-9]+)+\/[a-z0-9]+(?:[._-][a-z0-9]+)*$/u.test(key) || !fallbackText) return null;
    if (!Array.isArray(part.data) && !record(part.data)) return null;
    const data = JSON.stringify(part.data);
    if (data.length > 12000) return null;
    return {type:'package-widget',key,data,fallbackText};
  }
      if (part.type === 'chart') {
    const raw = record(part.chart);
    if (!raw || !['bar','line','area','pie'].some(t=>t===raw.type)) return null;
        const labels = raw.labels;
    if (!Array.isArray(labels) || labels.length > 48 || labels.some(v=>!label(v,60))) return null;
    if (!Array.isArray(raw.series) || raw.series.length > 4 || raw.series.some(v=>{
      const s=record(v);
      return !s || !label(s.name,60) || !Array.isArray(s.data) || s.data.length!==labels.length || s.data.some(n=>typeof n!=='number'||!Number.isFinite(n)||Math.abs(n)>1e12||(n!==0&&Math.abs(n)<1e-12));
    })) return null;
    if (raw.type==='pie' && raw.series.length!==1) return null;
    const parsed=parseChartSpec(JSON.stringify(raw));
    return parsed.ok ? {type:'chart',spec:parsed.spec} : null;
  }
    if (part.type === 'system-snapshot') {
    return Object.keys(part).length===1 ? {type:'system-snapshot'} : null;
  }
  if (part.type === 'form') {
    const spec = parseFormSpec(part);
    return spec ? {type:'form',spec} : null;
  }
  if (part.type === 'text') {
    const content = label(part.text, 1800);
    return content ? {type:'text',text:content} : null;
  }
  if (part.type === 'layout') {
    const direction = part.direction;
    if ((direction !== 'row' && direction !== 'column') || !Array.isArray(part.children) || part.children.length < 1 || part.children.length > 4) return null;
    const title = optionalLabel(part.title, 120);
    if (title === undefined) return null;
    const children: RichUiPart[] = [];
    for (const child of part.children) {
      const parsed = parsePart(child, depth + 1, budget);
      if (parsed) children.push(parsed);
    }
    return children.length ? {type:'layout',direction,children,...(title?{title}:{})} : null;
  }
  if (part.type === 'floor-plan') {
    const title = label(part.title, 120);
    const assumptions = strings(part.assumptions, 1, 5, 180);
    if (
      !title ||
      !assumptions ||
      !Array.isArray(part.rooms) ||
      part.rooms.length < 2 ||
      part.rooms.length > 12 ||
      !Array.isArray(part.circulation) ||
      part.circulation.length > 16
    )
      return null;
    const ids = new Set<string>();
    const rooms: RichUiFloorPlan['rooms'][number][] = [];
    for (const raw of part.rooms) {
      const room = record(raw);
      const id = label(room?.id, 32);
      const roomLabel = label(room?.label, 80);
      const detail = optionalLabel(room?.detail, 100);
      const x = finiteNumber(room?.x, 20, 880);
      const y = finiteNumber(room?.y, 20, 480);
      const width = finiteNumber(room?.width, 80, 400);
      const height = finiteNumber(room?.height, 60, 300);
      const roomTone = toneValue(room?.tone);
      if (
        !id ||
        !/^[a-z][a-z0-9_-]{0,31}$/u.test(id) ||
        ids.has(id) ||
        !roomLabel ||
        detail === undefined ||
        x === undefined ||
        y === undefined ||
        width === undefined ||
        height === undefined ||
        x + width > 980 ||
        y + height > 540
      )
        return null;
      ids.add(id);
      rooms.push({
        id,
        label: roomLabel,
        x,
        y,
        width,
        height,
        ...(detail ? { detail } : {}),
        ...(roomTone ? { tone: roomTone } : {}),
      });
    }
    const circulation: RichUiFloorPlan['circulation'][number][] = [];
    for (const raw of part.circulation) {
      const connection = record(raw);
      const from = label(connection?.from, 32);
      const to = label(connection?.to, 32);
      if (!from || !to || from === to || !ids.has(from) || !ids.has(to)) return null;
      circulation.push({ from, to });
    }
    return { type: 'floor-plan', title, rooms, circulation, assumptions };
  }
  if (part.type === 'microsim') {
    const title = label(part.title, 120);
    const prompt = label(part.prompt, 500);
    const speed = finiteNumber(part.speed, 4, 20);
    const angleDeg = finiteNumber(part.angleDeg, 10, 80);
    const gravity = finiteNumber(part.gravity, 1, 20);
    const assumptions = strings(part.assumptions, 1, 5, 180);
    if (!title || !prompt || speed === undefined || angleDeg === undefined || gravity === undefined || !assumptions)
      return null;
    return { type: 'microsim', title, prompt, speed, angleDeg, gravity, assumptions };
  }
  if (part.type === 'diagram') {
    const title = label(part.title, 120);
    if (
      !title ||
      !Array.isArray(part.nodes) ||
      part.nodes.length < 2 ||
      part.nodes.length > 12 ||
      !Array.isArray(part.edges) ||
      part.edges.length > 16
    )
      return null;
    const ids = new Set<string>();
    const nodes: RichUiDiagram['nodes'][number][] = [];
    for (const raw of part.nodes) {
      const node = record(raw);
      const id = label(node?.id, 32);
      const nodeLabel = label(node?.label, 80);
      const description = optionalLabel(node?.description, 100);
      const x = finiteNumber(node?.x, 100, 900);
      const y = finiteNumber(node?.y, 70, 490);
      const nodeTone = toneValue(node?.tone);
      if (
        !id ||
        !/^[a-z][a-z0-9_-]{0,31}$/u.test(id) ||
        ids.has(id) ||
        !nodeLabel ||
        description === undefined ||
        x === undefined ||
        y === undefined
      )
        return null;
      ids.add(id);
      nodes.push({
        id,
        label: nodeLabel,
        x,
        y,
        ...(description ? { description } : {}),
        ...(nodeTone ? { tone: nodeTone } : {}),
      });
    }
    const edges: RichUiDiagram['edges'][number][] = [];
    for (const raw of part.edges) {
      const edge = record(raw);
      const from = label(edge?.from, 32);
      const to = label(edge?.to, 32);
      if (!from || !to || from === to || !ids.has(from) || !ids.has(to)) return null;
      edges.push({ from, to });
    }
    const legend = part.legend === undefined ? [] : strings(part.legend, 1, 5, 140);
    if (legend === null) return null;

    return { type: 'diagram', title, nodes, edges, legend };
  }

  if (part.type === 'metrics') {
    if (!Array.isArray(part.items) || part.items.length < 1 || part.items.length > 8) return null;
    const items: RichUiMetric[] = [];
    for (const item of part.items) {
      const entry = record(item);
      const name = label(entry?.label, 80);
      const valueText = label(entry?.value, 80);
      const detail = optionalLabel(entry?.detail);
      if (!name || !valueText || detail === undefined) return null;
      const tone = toneValue(entry?.tone);
      items.push({ label: name, value: valueText, ...(detail ? { detail } : {}), ...(tone ? { tone } : {}) });
    }
    return { type: 'metrics', items };
  }
  if (part.type === 'flow') {
    if (!Array.isArray(part.steps) || part.steps.length < 2 || part.steps.length > 8) return null;
    const steps: RichUiStep[] = [];
    for (const item of part.steps) {
      const entry = record(item);
      const title = label(entry?.title, 100);
      const description = optionalLabel(entry?.description);
      const parallel = entry?.parallel === undefined ? [] : strings(entry.parallel, 2, 5, 80);
      if (!title || description === undefined || parallel === null) return null;
      steps.push({ title, ...(description ? { description } : {}), ...(parallel.length ? { parallel } : {}) });
    }
    return { type: 'flow', steps };
  }
  if (part.type === 'cards') {
    if (!Array.isArray(part.items) || part.items.length < 1 || part.items.length > 8) return null;
    const items: RichUiCard[] = [];
    for (const item of part.items) {
      const entry = record(item);
      const title = label(entry?.title, 100);
      const description = label(entry?.description, 500);
      const tag = optionalLabel(entry?.tag, 50);
      if (!title || !description || tag === undefined) return null;
      const tone = toneValue(entry?.tone);
      items.push({ title, description, ...(tag ? { tag } : {}), ...(tone ? { tone } : {}) });
    }
    return { type: 'cards', items };
  }
  if (part.type === 'feature-list') {
    if (!Array.isArray(part.items) || part.items.length < 2 || part.items.length > 8) return null;
    const items: RichUiFeature[] = [];
    for (const raw of part.items) {
      const entry = record(raw);
      const title = label(entry?.title, 150);
      const description = label(entry?.description, 1200);
      const badge = optionalLabel(entry?.badge, 38);
      if (!title || !description || badge === undefined) return null;
      const icon = entry?.icon;
      const validIcon =
        icon === 'workflow' ||
        icon === 'list-tree' ||
        icon === 'book' ||
        icon === 'monitor' ||
        icon === 'check' ||
        icon === 'sparkles'
          ? icon
          : undefined;
      const tone = toneValue(entry?.tone);
      items.push({
        title,
        description,
        ...(validIcon ? { icon: validIcon } : {}),
        ...(badge ? { badge } : {}),
        ...(tone ? { tone } : {}),
      });
    }
    return { type: 'feature-list', items };
  }
  if (part.type === 'callouts') {
    if (!Array.isArray(part.items) || part.items.length < 1 || part.items.length > 6) return null;
    const items: RichUiCallout[] = [];
    for (const item of part.items) {
      const entry = record(item);
      const title = label(entry?.title, 110);
      const body = label(entry?.body, 1000);
      if (!title || !body) return null;
      const tone = toneValue(entry?.tone);
      items.push({ title, body, ...(tone ? { tone } : {}) });
    }
    return { type: 'callouts', items };
  }
  if (part.type === 'timeline') {
    if (!Array.isArray(part.items) || part.items.length < 2 || part.items.length > 12) return null;
    const items: RichUiTimelineEntry[] = [];
    for (const item of part.items) {
      const entry = record(item);
      const title = label(entry?.title, 110);
      const description = label(entry?.description, 1000);
      const when = optionalLabel(entry?.when, 60);
      if (!title || !description || when === undefined) return null;
      const tone = toneValue(entry?.tone);
      items.push({ title, description, ...(when ? { when } : {}), ...(tone ? { tone } : {}) });
    }
    return { type: 'timeline', items };
  }
  if (part.type === 'accordion') {
    if (!Array.isArray(part.items) || part.items.length < 1 || part.items.length > 12) return null;
    const items: RichUiExpandable[] = [];
    for (const item of part.items) {
      const entry = record(item);
      const title = label(entry?.title, 120);
      const body = label(entry?.body, 1500);
      if (!title || !body) return null;
      items.push({ title, body });
    }
    return { type: 'accordion', items };
  }
  if (part.type === 'tabs') {
    if (!Array.isArray(part.tabs) || part.tabs.length < 2 || part.tabs.length > 6) return null;
    const tabs: RichUiTab[] = [];
    for (const item of part.tabs) {
      const entry = record(item);
      const labelText = label(entry?.label, 55);
      const body = label(entry?.body, 1500);
      if (!labelText || !body) return null;
      tabs.push({ label: labelText, body });
    }
    return { type: 'tabs', tabs };
  }
  if (part.type === 'motion') {
    if (
      !Array.isArray(part.tokens) ||
      part.tokens.length < 1 ||
      part.tokens.length > 12 ||
      !Array.isArray(part.frames) ||
      part.frames.length < 2 ||
      part.frames.length > 10
    )
      return null;
    const tokens: RichUiMotionToken[] = [];
    const ids = new Set<string>();
    for (const raw of part.tokens) {
      const token = record(raw);
      const id = label(token?.id, 24);
      const text = label(token?.text, 36);
      if (!id || !/^[a-z][a-z0-9_-]{0,23}$/u.test(id) || ids.has(id) || !text) return null;
      ids.add(id);
      const tone = toneValue(token?.tone);
      tokens.push({ id, text, ...(tone ? { tone } : {}) });
    }
    const frames: RichUiMotionFrame[] = [];
    const referenced = new Set<string>();
    let slotCount = 0;
    for (const raw of part.frames) {
      const frame = record(raw);
      const title = label(frame?.title, 100);
      const description = optionalLabel(frame?.description, 450);
      const narration = optionalLabel(frame?.narration, 700);
      const slots = frame?.slots;
      if (
        !title ||
        description === undefined ||
        narration === undefined ||
        !Array.isArray(slots) ||
        slots.length < 2 ||
        slots.length > 8 ||
        (slotCount && slots.length !== slotCount)
      )
        return null;
      slotCount = slots.length;
      const seen = new Set<string>();
      const values: (string | null)[] = [];
      for (const slot of slots) {
        if (slot === null) {
          values.push(null);
          continue;
        }
        if (typeof slot !== 'string' || !ids.has(slot) || seen.has(slot)) return null;
        seen.add(slot);
        referenced.add(slot);
        values.push(slot);
      }
      if (seen.size === 0) return null;
      frames.push({
        title,
        slots: values,
        ...(description ? { description } : {}),
        ...(narration ? { narration } : {}),
      });
    }
    if (referenced.size !== ids.size) return null;
    return { type: 'motion', tokens, frames };
  }
  if (part.type === 'motion-scene') {
    const template = part.template;
    const allowedTemplates = [
      'text',
      'token',
      'object',
      'flow',
      'graph',
      'algorithm',
      'code',
      'state',
      'data',
      'ai',
      'network',
      'math',
      'physics',
      'spatial',
      'media',
      'interactive',
      'character',
    ] as const;
    if (
      !allowedTemplates.some((item) => item === template) ||
      !Array.isArray(part.objects) ||
      part.objects.length < 1 ||
      part.objects.length > 16 ||
      !Array.isArray(part.frames) ||
      part.frames.length < 2 ||
      part.frames.length > 12
    )
      return null;
    const objects: RichUiSceneObject[] = [];
    const objectIds = new Set<string>();
    for (const rawObject of part.objects) {
      const input = record(rawObject);
      const id = label(input?.id, 24);
      const text = label(input?.label, 70);
      const description = optionalLabel(input?.description, 180);
      const icon = sceneIconValue(input?.icon);
      const kind = input?.kind;
      if (
        !id ||
        !/^[a-z][a-z0-9_-]{0,23}$/u.test(id) ||
        objectIds.has(id) ||
        !text ||
        description === undefined ||
        (kind !== 'node' && kind !== 'token' && kind !== 'character' && kind !== 'card')
      )
        return null;
      if (kind === 'character' && !isCharacterId(input?.characterId)) return null;
      if (kind !== 'character' && input?.characterId !== undefined) return null;
      objectIds.add(id);
      objects.push({
        id,
        label: text,
        kind,
        ...(description ? { description } : {}),
        ...(icon ? { icon } : {}),
        ...(kind === 'character' ? { characterId: input?.characterId as CharacterId } : {}),
      });
    }
    const frames: RichUiSceneFrame[] = [];
    for (const rawFrame of part.frames) {
      const input = record(rawFrame);
      const title = label(input?.title, 100);
      const description = optionalLabel(input?.description, 450);
      const narration = optionalLabel(input?.narration, 700);
      const duration = input?.durationMs;
      if (
        !title ||
        description === undefined ||
        narration === undefined ||
        (duration !== undefined &&
          (!Number.isInteger(duration) || (duration as number) < 350 || (duration as number) > 8000)) ||
        !Array.isArray(input?.objects) ||
        input.objects.length < 1 ||
        input.objects.length > objects.length
      )
        return null;
      const states: RichUiSceneState[] = [];
      const used = new Set<string>();
      for (const raw of input.objects) {
        const state = record(raw);
        const id = state?.id;
        if (
          typeof id !== 'string' ||
          !objectIds.has(id) ||
          used.has(id) ||
          typeof state?.x !== 'number' ||
          !Number.isFinite(state.x) ||
          state.x < 5 ||
          state.x > 95 ||
          typeof state.y !== 'number' ||
          !Number.isFinite(state.y) ||
          state.y < 8 ||
          state.y > 92 ||
          (state.scale !== undefined && (typeof state.scale !== 'number' || state.scale < 0.5 || state.scale > 1.5)) ||
          (state.visible !== undefined && typeof state.visible !== 'boolean') ||
          (state.highlight !== undefined && typeof state.highlight !== 'boolean') ||
          (state.action !== undefined && !isCharacterAction(state.action)) ||
          (state.action !== undefined && objects.find((item) => item.id === id)?.kind !== 'character')
        )
          return null;
        used.add(id);
        states.push({
          id,
          x: state.x,
          y: state.y,
          ...(state.scale !== undefined ? { scale: state.scale as number } : {}),
          ...(state.visible !== undefined ? { visible: state.visible as boolean } : {}),
          ...(state.highlight !== undefined ? { highlight: state.highlight as boolean } : {}),
          ...(state.action !== undefined ? { action: state.action as CharacterAction } : {}),
        });
      }
      frames.push({
        title,
        objects: states,
        ...(description ? { description } : {}),
        ...(narration ? { narration } : {}),
        ...(duration !== undefined ? { durationMs: duration as number } : {}),
      });
    }
    const edges: RichUiScene['connections'][number][] = [];
    if (part.connections !== undefined && (!Array.isArray(part.connections) || part.connections.length > 24))
      return null;
    for (const raw of (part.connections as unknown[] | undefined) ?? []) {
      const entry = record(raw);
      if (
        typeof entry?.from !== 'string' ||
        typeof entry.to !== 'string' ||
        !objectIds.has(entry.from) ||
        !objectIds.has(entry.to) ||
        entry.from === entry.to
      )
        return null;
      const activeIn = entry.activeIn;
      if (
        activeIn !== undefined &&
        (!Array.isArray(activeIn) ||
          activeIn.length > frames.length ||
          activeIn.some((v) => !Number.isInteger(v) || v < 0 || v >= frames.length))
      )
        return null;
      edges.push({
        from: entry.from,
        to: entry.to,
        ...(Array.isArray(activeIn) ? { activeIn: activeIn as number[] } : {}),
      });
    }
    return { type: 'motion-scene', template: template as RichUiScene['template'], objects, connections: edges, frames };
  }
  if (part.type === 'scene3d' && part.engine === 'assets') {
    const spec = parseScene3DSpec(part);
    return spec ? { type: 'scene3d', engine: 'assets', spec } : null;
  }
  if (part.type === 'scene3d') {
    if (
      !Array.isArray(part.solids) ||
      part.solids.length < 1 ||
      part.solids.length > 12 ||
      !Array.isArray(part.frames) ||
      part.frames.length < 1 ||
      part.frames.length > 8
    )
      return null;
    const shapes: readonly RichUiSolid3DShape[] = ['box', 'sphere', 'plane', 'arrow', 'line', 'label', 'point'];
    const solids: RichUiSolid3D[] = [];
    const solidIds = new Set<string>();
    for (const rawSolid of part.solids) {
      const input = record(rawSolid);
      const id = label(input?.id, 24);
      const shape = input?.shape;
      const text = optionalLabel(input?.label, 70);
      const size = input?.size === undefined ? undefined : vec3(input.size, 20);
      const tone = input?.tone === undefined ? undefined : toneValue(input?.tone);
      if (
        !id ||
        !/^[a-z][a-z0-9_-]{0,23}$/u.test(id) ||
        solidIds.has(id) ||
        !shapes.some((item) => item === shape) ||
        text === undefined ||
        size === null ||
        (input?.tone !== undefined && !tone)
      )
        return null;
      solidIds.add(id);
      solids.push({
        id,
        shape: shape as RichUiSolid3DShape,
        ...(text ? { label: text } : {}),
        ...(size ? { size } : {}),
        ...(tone ? { tone } : {}),
      });
    }
    const frames3d: RichUiFrame3D[] = [];
    const presets: readonly RichUiPhysics3DPreset[] = [
      'linear',
      'projectile',
      'fall',
      'pendulum',
      'orbit',
      'spring',
      'wave',
    ];
    for (const rawFrame of part.frames) {
      const input = record(rawFrame);
      const title = label(input?.title, 100);
      const description = optionalLabel(input?.description, 450);
      const narration = optionalLabel(input?.narration, 700);
      const duration = input?.durationMs;
      if (
        !title ||
        description === undefined ||
        narration === undefined ||
        (duration !== undefined &&
          (!Number.isInteger(duration) || (duration as number) < 500 || (duration as number) > 20000))
      )
        return null;
      const poses: RichUiPose3D[] = [];
      if (input?.poses !== undefined) {
        if (!Array.isArray(input.poses) || input.poses.length < 1 || input.poses.length > solids.length) return null;
        const used = new Set<string>();
        for (const rawPose of input.poses) {
          const pose = record(rawPose);
          const id = label(pose?.id, 24);
          const position = vec3(pose?.position);
          const rotation = pose?.rotation === undefined ? undefined : vec3(pose.rotation, 720);
          if (!id || !solidIds.has(id) || used.has(id) || !position || rotation === null) return null;
          used.add(id);
          poses.push({
            id,
            position,
            ...(rotation ? { rotation } : {}),
            ...(pose?.visible === false ? { visible: false } : {}),
            ...(pose?.highlight === true ? { highlight: true } : {}),
          });
        }
      }
      const physics: RichUiPhysics3D[] = [];
      if (input?.physics !== undefined) {
        if (!Array.isArray(input.physics) || input.physics.length < 1 || input.physics.length > 4) return null;
        const driven = new Set<string>();
        const ranges = [
          ['speed', 0.1, 100],
          ['angleDeg', -89, 89],
          ['gravity', 0.1, 50],
          ['length', 0.1, 20],
          ['radius', 0.1, 20],
          ['periodSec', 0.2, 60],
          ['amplitude', -180, 180],
          ['phaseDeg', -360, 360],
        ] as const;
        for (const rawPhysics of input.physics) {
          const driver = record(rawPhysics);
          const preset = driver?.preset;
          const target = label(driver?.target, 24);
          if (!preset || !presets.some((item) => item === preset) || !target || !solidIds.has(target)) return null;
          if (driven.has(target)) return null;
          const origin = driver?.origin === undefined ? undefined : vec3(driver.origin);
          const end = driver?.end === undefined ? undefined : vec3(driver.end);
          const pivot = driver?.pivot === undefined ? undefined : vec3(driver.pivot);
          const center = driver?.center === undefined ? undefined : vec3(driver.center);
          if (origin === null || end === null || pivot === null || center === null) return null;
          const numbers: Record<string, number> = {};
          for (const [key, min, max] of ranges) {
            if (driver?.[key] === undefined) continue;
            const bounded = finiteNumber(driver[key], min, max);
            if (bounded === undefined) return null;
            numbers[key] = bounded;
          }
          const axis = driver?.axis;
          if (axis !== undefined && axis !== 'x' && axis !== 'y' && axis !== 'z') return null;
          const axisValue = axis as 'x' | 'y' | 'z' | undefined;
          if (driver?.trail !== undefined && typeof driver.trail !== 'boolean') return null;
          if (preset === 'linear' && !end) return null;
          driven.add(target);
          const { speed, angleDeg, gravity, length, radius, periodSec, amplitude, phaseDeg } = numbers;
          physics.push({
            preset: preset as RichUiPhysics3DPreset,
            target,
            ...(origin ? { origin } : {}),
            ...(end ? { end } : {}),
            ...(speed !== undefined ? { speed } : {}),
            ...(angleDeg !== undefined ? { angleDeg } : {}),
            ...(gravity !== undefined ? { gravity } : {}),
            ...(length !== undefined ? { length } : {}),
            ...(pivot ? { pivot } : {}),
            ...(center ? { center } : {}),
            ...(radius !== undefined ? { radius } : {}),
            ...(periodSec !== undefined ? { periodSec } : {}),
            ...(amplitude !== undefined ? { amplitude } : {}),
            ...(axisValue ? { axis: axisValue } : {}),
            ...(phaseDeg !== undefined ? { phaseDeg } : {}),
            ...(driver?.trail === true ? { trail: true } : {}),
          });
        }
      }
      let camera: RichUiCamera3D | undefined;
      if (input?.camera !== undefined) {
        const rawCamera = record(input.camera);
        const yawDeg = finiteNumber(rawCamera?.yawDeg, -360, 360);
        const pitchDeg = finiteNumber(rawCamera?.pitchDeg, -80, 85);
        const distance = finiteNumber(rawCamera?.distance, 2, 40);
        const target = rawCamera?.target === undefined ? undefined : vec3(rawCamera.target);
        if (yawDeg === undefined || pitchDeg === undefined || distance === undefined || target === null) return null;
        camera = { yawDeg, pitchDeg, distance, ...(target ? { target } : {}) };
      }
      frames3d.push({
        title,
        ...(description ? { description } : {}),
        ...(narration ? { narration } : {}),
        ...(duration !== undefined ? { durationMs: duration as number } : {}),
        ...(camera ? { camera } : {}),
        ...(poses.length ? { poses } : {}),
        ...(physics.length ? { physics } : {}),
      });
    }
    return {
      type: 'scene3d',
      grid: part.grid === true,
      axes: part.axes === true,
      solids,
      frames: frames3d,
    };
  }
  if (part.type === 'knowledge') {
    const videos: RichUiKnowledge['videos'][number][] = [];
    const concepts: RichUiKnowledge['concepts'][number][] = [];
    const sources: RichUiKnowledge['sources'][number][] = [];
    const followUps: string[] = [];
    const intro = optionalLabel(part.intro, 1000);
    if (intro === undefined) return null;
    for (const [key, max] of [
      ['videos', 4],
      ['concepts', 8],
      ['sources', 8],
      ['followUps', 6],
    ] as const) {
      if (part[key] !== undefined && (!Array.isArray(part[key]) || part[key].length > max)) return null;
    }
    for (const raw of (part.videos as unknown[] | undefined) ?? []) {
      const item = record(raw);
      const title = label(item?.title, 150);
      const note = optionalLabel(item?.note, 280);
      if (!title || note === undefined) return null;
      if (item?.provider === 'youtube' && typeof item.id === 'string' && /^[\w-]{11}$/u.test(item.id))
        videos.push({ title, provider: 'youtube', id: item.id, ...(note ? { note } : {}) });
      else if (item?.provider === 'vimeo' && typeof item.id === 'string' && /^\d{5,12}$/u.test(item.id))
        videos.push({ title, provider: 'vimeo', id: item.id, ...(note ? { note } : {}) });
      else return null;
    }
    for (const raw of (part.concepts as unknown[] | undefined) ?? []) {
      const item = record(raw);
      const term = label(item?.term, 65);
      const definition = label(item?.definition, 650);
      const body = optionalLabel(item?.body, 1800);
      const sourceUrl = item?.sourceUrl;
      if (
        !term ||
        !definition ||
        body === undefined ||
        (sourceUrl !== undefined && !isSafeExternalReference(sourceUrl))
      )
        return null;
      concepts.push({
        term,
        definition,
        ...(body ? { body } : {}),
        ...(typeof sourceUrl === 'string' ? { sourceUrl } : {}),
      });
    }
    for (const raw of (part.sources as unknown[] | undefined) ?? []) {
      const item = record(raw);
      const title = label(item?.title, 150);
      const supports = optionalLabel(item?.supports, 300);
      if (!title || supports === undefined || !isSafeExternalReference(item?.url)) return null;
      sources.push({ title, url: item?.url as string, ...(supports ? { supports } : {}) });
    }
    for (const raw of (part.followUps as unknown[] | undefined) ?? []) {
      const text = label(raw, 190);
      if (!text) return null;
      followUps.push(text);
    }
    if (!videos.length && !concepts.length && !sources.length && !followUps.length && !intro) return null;
    return { type: 'knowledge', videos, concepts, sources, followUps, ...(intro ? { intro } : {}) };
  }
  if (part.type === 'gallery') {
    if (!Array.isArray(part.images) || part.images.length < 1 || part.images.length > 32) return null;
    const targetCount = part.targetCount === undefined ? undefined : part.targetCount;
    if (
      targetCount !== undefined &&
      (!Number.isInteger(targetCount) ||
        (targetCount as number) < 1 ||
        (targetCount as number) > 16 ||
        (targetCount as number) > part.images.length)
    )
      return null;
    const images: RichUiImage[] = [];
    for (const image of part.images) {
      const entry = record(image);
      const src = label(entry?.src, 2048);
      const alt = label(entry?.alt, 220);
      const caption = optionalLabel(entry?.caption, 350);
      const source = entry?.source === undefined ? undefined : label(entry.source, 2048);
      const sourceLabel = optionalLabel(entry?.sourceLabel, 100);
      if (!src || !alt || !isSafePublicImageUrl(src) || caption === undefined || sourceLabel === undefined) return null;
      if (entry?.source !== undefined && (!source || !isSafePublicImageUrl(source))) return null;
      images.push({
        src,
        alt,
        ...(caption ? { caption } : {}),
        ...(source ? { source } : {}),
        ...(sourceLabel ? { sourceLabel } : {}),
      });
    }
    return { type: 'gallery', images, ...(targetCount !== undefined ? { targetCount: targetCount as number } : {}) };
  }
  if (part.type === 'lesson') {
    if (!Array.isArray(part.slides) || part.slides.length < 2 || part.slides.length > 10) return null;
    const slides: RichUiLessonSlide[] = [];
    for (const item of part.slides) {
      const entry = record(item);
      const title = label(entry?.title, 120);
      const body = label(entry?.body, 1800);
      const reveal = optionalLabel(entry?.reveal, 1200);
      const question = optionalLabel(entry?.question, 500);
      const options = entry?.options === undefined ? undefined : strings(entry.options, 2, 4, 220);
      const allowTextAnswer = entry?.allowTextAnswer === true;
      const correctIndex = entry?.correctIndex;
      if (!title || !body || reveal === undefined || question === undefined || options === null) return null;
      if (entry?.allowTextAnswer !== undefined && typeof entry.allowTextAnswer !== 'boolean') return null;
      if (
        options &&
        (allowTextAnswer ||
          !question ||
          !Number.isInteger(correctIndex) ||
          (correctIndex as number) < 0 ||
          (correctIndex as number) >= options.length)
      )
        return null;
      if (!options && correctIndex !== undefined) return null;
      if (allowTextAnswer && !question) return null;
      slides.push({
        title,
        body,
        ...(reveal ? { reveal } : {}),
        ...(question ? { question } : {}),
        ...(options ? { options, correctIndex: correctIndex as number } : {}),
        ...(allowTextAnswer ? { allowTextAnswer: true } : {}),
      });
    }
    return { type: 'lesson', slides };
  }
    if (part.type === 'interactive') {
    const spec = parseInteractiveSpec(part);
    return spec ? { type: 'interactive', spec } : null;
  }
  if (part.type === 'table') {
    const columns = strings(part.columns, 1, 6, 80);
    if (!columns || !Array.isArray(part.rows) || part.rows.length < 1 || part.rows.length > 16) return null;
    const rows: string[][] = [];
    for (const row of part.rows) {
      const cells = strings(row, columns.length, columns.length, 160);
      if (!cells) return null;
      rows.push(cells);
    }
    return { type: 'table', columns, rows };
  }
  if (part.type === 'practice') {
    const mode = part.mode;
    if (mode !== 'choice' && mode !== 'type' && mode !== 'speak' && mode !== 'order') return null;
    const prompt = label(part.prompt, 400);
    const target = optionalLabel(part.target, 300);
    const answer = optionalLabel(part.answer, 300);
    const hint = optionalLabel(part.hint, 500);
    const explanation = optionalLabel(part.explanation, 800);
    const options = part.options === undefined ? undefined : strings(part.options, 2, 6, 160);
    if (
      !prompt ||
      target === undefined ||
      answer === undefined ||
      hint === undefined ||
      explanation === undefined ||
      options === null
    )
      return null;
    if (mode === 'choice') {
      if (!options || !answer || !options.includes(answer)) return null;
      if (target) return null;
      return {
        type: 'practice',
        mode,
        prompt,
        options,
        answer,
        ...(hint ? { hint } : {}),
        ...(explanation ? { explanation } : {}),
      };
    }
    if (mode === 'type' || mode === 'speak') {
      if (!target || !target.trim() || options !== undefined) return null;
      return {
        type: 'practice',
        mode,
        prompt,
        target,
        ...(answer ? { answer } : {}),
        ...(hint ? { hint } : {}),
        ...(explanation ? { explanation } : {}),
      };
    }
    if (!options || options.length < 3) return null;
    const rawOrder = part.answerOrder;
    if (!Array.isArray(rawOrder) || rawOrder.length !== options.length) return null;
    const order: number[] = [];
    const seen = new Set<number>();
    for (const index of rawOrder) {
      if (
        !Number.isInteger(index) ||
        (index as number) < 0 ||
        (index as number) >= options.length ||
        seen.has(index as number)
      )
        return null;
      seen.add(index as number);
      order.push(index as number);
    }
    return {
      type: 'practice',
      mode,
      prompt,
      options,
      answerOrder: order,
      ...(hint ? { hint } : {}),
      ...(explanation ? { explanation } : {}),
    };
  }
  return null;
};

/**
 * Validate untrusted model output before rendering. Reject unknown components, oversized
 * payloads and extra executable fields by projecting only allowlisted display values.
 * Invalid individual blocks are dropped so one bad block cannot hide an otherwise valid
 * rich view; the text fallback is used only when no block survives.
 */
export const parseRichUiSpec = (source: string): RichUiParseResult => {
  const rawFallback = source.slice(0, 1_200);
  if (source.length > MAX_SOURCE_LENGTH) return { ok: false, fallbackText: rawFallback };
  let value: unknown;
  try {
    value = JSON.parse(source) as unknown;
  } catch {
    return { ok: false, fallbackText: rawFallback };
  }
  const candidate = record(value);
  const plainFallback = label(candidate?.fallbackText, 2_000);
  const fallbackText = plainFallback ?? rawFallback;
  if (candidate?.version !== 1 || !plainFallback) return { ok: false, fallbackText };
  const title = label(candidate.title, 120);
  const description = optionalLabel(candidate.description);
  if (!title || description === undefined || !Array.isArray(candidate.blocks)) return { ok: false, fallbackText };
  if (candidate.blocks.length < 1 || candidate.blocks.length > 8) return { ok: false, fallbackText };
  const blocks: RichUiPart[] = [];
    const budget = {remaining:32};
  for (const part of candidate.blocks) {
    const validated = parsePart(part, 0, budget);
    if (validated) blocks.push(validated);
  }
  if (blocks.length === 0) return { ok: false, fallbackText };
  return { ok: true, spec: { version: 1, title, ...(description ? { description } : {}), fallbackText, blocks } };
};
