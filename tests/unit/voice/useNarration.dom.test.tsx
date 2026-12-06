/** @vitest-environment jsdom */
import React from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import useNarration, {
  normalizeNarrationText,
  pickNarrationVoice,
  resolveSpokenLanguage,
} from '@/renderer/hooks/system/useNarration';

const { getStatus, changedOn, synthesize } = vi.hoisted(() => ({
  getStatus: vi.fn().mockResolvedValue({
    config: { mode: 'system', voice: '', speed: 1, steps: 5 },
    models: {},
  }),
  changedOn: vi.fn(() => () => undefined),
  synthesize: vi.fn(),
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    localTts: {
      getStatus: { invoke: getStatus },
      changed: { on: changedOn },
      synthesize: { invoke: synthesize },
    },
  },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ i18n: { language: 'en-US' } }),
}));

type MockVoice = SpeechSynthesisVoice;

const makeVoice = (name: string, lang: string, opts?: { localService?: boolean; default?: boolean }): MockVoice =>
  ({
    name,
    lang,
    localService: opts?.localService ?? true,
    default: opts?.default ?? false,
    voiceURI: name,
  }) as MockVoice;

class FakeUtterance {
  text: string;
  lang = '';
  voice: SpeechSynthesisVoice | null = null;
  rate = 1;
  pitch = 1;
  private listeners = new Map<string, Set<() => void>>();

  constructor(text: string) {
    this.text = text;
  }

  addEventListener(type: string, cb: () => void) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)?.add(cb);
  }

  dispatch(type: string) {
    for (const cb of this.listeners.get(type) ?? []) cb();
  }
}

let spokenUtterances: FakeUtterance[] = [];
let mockVoices: MockVoice[] = [];
const cancelMock = vi.fn();

beforeEach(() => {
  spokenUtterances = [];
  mockVoices = [
    makeVoice('Microsoft David Desktop', 'en-US', { default: true }),
    makeVoice('eSpeak vi', 'vi', { localService: true }),
    makeVoice('Microsoft HoaiMy Online (Natural)', 'vi-VN', { localService: false }),
  ];
  cancelMock.mockClear();
  localStorage.clear();

  Object.defineProperty(window, 'SpeechSynthesisUtterance', {
    writable: true,
    configurable: true,
    value: FakeUtterance,
  });

  Object.defineProperty(window, 'speechSynthesis', {
    writable: true,
    configurable: true,
    value: {
      getVoices: () => mockVoices,
      addEventListener: vi.fn(),
      cancel: cancelMock,
      speak: (utterance: FakeUtterance) => {
        spokenUtterances.push(utterance);
      },
    },
  });
});

afterEach(() => {
  cleanup();
});

describe('useNarration helpers', () => {
  it('auto-detects Vietnamese script even under an English UI locale', () => {
    expect(resolveSpokenLanguage('Gia tốc rơi tự do là 9,8 m/s²', 'en-US')).toBe('vi-VN');
    expect(resolveSpokenLanguage('Projectile motion under gravity', 'en-US')).toBe('en-US');
    expect(resolveSpokenLanguage('Projectile motion', 'vi-VN')).toBe('vi-VN');
  });

  it('normalizes physics and math notation cleanly for speech', () => {
    expect(normalizeNarrationText('g ≈ 9.81 m/s², v₀ = 10 m/s, góc 45°, F × d → ΔE − Q')).toBe(
      'g xấp xỉ 9.81 mét trên giây bình phương, v0 = 10 mét trên giây, góc 45 độ, F nhân d sang ΔE - Q'
    );
  });

  it('prefers Natural/Neural locale voices and returns null when no locale voice matches', () => {
    const viVoice = pickNarrationVoice(mockVoices, 'vi-VN');
    expect(viVoice?.name).toBe('Microsoft HoaiMy Online (Natural)');

    const missing = pickNarrationVoice([makeVoice('Microsoft David', 'en-US')], 'vi-VN');
    expect(missing).toBeNull();
  });
});

describe('useNarration hook lifecycle', () => {
  it('speaks normalized Vietnamese text with the best voice and notifies onEnd once completed or stopped', () => {
    const { result } = renderHook(() => useNarration());
    expect(result.current.supported).toBe(true);

    act(() => {
      result.current.setEnabled(true);
    });
    expect(result.current.enabled).toBe(true);

    const onEnd = vi.fn();
    let started = false;
    act(() => {
      started = result.current.speak('Gia tốc g ≈ 9.81 m/s²', { onEnd });
    });

    expect(started).toBe(true);
    expect(spokenUtterances).toHaveLength(1);
    expect(spokenUtterances[0].text).toBe('Gia tốc g xấp xỉ 9.81 mét trên giây bình phương');
    expect(spokenUtterances[0].voice?.name).toBe('Microsoft HoaiMy Online (Natural)');
    expect(spokenUtterances[0].lang).toBe('vi-VN');

    act(() => {
      spokenUtterances[0].dispatch('end');
    });
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onEnd).toHaveBeenCalledWith('ended');

    const onStopped = vi.fn();
    act(() => {
      result.current.speak('Nhịp một đang chạy', { onEnd: onStopped });
    });
    act(() => {
      result.current.stop();
    });
    expect(onStopped).toHaveBeenCalledTimes(1);
    expect(onStopped).toHaveBeenCalledWith('stopped');
  });
});
