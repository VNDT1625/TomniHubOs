/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

import { findSceneAsset, type SceneAssetCatalog, type SceneVec3 } from './catalog';
import type {
  Scene3DAction,
  Scene3DAssetInstance,
  Scene3DCameraShot,
  Scene3DCaption,
  Scene3DKeyframe,
  Scene3DPatternBase,
  Scene3DPhysics,
} from './sceneSpec';

export const SCENE_PATTERN_IDS = [
  'projectile',
  'free-fall',
  'pendulum',
  'orbit',
  'spring',
  'collision',
  'gradient-descent',
  'attention-flow',
  'field-lines',
  'recursion-layers',
  'sorting-swap',
] as const;

export type ScenePatternId = (typeof SCENE_PATTERN_IDS)[number];

export type ScenePatternSlotDef = Readonly<{
  name: string;
  type: 'number' | 'string' | 'enum';
  min?: number;
  max?: number;
  values?: readonly string[];
  requiredLabel?: boolean;
}>;

export type ScenePatternAssetSlot = Readonly<{
  slot: string;
  defaultAsset: string;
  allowedAssets: readonly string[];
}>;

export type ScenePatternMetadata = Readonly<{
  id: ScenePatternId;
  category: 'physics' | 'metaphor';
  title: string;
  concept: string;
  visualMetaphor: string;
  slots: readonly ScenePatternSlotDef[];
  assetSlots: readonly ScenePatternAssetSlot[];
  misconceptionGuards: readonly string[];
  fallbackText: string;
}>;

