import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  isLikelyEnglish,
  localTranslationState,
  resetLocalTranslationForTests,
  translateLocally,
} from '../../../packages/desktop/src/renderer/pages/realtime/services/localTranslation';
import {
  RealtimeTranslationToolbar,
  TranslatedNewsText,
} from '../../../packages/desktop/src/renderer/pages/realtime/RealtimeTranslation';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'vi-VN' } }),
}));
beforeEach(() => {
  window.localStorage.clear();
  resetLocalTranslationForTests();
  Reflect.deleteProperty(window, 'Translator');
});
afterEach(() => {
  cleanup();
  resetLocalTranslationForTests();
  Reflect.deleteProperty(window, 'Translator');
});
describe('Realtime free on-device translation', () => {
  it('keeps original publisher text when offline engine is unavailable, with no network fallback', async () => {
    expect(isLikelyEnglish('Tin tức mới về kinh tế')).toBe(false);
    expect(await localTranslationState()).toBe('unavailable');
    expect(await translateLocally('Research suggests a new method')).toBeUndefined();
    render(
      <>
        <RealtimeTranslationToolbar />
        <TranslatedNewsText original='Research suggests a new method' />
      </>
    );
    expect(screen.getByText('Research suggests a new method')).toBeTruthy();
    expect(await screen.findByRole('status')).toHaveTextContent('offlineTranslatorUnavailable');
  });
  it('translates with only the injected local browser engine and reuses cached translations', async () => {
    const translate = vi.fn(async () => 'Nghiên cứu đề xuất phương pháp mới');
    const create = vi.fn(async () => ({ translate }));
    Object.defineProperty(window, 'Translator', {
      configurable: true,
      value: {
        availability: vi.fn(async () => 'available'),
        create,
      },
    });
    render(
      <>
        <RealtimeTranslationToolbar />
        <TranslatedNewsText original='Research suggests a new method' />
      </>
    );
    expect(await screen.findByText(/Nghiên cứu đề xuất phương pháp mới/)).toBeTruthy();
    expect(screen.getByText(/machineTranslated/)).toBeTruthy();
    expect(await translateLocally('Research suggests a new method')).toBe('Nghiên cứu đề xuất phương pháp mới');
    expect(create).toHaveBeenCalledTimes(1);
    expect(translate).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('checkbox'));
    expect(screen.getByText('Research suggests a new method')).toBeTruthy();
  });
  it('does not download a language pack until user explicitly clicks the install control', async () => {
    const create = vi.fn(async () => ({ translate: async () => 'Một bản dịch offline' }));
    Object.defineProperty(window, 'Translator', {
      configurable: true,
      value: {
        availability: vi.fn(async () => 'downloadable'),
        create,
      },
    });
    render(<RealtimeTranslationToolbar />);
    expect(await screen.findByRole('button', { name: 'news.hub.custom.installOfflineLanguage' })).toBeTruthy();
    expect(await translateLocally('This article describes technology')).toBeUndefined();
    expect(create).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'news.hub.custom.installOfflineLanguage' }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(await translateLocally('This article describes technology')).toBe('Một bản dịch offline');
    expect(await localTranslationState()).toBe('available');
  });
});
