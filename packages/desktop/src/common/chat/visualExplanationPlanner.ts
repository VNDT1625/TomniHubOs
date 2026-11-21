/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

/** A bounded, explainability-first recommendation. It never grants capabilities
 * or generates executable renderer data; the chat model still emits validated
 * host-owned rich-ui contracts. */
export type VisualLearningAction = 'observe' | 'manipulate' | 'compare' | 'derive' | 'predict';
export type VisualMedium = 'diagram' | 'sequence' | 'motion' | 'microsim' | 'floor-plan' | 'scene3d' | 'lesson';

export type VisualExplanationPlan = Readonly<{
  primary: VisualMedium;
  supporting: readonly VisualMedium[];
  learningActions: readonly VisualLearningAction[];
  rationale: string;
  exportFormats: readonly ('html' | 'video' | 'image' | 'svg' | 'pdf')[];
  requiresAssumptions: boolean;
}>;

const plan = (
  primary: VisualMedium,
  supporting: readonly VisualMedium[],
  learningActions: readonly VisualLearningAction[],
  rationale: string,
  exportFormats: VisualExplanationPlan['exportFormats'],
  requiresAssumptions = false
): VisualExplanationPlan => ({ primary, supporting, learningActions, rationale, exportFormats, requiresAssumptions });

/**
 * Conservative routing for the MVP. Signals choose an explanatory action rather
 * than treating Scene3D as a default. Ambiguous prompts fall back to a lesson.
 */
export const planVisualExplanation = (request: string): VisualExplanationPlan => {
  const input = request.toLocaleLowerCase('vi-VN');
  if (/(architecture|kiến trúc|c4|service|api|ipc|sequence|trình tự|boundary|luồng.*hệ thống)/iu.test(input))
    return plan('diagram', ['sequence', 'lesson'], ['observe', 'compare'], 'System structure and trust boundaries are clearer as diagrams before animation.', ['html', 'image', 'svg', 'pdf']);
  if (/(nhà|mặt bằng|floor plan|lô đất|phòng ngủ|giếng trời|thông gió|bố trí)/iu.test(input))
    return plan('floor-plan', ['diagram', 'scene3d'], ['compare', 'observe'], 'Spatial decisions need a scaled plan and circulation before a walkthrough.', ['html', 'image', 'svg', 'pdf'], true);
  if (/(thử|điều chỉnh|tham số|mô phỏng|simulation|predict|dự đoán|nếu.*thay đổi|quỹ đạo|tên lửa|lực|vật lý)/iu.test(input))
    return plan('microsim', ['motion', 'scene3d', 'lesson'], ['predict', 'manipulate', 'observe'], 'The learner should change a bounded parameter and inspect linked observations.', ['html', 'video'], true);
  if (/(chứng minh|derive|đạo hàm|tích phân|phương trình|toán|math|biến đổi)/iu.test(input))
    return plan('motion', ['lesson'], ['derive', 'observe'], 'A staged transform makes symbolic changes inspectable without executable code.', ['html', 'video']);
  if (/(3d|không gian|spatial|cắt lớp|cutaway|cơ cấu|anatomy|giải phẫu)/iu.test(input))
    return plan('scene3d', ['diagram', 'lesson'], ['observe', 'compare'], 'Use a bounded 3D scene only when spatial relationships are the claim.', ['html', 'video']);
  return plan('lesson', ['diagram'], ['observe'], 'Start with a progressive lesson; add a specialised renderer only when it clarifies a claim.', ['html']);
};

export const VISUAL_EXPLANATION_GUIDANCE = String.raw`[TomniVisualExplanationV3]
Before authoring a visual answer, diagnose the learning action: observe, manipulate, compare, derive, or predict. Select the representation by semantic fit, never by renderer availability or keywords alone. Scene3D is secondary to a floor plan for home layout, and secondary to vector/microsim views for physics. Architecture requires a bounded diagram plus a sequence/trust-boundary overlay; do not use Scene3D. A simulation must state its assumptions, expose only bounded controls, show observable outcomes, and ask for a prediction before revealing a conclusion. Use reviewed host-owned tomni-ui contracts only: never HTML, SVG, Canvas, Mermaid, WebGL, scripts, URLs, or arbitrary code. Every visual answer must include accurate fallbackText and be exportable through the host's official Export HTML action; use motion/scene3d only when a timeline would materially clarify the answer and its media export is available. Do not claim a renderer, model, numerical precision, asset, or export format that is not present in the host.`;