export const SCENE_PATTERN_REGISTRY: Readonly<Record<ScenePatternId, ScenePatternMetadata>> = {
  projectile: {
    id: 'projectile',
    category: 'physics',
    title: 'Ném xiên lý tưởng',
    concept: 'Chuyển động parabol trong trọng trường đều',
    visualMetaphor: 'Vật chuyển động theo phương ngang đều và phương thẳng đứng biến đổi đều.',
    slots: [
      { name: 'angleDeg', type: 'number', min: 10, max: 80 },
      { name: 'speed', type: 'number', min: 1, max: 12 },
    ],
    assetSlots: [
      { slot: 'projectile', defaultAsset: 'physics.ball', allowedAssets: ['physics.ball', 'physics.mass'] },
      { slot: 'ground', defaultAsset: 'env.ground', allowedAssets: ['env.ground'] },
      { slot: 'marker', defaultAsset: 'util.marker', allowedAssets: ['util.marker'] },
    ],
    misconceptionGuards: [
      'Mô hình bỏ qua lực cản không khí và độ cong Trái Đất.',
      'Ở điểm cao nhất vận tốc đứng bằng 0, nhưng gia tốc trọng trường vẫn khác 0.',
    ],
    fallbackText: 'Vật được ném xiên chuyển động theo quỹ đạo parabol dưới tác dụng của trọng lực.',
  },
  'free-fall': {
    id: 'free-fall',
    category: 'physics',
    title: 'Rơi tự do',
    concept: 'Chuyển động thẳng nhanh dần đều chỉ dưới tác dụng của trọng lực',
    visualMetaphor: 'Vật rơi tăng dần vận tốc theo thời gian bất kể khối lượng trong chân không.',
    slots: [{ name: 'height', type: 'number', min: 1, max: 8 }],
    assetSlots: [
      { slot: 'falling', defaultAsset: 'physics.ball', allowedAssets: ['physics.ball', 'physics.mass'] },
      { slot: 'ground', defaultAsset: 'env.ground', allowedAssets: ['env.ground'] },
    ],
    misconceptionGuards: [
      'Trong chân không, mọi vật rơi với cùng gia tốc g bất kể khối lượng.',
      'Lực cản không khí bị bỏ qua trong mô hình cơ bản này.',
    ],
    fallbackText: 'Vật rơi tự do từ trên cao xuống đất với gia tốc không đổi.',
  },
  pendulum: {
    id: 'pendulum',
    category: 'physics',
    title: 'Con lắc đơn dao động điều hòa',
    concept: 'Chuyển hóa qua lại giữa thế năng và động năng',
    visualMetaphor: 'Con lắc đạt tốc độ cực đại tại vị trí cân bằng và dừng tức thời tại hai biên.',
    slots: [
      { name: 'length', type: 'number', min: 1, max: 4 },
      { name: 'amplitudeDeg', type: 'number', min: 5, max: 45 },
    ],
    assetSlots: [
      { slot: 'pendulum', defaultAsset: 'physics.pendulum', allowedAssets: ['physics.pendulum'] },
      { slot: 'ground', defaultAsset: 'env.ground', allowedAssets: ['env.ground'] },
      { slot: 'marker', defaultAsset: 'util.marker', allowedAssets: ['util.marker'] },
    ],
    misconceptionGuards: [
      'Chu kỳ con lắc đơn góc nhỏ phụ thuộc chiều dài dây và g, không phụ thuộc khối lượng quả nặng.',
      'Tại biên động năng bằng 0 nhưng lực kéo về đạt cực đại.',
    ],
    fallbackText: 'Con lắc dao động quanh vị trí cân bằng, thế năng và động năng chuyển hóa tuần hoàn.',
  },
  orbit: {
    id: 'orbit',
    category: 'physics',
    title: 'Chuyển động quỹ đạo',
    concept: 'Lực hướng tâm giữ vệ tinh chuyển động quanh hành tinh',
    visualMetaphor: 'Vệ tinh liên tục rơi về phía hành tinh nhưng có vận tốc tiếp tuyến đủ lớn nên giữ được quỹ đạo.',
    slots: [
      { name: 'radius', type: 'number', min: 2.2, max: 6 },
      { name: 'speed', type: 'number', min: 0.4, max: 2.5 },
    ],
    assetSlots: [
      { slot: 'planet', defaultAsset: 'physics.planet', allowedAssets: ['physics.planet'] },
      { slot: 'satellite', defaultAsset: 'physics.satellite', allowedAssets: ['physics.satellite', 'physics.ball'] },
    ],
    misconceptionGuards: [
      'Đây là ẩn dụ hình học tỷ lệ thu gọn: bán kính và kích thước hành tinh không theo tỷ lệ thiên văn thực.',
      'Vệ tinh không "hết trọng lực"; trọng lực chính là lực hướng tâm giữ quỹ đạo.',
    ],
    fallbackText: 'Vệ tinh chuyển động trên quỹ đạo tròn quanh hành tinh nhờ lực hấp dẫn đóng vai trò lực hướng tâm.',
  },
  spring: {
    id: 'spring',
    category: 'physics',
    title: 'Con lắc lò xo (Định luật Hooke)',
    concept: 'Lực đàn hồi tỷ lệ với độ biến dạng và ngược chiều dịch chuyển',
    visualMetaphor: 'Lò xo giãn và nén quanh vị trí cân bằng với biên độ tắt dần theo ma sát.',
    slots: [
      { name: 'amplitude', type: 'number', min: 0.15, max: 0.8 },
      { name: 'damping', type: 'number', min: 0, max: 0.5 },
      { name: 'frequency', type: 'number', min: 0.5, max: 3 },
    ],
    assetSlots: [
      { slot: 'spring', defaultAsset: 'physics.spring', allowedAssets: ['physics.spring'] },
      { slot: 'mass', defaultAsset: 'physics.mass', allowedAssets: ['physics.mass', 'physics.ball'] },
      { slot: 'ground', defaultAsset: 'env.ground', allowedAssets: ['env.ground'] },
    ],
    misconceptionGuards: [
      'Lực đàn hồi luôn hướng về vị trí cân bằng chứ không hướng theo chiều chuyển động.',
      'Đồ thị 3D biểu diễn dao động chuẩn hóa để quan sát pha nén/giãn.',
    ],
    fallbackText: 'Khối lượng gắn vào lò xo dao động quanh vị trí cân bằng dưới tác dụng của lực đàn hồi.',
  },
  collision: {
    id: 'collision',
    category: 'physics',
    title: 'Va chạm và động lượng',
    concept: 'Truyền động lượng giữa hai vật khi va chạm',
    visualMetaphor: 'Vật chuyển động va chạm vào vật đứng yên và truyền một phần động lượng tùy hệ số đàn hồi.',
    slots: [
      { name: 'speed', type: 'number', min: 1.5, max: 10 },
      { name: 'restitution', type: 'number', min: 0, max: 1 },
    ],
    assetSlots: [
      { slot: 'striker', defaultAsset: 'physics.ball', allowedAssets: ['physics.ball', 'physics.mass'] },
      { slot: 'target', defaultAsset: 'physics.mass', allowedAssets: ['physics.mass', 'physics.ball'] },
      { slot: 'ground', defaultAsset: 'env.ground', allowedAssets: ['env.ground'] },
    ],
    misconceptionGuards: [
      'Tổng động lượng hệ cô lập luôn bảo toàn, nhưng động năng chỉ bảo toàn khi va chạm đàn hồi hoàn toàn (e = 1).',
      'Ma sát mặt phẳng được giữ nhỏ để làm rõ pha va chạm.',
    ],
    fallbackText: 'Vật thứ nhất lao tới va chạm vào vật thứ hai trên mặt phẳng, truyền động lượng theo hệ số đàn hồi.',
  },
  'gradient-descent': {
    id: 'gradient-descent',
    category: 'metaphor',
    title: 'Gradient Descent (Ẩn dụ địa hình hàm mất mát)',
    concept: 'Cập nhật tham số ngược hướng gradient để giảm hàm mất mát',
    visualMetaphor: 'Địa hình biểu diễn mặt hàm mất mát J(θ); điểm trạng thái bước xuống vùng trũng theo độ dốc.',
    slots: [
      { name: 'stepCount', type: 'number', min: 3, max: 8 },
      { name: 'learningRateLabel', type: 'string', requiredLabel: true },
    ],
    assetSlots: [
      { slot: 'surface', defaultAsset: 'abstract.surface', allowedAssets: ['abstract.surface'] },
      { slot: 'agent', defaultAsset: 'physics.ball', allowedAssets: ['physics.ball', 'abstract.node'] },
      { slot: 'goal', defaultAsset: 'util.marker', allowedAssets: ['util.marker'] },
    ],
    misconceptionGuards: [
      'Ẩn dụ trực quan: bề mặt chỉ đại diện không gian hàm mất mát 2 chiều; mô hình thực có hàng triệu chiều.',
      'Vị trí cao/thấp tượng trưng giá trị loss, không phải chuyển động vật lý có quán tính trừ khi dùng momentum.',
    ],
    fallbackText: 'Ẩn dụ gradient descent: điểm tham số di chuyển từng bước về cực tiểu cục bộ của bề mặt mất mát.',
  },
  'attention-flow': {
    id: 'attention-flow',
    category: 'metaphor',
    title: 'Cơ chế Attention (Ẩn dụ luồng trọng số)',
    concept: 'Truy vấn phân bổ trọng số chú ý tới các token khóa',
    visualMetaphor: 'Token truy vấn nối với các token khóa qua tia có độ dày/sáng tỷ lệ trọng số attention.',
    slots: [
      { name: 'focusIndex', type: 'number', min: 0, max: 2 },
      { name: 'weightLabel', type: 'string', requiredLabel: true },
    ],
    assetSlots: [
      { slot: 'node', defaultAsset: 'abstract.node', allowedAssets: ['abstract.node'] },
      { slot: 'beam', defaultAsset: 'abstract.beam', allowedAssets: ['abstract.beam'] },
    ],
    misconceptionGuards: [
      'Ẩn dụ trực quan: tia nối minh họa phân bố trọng số softmax, không phải dòng điện vật lý.',
      'Tổng trọng số chú ý từ một query tới các key luôn bằng 1.',
    ],
    fallbackText: 'Ẩn dụ attention: nút truy vấn tập trung trọng số cao nhất vào token liên quan nhất.',
  },
  'field-lines': {
    id: 'field-lines',
    category: 'metaphor',
    title: 'Trường vector & hạt thử',
    concept: 'Hướng và độ lớn của trường tác dụng lên hạt thử trong không gian',
    visualMetaphor: 'Nguồn trường ở tâm phát các tia vector hướng ra/vào; hạt thử di chuyển dọc đường sức.',
    slots: [
      { name: 'polarity', type: 'enum', values: ['positive', 'negative'] },
      { name: 'strength', type: 'number', min: 1, max: 4 },
    ],
    assetSlots: [
      { slot: 'source', defaultAsset: 'abstract.node', allowedAssets: ['abstract.node', 'physics.ball'] },
      { slot: 'beam', defaultAsset: 'abstract.beam', allowedAssets: ['abstract.beam'] },
      { slot: 'probe', defaultAsset: 'physics.ball', allowedAssets: ['physics.ball', 'util.marker'] },
    ],
    misconceptionGuards: [
      'Ẩn dụ đường sức: mật độ tia biểu diễn cường độ trường, không có sợi vật chất thật trong không gian.',
      'Chiều đường sức quy ước theo lực tác dụng lên hạt thử dương.',
    ],
    fallbackText: 'Nguồn trường tạo vùng tác dụng xung quanh, đẩy hoặc hút hạt thử dọc theo đường sức.',
  },
  'recursion-layers': {
    id: 'recursion-layers',
    category: 'metaphor',
    title: 'Đệ quy & Call Stack (Ẩn dụ chồng tầng)',
    concept: 'Mỗi lần gọi đệ quy đẩy thêm khung mới lên stack rồi giải phóng khi gặp base case',
    visualMetaphor: 'Các tầng xếp chồng theo trục đứng tượng trưng khung hàm trên call stack.',
    slots: [{ name: 'depth', type: 'number', min: 2, max: 5 }],
    assetSlots: [
      { slot: 'frame', defaultAsset: 'abstract.node', allowedAssets: ['abstract.node', 'physics.mass'] },
      { slot: 'pointer', defaultAsset: 'util.marker', allowedAssets: ['util.marker'] },
    ],
    misconceptionGuards: [
      'Ẩn dụ call stack: độ cao chỉ thứ tự lồng nhau trong bộ nhớ ngăn xếp, không phải khoảng cách vật lý.',
      'Nếu thiếu điều kiện dừng (base case), số tầng sẽ tăng tới tràn stack.',
    ],
    fallbackText: 'Ẩn dụ đệ quy: các khung gọi hàm xếp chồng lên nhau tới điều kiện dừng rồi lần lượt trả về.',
  },
  'sorting-swap': {
    id: 'sorting-swap',
    category: 'metaphor',
    title: 'So sánh & hoán đổi khi sắp xếp',
    concept: 'Con trỏ duyệt cặp phần tử và hoán đổi vị trí để lập lại thứ tự',
    visualMetaphor: 'Các khối có độ cao khác nhau đại diện giá trị; con trỏ di chuyển để so sánh và đổi chỗ.',
    slots: [{ name: 'pairLabel', type: 'string', requiredLabel: true }],
    assetSlots: [
      { slot: 'bar', defaultAsset: 'physics.mass', allowedAssets: ['physics.mass', 'abstract.node'] },
      { slot: 'cursor', defaultAsset: 'util.marker', allowedAssets: ['util.marker'] },
    ],
    misconceptionGuards: [
      'Ẩn dụ sắp xếp: hoán đổi vị trí trực quan hóa một bước so sánh tại chỗ, không thể hiện toàn bộ độ phức tạp O(n log n).',
      'Kích thước khối chỉ dùng để so sánh thứ tự tương đối.',
    ],
    fallbackText: 'Ẩn dụ sắp xếp: hai phần tử nghịch thế được làm nổi bật rồi hoán đổi vị trí.',
  },
};

