import { describe, expect, it } from 'vitest';
import { planVisualExplanation } from '@/common/chat/visualExplanationPlanner';

describe('visual explanation planner', () => {
  it('uses diagrams for governed system architecture', () => {
    const result = planVisualExplanation('Giải thích kiến trúc IPC và security boundary');
    expect(result.primary).toBe('diagram');
    expect(result.supporting).toContain('sequence');
    expect(result.exportFormats).toContain('svg');
  });

  it('uses a plan before a 3D walkthrough for home layout', () => {
    const result = planVisualExplanation('Bố trí nhà 5x20 có giếng trời và thông gió');
    expect(result.primary).toBe('floor-plan');
    expect(result.supporting).toContain('scene3d');
    expect(result.requiresAssumptions).toBe(true);
  });

  it('uses a manipulable simulation for gravity-turn learning', () => {
    const result = planVisualExplanation('Tại sao tên lửa nghiêng dần khi vào quỹ đạo?');
    expect(result.primary).toBe('microsim');
    expect(result.learningActions).toEqual(expect.arrayContaining(['predict', 'manipulate']));
    expect(result.exportFormats).toContain('video');
  });
});