export const listScenePatterns = (): readonly ScenePatternMetadata[] =>
  SCENE_PATTERN_IDS.map((id) => SCENE_PATTERN_REGISTRY[id]);

export const getScenePattern = (id: string): ScenePatternMetadata | undefined =>
  SCENE_PATTERN_IDS.includes(id as ScenePatternId) ? SCENE_PATTERN_REGISTRY[id as ScenePatternId] : undefined;

const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

const numberBinding = (
  bindings: Record<string, unknown>,
  key: string,
  min: number,
  max: number,
  fallback: number
): number => {
  const value = bindings[key];
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : fallback;
};

const stringBinding = (bindings: Record<string, unknown>, key: string, fallback: string, maxLen = 40): string => {
  const value = bindings[key];
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= maxLen ? trimmed : fallback;
};

const assetBinding = (
  bindings: Record<string, unknown>,
  key: string,
  fallback: string,
  allowed: readonly string[],
  catalog: SceneAssetCatalog
): string | null => {
  const value = bindings[key];
  const candidate = typeof value === 'string' && value.length <= 64 ? value : fallback;
  const id = allowed.includes(candidate) ? candidate : fallback;
  return findSceneAsset(catalog, id) ? id : null;
};

const instance = (
  id: string,
  asset: string,
  at: SceneVec3,
  extra?: Partial<Pick<Scene3DAssetInstance, 'label' | 'tone' | 'rotation' | 'scale'>>
): Scene3DAssetInstance => ({
  id,
  asset,
  at,
  rotation: extra?.rotation ?? [0, 0, 0],
  scale: extra?.scale ?? [1, 1, 1],
  ...(extra?.label ? { label: extra.label } : {}),
  ...(extra?.tone ? { tone: extra.tone } : {}),
});

const stamp = (durationSec: number, ratio: number): number =>
  Number((Math.max(0, Math.min(1, ratio)) * durationSec).toFixed(3));

const projectile = (
  bindings: Record<string, unknown>,
  catalog: SceneAssetCatalog,
  durationSec: number
): Scene3DPatternBase | null => {
  const meta = SCENE_PATTERN_REGISTRY.projectile;
  const ball = assetBinding(bindings, 'projectile', 'physics.ball', meta.assetSlots[0].allowedAssets, catalog);
  const ground = assetBinding(bindings, 'ground', 'env.ground', meta.assetSlots[1].allowedAssets, catalog);
  const markerAsset = assetBinding(bindings, 'marker', 'util.marker', meta.assetSlots[2].allowedAssets, catalog);
  if (!ball || !ground || !markerAsset) return null;

  const angleDeg = numberBinding(bindings, 'angleDeg', 10, 80, 45);
  const speed = numberBinding(bindings, 'speed', 1, 12, 8);
  const startX = -3;
  const angle = (angleDeg * Math.PI) / 180;
  const vx = speed * Math.cos(angle);
  const vy = speed * Math.sin(angle);
  const flight = (2 * vy) / 9.81;
  const range = vx * flight;
  const markerX = Math.max(-5.5, Math.min(5.5, startX + range));

  const assets: Scene3DAssetInstance[] = [
    instance('ground', ground, [0, 0, 0]),
    instance('ball', ball, [startX, 0.5, 0], { label: 'Vật ném', tone: 'info' }),
    instance('marker', markerAsset, [markerX, 0.03, 0], { label: 'Điểm rơi lý tưởng', tone: 'warning' }),
  ];
  const physics: Scene3DPhysics = {
    gravity: [0, -9.81, 0],
    bodies: [{ target: 'ball', type: 'dynamic', material: { restitution: 0.35, friction: 0.7 } }],
    initial: [{ target: 'ball', velocity: [vx, vy, 0] }],
  };
  const actions: Scene3DAction[] = [
    { at: 0, kind: 'release', target: 'ball' },
    { at: Math.min(durationSec * 0.6, Math.max(0.2, flight * 0.5)), kind: 'highlight', target: 'ball' },
    {
      at: Math.min(durationSec, Math.max(0.4, flight)),
      kind: 'annotate',
      target: 'marker',
      text: `Tầm xa ≈ ${range.toFixed(1)} m`,
    },
  ];
  const camera: Scene3DCameraShot[] = [
    { at: 0, mode: 'orbit', yawDeg: 35, pitchDeg: 18, distance: 14 },
    { at: stamp(durationSec, 0.15), mode: 'follow', target: 'ball', yawDeg: 35, pitchDeg: 12, distance: 9 },
  ];
  const captions: Scene3DCaption[] = [
    { at: 0, text: `Ném xiên góc ${angleDeg}°, v₀ = ${speed} m/s` },
    { at: stamp(durationSec, 0.45), text: 'Đạt đỉnh quỹ đạo (vᵧ = 0, a = g)' },
  ];
  return {
    title: meta.title,
    fallbackText: meta.fallbackText,
    misconceptionGuards: meta.misconceptionGuards,
    prefetch: ['physics.pendulum', 'physics.spring'],
    assets,
    physics,
    actions,
    camera,
    captions,
  };
};

const freeFall = (
  bindings: Record<string, unknown>,
  catalog: SceneAssetCatalog,
  durationSec: number
): Scene3DPatternBase | null => {
  const meta = SCENE_PATTERN_REGISTRY['free-fall'];
  const ball = assetBinding(bindings, 'falling', 'physics.ball', meta.assetSlots[0].allowedAssets, catalog);
  const ground = assetBinding(bindings, 'ground', 'env.ground', meta.assetSlots[1].allowedAssets, catalog);
  if (!ball || !ground) return null;
  const height = numberBinding(bindings, 'height', 1, 8, 6);
  const assets: Scene3DAssetInstance[] = [
    instance('ground', ground, [0, 0, 0]),
    instance('ball', ball, [0, height, 0], { label: `h = ${height} m`, tone: 'info' }),
  ];
  const physics: Scene3DPhysics = {
    gravity: [0, -9.81, 0],
    bodies: [{ target: 'ball', type: 'dynamic', material: { restitution: 0.2, friction: 0.8 } }],
    initial: [],
  };
  const actions: Scene3DAction[] = [
    { at: 0, kind: 'release', target: 'ball' },
    { at: stamp(durationSec, 0.35), kind: 'highlight', target: 'ball' },
    { at: stamp(durationSec, 0.45), kind: 'annotate', target: 'ball', text: 'Gia tốc g = 9.81 m/s²' },
  ];
  const camera: Scene3DCameraShot[] = [
    { at: 0, mode: 'orbit', yawDeg: 30, pitchDeg: 14, distance: 13 },
    { at: stamp(durationSec, 0.2), mode: 'follow', target: 'ball', yawDeg: 36, pitchDeg: 8, distance: 9.5 },
  ];
  const captions: Scene3DCaption[] = [
    { at: 0, text: `Thả rơi tự do từ độ cao ${height} m` },
    {
      at: stamp(durationSec, 0.45),
      text: 'Vận tốc tăng đều theo thời gian dưới gia tốc g = 9.81 m/s²',
    },
  ];
  return {
    title: meta.title,
    fallbackText: meta.fallbackText,
    misconceptionGuards: meta.misconceptionGuards,
    prefetch: ['physics.ball', 'physics.pendulum'],
    assets,
    physics,
    actions,
    camera,
    captions,
  };
};

const pendulum = (
  bindings: Record<string, unknown>,
  catalog: SceneAssetCatalog,
  durationSec: number
): Scene3DPatternBase | null => {
  const meta = SCENE_PATTERN_REGISTRY.pendulum;
  const pendulumAsset = assetBinding(
    bindings,
    'pendulum',
    'physics.pendulum',
    meta.assetSlots[0].allowedAssets,
    catalog
  );
  const ground = assetBinding(bindings, 'ground', 'env.ground', meta.assetSlots[1].allowedAssets, catalog);
  const marker = assetBinding(bindings, 'marker', 'util.marker', meta.assetSlots[2].allowedAssets, catalog);
  if (!pendulumAsset || !ground || !marker) return null;

  const length = numberBinding(bindings, 'length', 1, 4, 2);
  const amplitudeDeg = numberBinding(bindings, 'amplitudeDeg', 5, 45, 25);
  const period = 2 * Math.PI * Math.sqrt(length / 9.81);
  const scaleFactor = Number((length / 2).toFixed(2));
  const pivotY = 3.2;
  const assets: Scene3DAssetInstance[] = [
    instance('ground', ground, [0, 0, 0]),
    instance('pendulum', pendulumAsset, [0, pivotY, 0], {
      label: `Con lắc (L ≈ ${length.toFixed(1)} m)`,
      tone: 'info',
      scale: [scaleFactor, scaleFactor, scaleFactor],
    }),
    instance('equilibrium', marker, [0, 0.03, 0], { label: 'Vị trí cân bằng', tone: 'success' }),
  ];

  const steps = 24;
  const keyframes: Scene3DKeyframe[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = stamp(durationSec, i / steps);
    const thetaDeg = amplitudeDeg * Math.cos((2 * Math.PI * t) / period);
    keyframes.push({
      target: 'pendulum',
      at: t,
      position: [0, pivotY, 0],
      rotation: [0, 0, Number(thetaDeg.toFixed(2))],
    });
  }

  const actions: Scene3DAction[] = [
    { at: 0, kind: 'highlight', target: 'pendulum' },
    {
      at: stamp(durationSec, 0.25),
      kind: 'annotate',
      target: 'equilibrium',
      text: `Chu kỳ T ≈ ${period.toFixed(2)} s`,
    },
  ];
  const camera: Scene3DCameraShot[] = [
    { at: 0, mode: 'lookAt', target: 'pendulum', yawDeg: 18, pitchDeg: 14, distance: 8.5 },
    { at: stamp(durationSec, 0.5), mode: 'lookAt', target: 'equilibrium', yawDeg: 38, pitchDeg: 18, distance: 7.5 },
  ];
  const captions: Scene3DCaption[] = [
    { at: 0, text: `Biên độ góc ${amplitudeDeg}°, chu kỳ T ≈ ${period.toFixed(2)} s` },
    { at: stamp(durationSec, 0.5), text: 'Qua vị trí cân bằng: động năng đạt cực đại' },
  ];
  return {
    title: meta.title,
    fallbackText: meta.fallbackText,
    misconceptionGuards: meta.misconceptionGuards,
    prefetch: ['physics.spring', 'physics.mass'],
    assets,
    keyframes,
    actions,
    camera,
    captions,
  };
};

const orbit = (
  bindings: Record<string, unknown>,
  catalog: SceneAssetCatalog,
  durationSec: number
): Scene3DPatternBase | null => {
  const meta = SCENE_PATTERN_REGISTRY.orbit;
  const planet = assetBinding(bindings, 'planet', 'physics.planet', meta.assetSlots[0].allowedAssets, catalog);
  const satellite = assetBinding(bindings, 'satellite', 'physics.satellite', meta.assetSlots[1].allowedAssets, catalog);
  if (!planet || !satellite) return null;

  const radius = numberBinding(bindings, 'radius', 2.2, 6, 3.8);
  const speed = numberBinding(bindings, 'speed', 0.4, 2.5, 1.1);
  const assets: Scene3DAssetInstance[] = [
    instance('planet', planet, [0, 1.2, 0], { label: 'Hành tinh trung tâm', tone: 'warning' }),
    instance('satellite', satellite, [radius, 1.2, 0], { label: 'Vệ tinh', tone: 'info' }),
  ];

  const steps = 28;
  const keyframes: Scene3DKeyframe[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = stamp(durationSec, i / steps);
    const phi = speed * t;
    const x = Number((radius * Math.cos(phi)).toFixed(3));
    const z = Number((radius * Math.sin(phi)).toFixed(3));
    const yawDeg = Number(((-phi * 180) / Math.PI).toFixed(2));
    keyframes.push({
      target: 'satellite',
      at: t,
      position: [x, 1.2, z],
      rotation: [0, yawDeg, 0],
    });
  }

  const actions: Scene3DAction[] = [
    { at: 0, kind: 'highlight', target: 'satellite' },
    { at: stamp(durationSec, 0.3), kind: 'annotate', target: 'planet', text: 'Trọng lực hướng vào tâm' },
  ];
  const camera: Scene3DCameraShot[] = [
    { at: 0, mode: 'lookAt', target: 'planet', yawDeg: 35, pitchDeg: 32, distance: 10 },
    { at: stamp(durationSec, 0.45), mode: 'top', target: 'planet', yawDeg: 0, pitchDeg: 75, distance: 11 },
  ];
  const captions: Scene3DCaption[] = [
    { at: 0, text: `Bán kính quỹ đạo quy ước r = ${radius.toFixed(1)}` },
    { at: stamp(durationSec, 0.5), text: 'Vận tốc tiếp tuyến vuông góc lực hướng tâm' },
  ];
  return {
    title: meta.title,
    fallbackText: meta.fallbackText,
    misconceptionGuards: meta.misconceptionGuards,
    prefetch: ['physics.ball'],
    assets,
    keyframes,
    actions,
    camera,
    captions,
  };
};

const spring = (
  bindings: Record<string, unknown>,
  catalog: SceneAssetCatalog,
  durationSec: number
): Scene3DPatternBase | null => {
  const meta = SCENE_PATTERN_REGISTRY.spring;
  const springAsset = assetBinding(bindings, 'spring', 'physics.spring', meta.assetSlots[0].allowedAssets, catalog);
  const massAsset = assetBinding(bindings, 'mass', 'physics.mass', meta.assetSlots[1].allowedAssets, catalog);
  const ground = assetBinding(bindings, 'ground', 'env.ground', meta.assetSlots[2].allowedAssets, catalog);
  if (!springAsset || !massAsset || !ground) return null;

  const amplitude = numberBinding(bindings, 'amplitude', 0.15, 0.8, 0.55);
  const damping = numberBinding(bindings, 'damping', 0, 0.5, 0.15);
  const frequency = numberBinding(bindings, 'frequency', 0.5, 3, 1.4);
  const anchorY = 3.4;
  const restLength = 1.8;

  const assets: Scene3DAssetInstance[] = [
    instance('ground', ground, [0, 0, 0]),
    instance('spring', springAsset, [0, anchorY, 0], { label: 'Lò xo đàn hồi', tone: 'neutral' }),
    instance('mass', massAsset, [0, anchorY - restLength - amplitude, 0], { label: 'Khối m', tone: 'warning' }),
  ];

  const steps = 28;
  const keyframes: Scene3DKeyframe[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = stamp(durationSec, i / steps);
    const disp = amplitude * Math.exp(-damping * t) * Math.cos(2 * Math.PI * frequency * t);
    const len = Math.max(0.6, restLength + disp);
    const scaleY = Number((len / 2).toFixed(3));
    const massY = Number((anchorY - len - 0.5).toFixed(3));
    keyframes.push({ target: 'spring', at: t, position: [0, anchorY - len * 0.5, 0], scale: [1, scaleY, 1] });
    keyframes.push({ target: 'mass', at: t, position: [0, massY, 0] });
  }

  const actions: Scene3DAction[] = [
    { at: 0, kind: 'highlight', target: 'mass' },
    { at: stamp(durationSec, 0.35), kind: 'annotate', target: 'spring', text: 'F = -k · Δx' },
  ];
  const camera: Scene3DCameraShot[] = [
    { at: 0, mode: 'lookAt', target: 'spring', yawDeg: 28, pitchDeg: 14, distance: 7.5 },
    { at: stamp(durationSec, 0.5), mode: 'lookAt', target: 'mass', yawDeg: 46, pitchDeg: 18, distance: 6.8 },
  ];
  const captions: Scene3DCaption[] = [
    { at: 0, text: `Dao động lò xo f = ${frequency.toFixed(1)} Hz, tắt dần = ${damping}` },
    { at: stamp(durationSec, 0.5), text: 'Lực đàn hồi luôn hướng về vị trí cân bằng' },
  ];
  return {
    title: meta.title,
    fallbackText: meta.fallbackText,
    misconceptionGuards: meta.misconceptionGuards,
    prefetch: ['physics.pendulum'],
    assets,
    keyframes,
    actions,
    camera,
    captions,
  };
};

const collision = (
  bindings: Record<string, unknown>,
  catalog: SceneAssetCatalog,
  durationSec: number
): Scene3DPatternBase | null => {
  const meta = SCENE_PATTERN_REGISTRY.collision;
  const striker = assetBinding(bindings, 'striker', 'physics.ball', meta.assetSlots[0].allowedAssets, catalog);
  const target = assetBinding(bindings, 'target', 'physics.mass', meta.assetSlots[1].allowedAssets, catalog);
  const ground = assetBinding(bindings, 'ground', 'env.ground', meta.assetSlots[2].allowedAssets, catalog);
  if (!striker || !target || !ground) return null;

  const speed = numberBinding(bindings, 'speed', 1.5, 10, 5.5);
  const restitution = numberBinding(bindings, 'restitution', 0, 1, 0.85);
  const impactAt = Math.min(durationSec * 0.7, Number((3 / speed).toFixed(2)));

  const assets: Scene3DAssetInstance[] = [
    instance('ground', ground, [0, 0, 0]),
    instance('striker', striker, [-3, 0.5, 0], { label: 'Vật tới (m₁)', tone: 'info' }),
    instance('target', target, [0, 0.5, 0], { label: 'Vật đứng yên (m₂)', tone: 'warning' }),
  ];
  const physics: Scene3DPhysics = {
    gravity: [0, -9.81, 0],
    bodies: [
      { target: 'striker', type: 'dynamic', material: { restitution, friction: 0.05 } },
      { target: 'target', type: 'dynamic', material: { restitution, friction: 0.05 } },
    ],
    initial: [{ target: 'striker', velocity: [speed, 0, 0] }],
  };
  const actions: Scene3DAction[] = [
    { at: 0, kind: 'release', target: 'striker' },
    { at: impactAt, kind: 'highlight', target: 'target' },
    { at: impactAt, kind: 'annotate', target: 'target', text: `Va chạm (e = ${restitution})` },
  ];
  const camera: Scene3DCameraShot[] = [
    { at: 0, mode: 'lookAt', target: 'striker', yawDeg: 24, pitchDeg: 18, distance: 10 },
    { at: impactAt, mode: 'lookAt', target: 'target', yawDeg: 40, pitchDeg: 22, distance: 8.5 },
  ];
  const captions: Scene3DCaption[] = [
    { at: 0, text: `Vật m₁ tiến tới với v₁ = ${speed} m/s` },
    { at: impactAt, text: 'Động lượng truyền sang m₂ ngay tại thời điểm va chạm' },
  ];
  return {
    title: meta.title,
    fallbackText: meta.fallbackText,
    misconceptionGuards: meta.misconceptionGuards,
    assets,
    physics,
    actions,
    camera,
    captions,
  };
};

const gradientDescent = (
  bindings: Record<string, unknown>,
  catalog: SceneAssetCatalog,
  durationSec: number
): Scene3DPatternBase | null => {
  const meta = SCENE_PATTERN_REGISTRY['gradient-descent'];
  const surface = assetBinding(bindings, 'surface', 'abstract.surface', meta.assetSlots[0].allowedAssets, catalog);
  const agent = assetBinding(bindings, 'agent', 'physics.ball', meta.assetSlots[1].allowedAssets, catalog);
  const goal = assetBinding(bindings, 'goal', 'util.marker', meta.assetSlots[2].allowedAssets, catalog);
  if (!surface || !agent || !goal) return null;

  const stepCount = Math.round(numberBinding(bindings, 'stepCount', 3, 8, 6));
  const lrLabel = stringBinding(bindings, 'learningRateLabel', 'η = 0.15');
  const assets: Scene3DAssetInstance[] = [
    instance('surface', surface, [0, 0, 0], { label: 'Mặt hàm mất mát J(θ)', tone: 'neutral' }),
    instance('agent', agent, [-2.8, 2.2, 2.2], { label: `θ (${lrLabel})`, tone: 'info' }),
    instance('goal', goal, [0, 0.08, 0], { label: 'Cực tiểu J*', tone: 'success' }),
  ];

  const keyframes: Scene3DKeyframe[] = [];
  for (let step = 0; step <= stepCount; step += 1) {
    const ratio = step / stepCount;
    const decay = Math.pow(1 - ratio, 1.5);
    const x = Number((-2.8 * decay).toFixed(3));
    const z = Number((2.2 * decay).toFixed(3));
    const y = Number((0.45 + 0.16 * (x * x + z * z)).toFixed(3));
    keyframes.push({ target: 'agent', at: stamp(durationSec, ratio), position: [x, y, z] });
  }

  const actions: Scene3DAction[] = [
    { at: 0, kind: 'highlight', target: 'agent' },
    { at: stamp(durationSec, 0.85), kind: 'annotate', target: 'goal', text: `Hội tụ sau ${stepCount} bước` },
  ];
  const camera: Scene3DCameraShot[] = [
    { at: 0, mode: 'lookAt', target: 'goal', yawDeg: 40, pitchDeg: 28, distance: 10 },
    { at: stamp(durationSec, 0.4), mode: 'follow', target: 'agent', yawDeg: 30, pitchDeg: 24, distance: 7 },
  ];
  const captions: Scene3DCaption[] = [
    { at: 0, text: `Cập nhật tham số ngược hướng −∇J(θ) với ${lrLabel}` },
    { at: stamp(durationSec, 0.75), text: 'Độ dốc giảm dần khi tiến gần vùng cực tiểu' },
  ];
  return {
    title: meta.title,
    fallbackText: meta.fallbackText,
    misconceptionGuards: meta.misconceptionGuards,
    prefetch: ['abstract.beam', 'abstract.node'],
    assets,
    keyframes,
    actions,
    camera,
    captions,
  };
};

const attentionFlow = (
  bindings: Record<string, unknown>,
  catalog: SceneAssetCatalog,
  durationSec: number
): Scene3DPatternBase | null => {
  const meta = SCENE_PATTERN_REGISTRY['attention-flow'];
  const node = assetBinding(bindings, 'node', 'abstract.node', meta.assetSlots[0].allowedAssets, catalog);
  const beam = assetBinding(bindings, 'beam', 'abstract.beam', meta.assetSlots[1].allowedAssets, catalog);
  if (!node || !beam) return null;

  const focusIndex = Math.round(numberBinding(bindings, 'focusIndex', 0, 2, 1));
  const weightLabel = stringBinding(bindings, 'weightLabel', 'α = 0.72');
  const keyPositions: readonly SceneVec3[] = [
    [-2.5, 2.4, 0],
    [0, 2.4, 0],
    [2.5, 2.4, 0],
  ];
  const assets: Scene3DAssetInstance[] = [
    instance('query', node, [0, 0.4, 0], { label: 'Query token', tone: 'info' }),
    instance('key0', node, keyPositions[0], { label: 'Key A', tone: focusIndex === 0 ? 'success' : 'neutral' }),
    instance('key1', node, keyPositions[1], { label: 'Key B', tone: focusIndex === 1 ? 'success' : 'neutral' }),
    instance('key2', node, keyPositions[2], { label: 'Key C', tone: focusIndex === 2 ? 'success' : 'neutral' }),
    instance('beam0', beam, [-1.25, 1.4, 0], {
      rotation: [0, 0, 128],
      scale: [2.8, focusIndex === 0 ? 1.5 : 0.45, focusIndex === 0 ? 1.5 : 0.45],
      tone: focusIndex === 0 ? 'success' : 'neutral',
    }),
    instance('beam1', beam, [0, 1.4, 0], {
      rotation: [0, 0, 90],
      scale: [2.0, focusIndex === 1 ? 1.5 : 0.45, focusIndex === 1 ? 1.5 : 0.45],
      tone: focusIndex === 1 ? 'success' : 'neutral',
    }),
    instance('beam2', beam, [1.25, 1.4, 0], {
      rotation: [0, 0, 52],
      scale: [2.8, focusIndex === 2 ? 1.5 : 0.45, focusIndex === 2 ? 1.5 : 0.45],
      tone: focusIndex === 2 ? 'success' : 'neutral',
    }),
  ];

  const focusKeyId = `key${focusIndex}`;
  const focusBeamId = `beam${focusIndex}`;
  const focusX = keyPositions[focusIndex][0];
  const keyframes: Scene3DKeyframe[] = [
    { target: focusKeyId, at: 0, position: keyPositions[focusIndex], scale: [1, 1, 1] },
    { target: focusKeyId, at: stamp(durationSec, 0.5), position: [focusX, 2.7, 0], scale: [1.28, 1.28, 1.28] },
    { target: focusKeyId, at: stamp(durationSec, 1), position: keyPositions[focusIndex], scale: [1, 1, 1] },
  ];
  const actions: Scene3DAction[] = [
    { at: 0, kind: 'highlight', target: 'query' },
    { at: stamp(durationSec, 0.35), kind: 'highlight', target: focusBeamId },
    { at: stamp(durationSec, 0.5), kind: 'annotate', target: focusKeyId, text: `Trọng số cao nhất (${weightLabel})` },
  ];
  const camera: Scene3DCameraShot[] = [
    { at: 0, mode: 'lookAt', target: 'key1', yawDeg: 18, pitchDeg: 12, distance: 8.5 },
    { at: stamp(durationSec, 0.45), mode: 'lookAt', target: focusKeyId, yawDeg: 32, pitchDeg: 16, distance: 7.2 },
  ];
  const captions: Scene3DCaption[] = [
    { at: 0, text: 'Query tính độ tương đồng với từng Key' },
    { at: stamp(durationSec, 0.45), text: `Softmax dồn trọng số (${weightLabel}) vào token liên quan` },
  ];
  return {
    title: meta.title,
    fallbackText: meta.fallbackText,
    misconceptionGuards: meta.misconceptionGuards,
    assets,
    keyframes,
    actions,
    camera,
    captions,
  };
};

const fieldLines = (
  bindings: Record<string, unknown>,
  catalog: SceneAssetCatalog,
  durationSec: number
): Scene3DPatternBase | null => {
  const meta = SCENE_PATTERN_REGISTRY['field-lines'];
  const source = assetBinding(bindings, 'source', 'abstract.node', meta.assetSlots[0].allowedAssets, catalog);
  const beam = assetBinding(bindings, 'beam', 'abstract.beam', meta.assetSlots[1].allowedAssets, catalog);
  const probe = assetBinding(bindings, 'probe', 'physics.ball', meta.assetSlots[2].allowedAssets, catalog);
  if (!source || !beam || !probe) return null;

  const polarity = bindings.polarity === 'negative' ? 'negative' : 'positive';
  const strength = numberBinding(bindings, 'strength', 1, 4, 2);
  const dirLabel = polarity === 'positive' ? 'Hướng ra xa (+)' : 'Hướng vào tâm (−)';

  const assets: Scene3DAssetInstance[] = [
    instance('source', source, [0, 1.4, 0], {
      label: polarity === 'positive' ? 'Nguồn +Q' : 'Nguồn −Q',
      tone: polarity === 'positive' ? 'warning' : 'info',
      scale: [1.2, 1.2, 1.2],
    }),
    instance('vec_right', beam, [1.5, 1.4, 0], { scale: [1.4, 0.8, 0.8], tone: 'success' }),
    instance('vec_left', beam, [-1.5, 1.4, 0], { rotation: [0, 180, 0], scale: [1.4, 0.8, 0.8], tone: 'success' }),
    instance('vec_front', beam, [0, 1.4, 1.5], { rotation: [0, -90, 0], scale: [1.4, 0.8, 0.8], tone: 'success' }),
    instance('vec_back', beam, [0, 1.4, -1.5], { rotation: [0, 90, 0], scale: [1.4, 0.8, 0.8], tone: 'success' }),
    instance('probe', probe, [polarity === 'positive' ? 1.4 : 4.2, 1.4, 0], {
      label: 'Hạt thử q⁺',
      tone: 'info',
      scale: [0.65, 0.65, 0.65],
    }),
  ];

  const startX = polarity === 'positive' ? 1.4 : 4.2;
  const endX = polarity === 'positive' ? Math.min(5, 2.2 + strength * 0.7) : 1.4;
  const keyframes: Scene3DKeyframe[] = [
    { target: 'probe', at: 0, position: [startX, 1.4, 0] },
    { target: 'probe', at: stamp(durationSec, 0.5), position: [(startX + endX) * 0.5, 1.4, 0] },
    { target: 'probe', at: stamp(durationSec, 1), position: [endX, 1.4, 0] },
  ];
  const actions: Scene3DAction[] = [
    { at: 0, kind: 'highlight', target: 'source' },
    { at: stamp(durationSec, 0.45), kind: 'highlight', target: 'probe' },
    { at: stamp(durationSec, 0.45), kind: 'annotate', target: 'probe', text: dirLabel },
  ];
  const camera: Scene3DCameraShot[] = [
    { at: 0, mode: 'lookAt', target: 'source', yawDeg: 32, pitchDeg: 28, distance: 9.5 },
    { at: stamp(durationSec, 0.45), mode: 'follow', target: 'probe', yawDeg: 44, pitchDeg: 22, distance: 7.5 },
  ];
  const captions: Scene3DCaption[] = [
    { at: 0, text: `Trường ${dirLabel}, cường độ quy ước = ${strength}` },
    { at: stamp(durationSec, 0.45), text: 'Hạt thử dương dịch chuyển theo chiều đường sức của trường' },
  ];
  return {
    title: meta.title,
    fallbackText: meta.fallbackText,
    misconceptionGuards: meta.misconceptionGuards,
    assets,
    keyframes,
    actions,
    camera,
    captions,
  };
};

const recursionLayers = (
  bindings: Record<string, unknown>,
  catalog: SceneAssetCatalog,
  durationSec: number
): Scene3DPatternBase | null => {
  const meta = SCENE_PATTERN_REGISTRY['recursion-layers'];
  const frame = assetBinding(bindings, 'frame', 'abstract.node', meta.assetSlots[0].allowedAssets, catalog);
  const pointer = assetBinding(bindings, 'pointer', 'util.marker', meta.assetSlots[1].allowedAssets, catalog);
  if (!frame || !pointer) return null;

  const depth = Math.round(numberBinding(bindings, 'depth', 2, 5, 4));
  const assets: Scene3DAssetInstance[] = [
    instance('pointer', pointer, [1.4, 0.4, 0], { label: 'Frame đang chạy', tone: 'warning' }),
  ];
  const keyframes: Scene3DKeyframe[] = [];

  for (let i = 0; i < depth; i += 1) {
    const id = `frame${i}`;
    const targetY = 0.4 + i * 0.9;
    const isBase = i === depth - 1;
    assets.push(
      instance(id, frame, [0, -0.8, 0], {
        label: isBase ? `f(${i}) — Base case` : `f(${i})`,
        tone: isBase ? 'success' : 'info',
        scale: [1.6 - i * 0.14, 0.45, 1.2 - i * 0.1],
      })
    );
    const pushAt = stamp(durationSec, (i / (depth * 2)) * 0.85);
    const unwindAt = stamp(durationSec, 0.55 + ((depth - 1 - i) / (depth * 2)) * 0.85);
    keyframes.push({ target: id, at: 0, position: [0, 0.35, 0], scale: [0.05, 0.05, 0.05] });
    keyframes.push({ target: id, at: pushAt, position: [0, targetY, 0], scale: [1.6 - i * 0.14, 0.45, 1.2 - i * 0.1] });
    keyframes.push({ target: id, at: Math.max(pushAt, unwindAt - 0.1), position: [0, targetY, 0] });
    keyframes.push({
      target: id,
      at: Math.min(durationSec, unwindAt + 0.25),
      position: [0, targetY + 0.3, 0],
      scale: [0.1, 0.1, 0.1],
    });
    keyframes.push({ target: 'pointer', at: pushAt, position: [1.4, targetY, 0] });
  }

  const actions: Scene3DAction[] = [
    { at: 0, kind: 'highlight', target: 'frame0' },
    {
      at: stamp(durationSec, 0.45),
      kind: 'annotate',
      target: `frame${depth - 1}`,
      text: 'Gặp điều kiện dừng (Base case)',
    },
  ];
  const camera: Scene3DCameraShot[] = [
    { at: 0, mode: 'lookAt', target: 'pointer', yawDeg: 28, pitchDeg: 18, distance: 8.5 },
    {
      at: stamp(durationSec, 0.55),
      mode: 'lookAt',
      target: `frame${depth - 1}`,
      yawDeg: 48,
      pitchDeg: 22,
      distance: 7.5,
    },
  ];
  const captions: Scene3DCaption[] = [
    { at: 0, text: `Đẩy ${depth} tầng gọi hàm lên call stack` },
    { at: stamp(durationSec, 0.55), text: 'Giải phóng tuần tự từ đỉnh stack trở về' },
  ];
  return {
    title: meta.title,
    fallbackText: meta.fallbackText,
    misconceptionGuards: meta.misconceptionGuards,
    assets,
    keyframes,
    actions,
    camera,
    captions,
  };
};

const sortingSwap = (
  bindings: Record<string, unknown>,
  catalog: SceneAssetCatalog,
  durationSec: number
): Scene3DPatternBase | null => {
  const meta = SCENE_PATTERN_REGISTRY['sorting-swap'];
  const bar = assetBinding(bindings, 'bar', 'physics.mass', meta.assetSlots[0].allowedAssets, catalog);
  const cursor = assetBinding(bindings, 'cursor', 'util.marker', meta.assetSlots[1].allowedAssets, catalog);
  if (!bar || !cursor) return null;

  const pairLabel = stringBinding(bindings, 'pairLabel', 'Hoán đổi (8, 3)');
  const heights = [0.8, 1.8, 0.95, 1.45];
  const assets: Scene3DAssetInstance[] = [
    instance('bar0', bar, [-2.4, heights[0] * 0.5, 0], { label: '2', tone: 'neutral', scale: [0.7, heights[0], 0.7] }),
    instance('bar1', bar, [-0.8, heights[1] * 0.5, 0], { label: '8', tone: 'warning', scale: [0.7, heights[1], 0.7] }),
    instance('bar2', bar, [0.8, heights[2] * 0.5, 0], { label: '3', tone: 'info', scale: [0.7, heights[2], 0.7] }),
    instance('bar3', bar, [2.4, heights[3] * 0.5, 0], { label: '6', tone: 'neutral', scale: [0.7, heights[3], 0.7] }),
    instance('cursor', cursor, [0, 0.05, 1.1], { label: pairLabel, tone: 'success' }),
  ];

  const keyframes: Scene3DKeyframe[] = [
    { target: 'bar1', at: 0, position: [-0.8, heights[1] * 0.5, 0] },
    { target: 'bar2', at: 0, position: [0.8, heights[2] * 0.5, 0] },
    { target: 'bar1', at: stamp(durationSec, 0.3), position: [-0.8, heights[1] * 0.5 + 0.5, 0.7] },
    { target: 'bar2', at: stamp(durationSec, 0.3), position: [0.8, heights[2] * 0.5 + 0.5, -0.7] },
    { target: 'bar1', at: stamp(durationSec, 0.65), position: [0.8, heights[1] * 0.5 + 0.5, 0.7] },
    { target: 'bar2', at: stamp(durationSec, 0.65), position: [-0.8, heights[2] * 0.5 + 0.5, -0.7] },
    { target: 'bar1', at: stamp(durationSec, 0.9), position: [0.8, heights[1] * 0.5, 0] },
    { target: 'bar2', at: stamp(durationSec, 0.9), position: [-0.8, heights[2] * 0.5, 0] },
  ];
  const actions: Scene3DAction[] = [
    { at: stamp(durationSec, 0.2), kind: 'highlight', target: 'bar1' },
    { at: stamp(durationSec, 0.2), kind: 'highlight', target: 'bar2' },
    { at: stamp(durationSec, 0.5), kind: 'annotate', target: 'cursor', text: pairLabel },
  ];
  const camera: Scene3DCameraShot[] = [
    { at: 0, mode: 'lookAt', target: 'cursor', yawDeg: 18, pitchDeg: 18, distance: 8.5 },
    { at: stamp(durationSec, 0.55), mode: 'lookAt', target: 'cursor', yawDeg: -18, pitchDeg: 22, distance: 8.0 },
  ];
  const captions: Scene3DCaption[] = [
    { at: 0, text: `So sánh cặp phần tử: ${pairLabel}` },
    { at: stamp(durationSec, 0.65), text: 'Đưa phần tử lớn hơn sang phải để giữ thứ tự tăng dần' },
  ];
  return {
    title: meta.title,
    fallbackText: meta.fallbackText,
    misconceptionGuards: meta.misconceptionGuards,
    assets,
    keyframes,
    actions,
    camera,
    captions,
  };
};

/**
 * Expands a host-owned explanation pattern into a bounded scene base. The model
 * chooses a pattern id and typed bindings only; it never supplies geometry.
 */
export const expandScenePattern = (
  pattern: string,
  rawBindings: unknown,
  catalog: SceneAssetCatalog,
  durationSec = 6
): Scene3DPatternBase | null => {
  const bindings = rawBindings === undefined ? {} : record(rawBindings);
  if (!bindings) return null;
  switch (pattern) {
    case 'projectile':
      return projectile(bindings, catalog, durationSec);
    case 'free-fall':
      return freeFall(bindings, catalog, durationSec);
    case 'pendulum':
      return pendulum(bindings, catalog, durationSec);
    case 'orbit':
      return orbit(bindings, catalog, durationSec);
    case 'spring':
      return spring(bindings, catalog, durationSec);
    case 'collision':
      return collision(bindings, catalog, durationSec);
    case 'gradient-descent':
      return gradientDescent(bindings, catalog, durationSec);
    case 'attention-flow':
      return attentionFlow(bindings, catalog, durationSec);
    case 'field-lines':
      return fieldLines(bindings, catalog, durationSec);
    case 'recursion-layers':
      return recursionLayers(bindings, catalog, durationSec);
    case 'sorting-swap':
      return sortingSwap(bindings, catalog, durationSec);
    default:
      return null;
  }
};
