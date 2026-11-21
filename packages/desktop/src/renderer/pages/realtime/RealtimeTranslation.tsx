import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  enableLocalLanguagePack,
  localTranslationState,
  translateLocally,
  type LocalTranslationState,
} from './services/localTranslation';

const KEY = 'tomni.realtime.translateVi.v1';
export const LOCAL_TRANSLATION_CHANGED = 'tomni-realtime-translation-changed';
const readPreference = (language: string): boolean => {
  try {
    const saved = window.localStorage.getItem(KEY);
    return saved === null ? language.startsWith('vi') : saved === 'true';
  } catch {
    return language.startsWith('vi');
  }
};
export const useRealtimeTranslation = (): boolean => {
  const { i18n } = useTranslation();
  const [enabled, setEnabled] = useState(() => readPreference(i18n.language));
  useEffect(() => {
    const changed = (): void => setEnabled(readPreference(i18n.language));
    window.addEventListener(LOCAL_TRANSLATION_CHANGED, changed);
    return () => window.removeEventListener(LOCAL_TRANSLATION_CHANGED, changed);
  }, [i18n.language]);
  return enabled;
};
const changePreference = (enabled: boolean): void => {
  try {
    window.localStorage.setItem(KEY, String(enabled));
  } catch {
    /* Optional storage. */
  }
  window.dispatchEvent(new Event(LOCAL_TRANSLATION_CHANGED));
};

export const RealtimeTranslationToolbar: React.FC = () => {
  const { t } = useTranslation();
  const active = useRealtimeTranslation();
  const [status, setStatus] = useState<LocalTranslationState | 'checking'>('checking');
  const [installing, setInstalling] = useState(false);
  useEffect(() => {
    let valid = true;
    void localTranslationState().then((state) => {
      if (valid) setStatus(state);
    });
    return () => {
      valid = false;
    };
  }, []);
  const install = async (): Promise<void> => {
    setInstalling(true);
    try {
      const ready = await enableLocalLanguagePack();
      setStatus(ready ? 'available' : 'unavailable');
      if (ready) window.dispatchEvent(new Event(LOCAL_TRANSLATION_CHANGED));
    } finally {
      setInstalling(false);
    }
  };
  return (
    <div className='realtime-translation-toolbar' data-testid='realtime-local-translation'>
      <label className='realtime-source-check'>
        <input type='checkbox' checked={active} onChange={(event) => changePreference(event.target.checked)} />
        <span>{t('news.hub.custom.translateViFree')}</span>
      </label>
      {active && status === 'checking' && (
        <small className='realtime-metadata'>{t('news.hub.custom.checkingOfflineTranslator')}</small>
      )}
      {active && status === 'available' && (
        <small className='realtime-metadata'>{t('news.hub.custom.translatorReady')}</small>
      )}
      {active && status === 'download-required' && (
        <button type='button' className='realtime-action' disabled={installing} onClick={() => void install()}>
          {installing ? t('news.refreshing') : t('news.hub.custom.installOfflineLanguage')}
        </button>
      )}
      {active && status === 'unavailable' && (
        <small role='status' className='realtime-metadata'>
          {t('news.hub.custom.offlineTranslatorUnavailable')}
        </small>
      )}
    </div>
  );
};

/** Renders real machine translations only. If unavailable, preserves publisher text verbatim. */
export const TranslatedNewsText: React.FC<{
  original: string;
  tag?: 'span' | 'p';
  enabled?: boolean;
}> = ({ original, tag = 'span', enabled }) => {
  const { t } = useTranslation();
  const globalEnabled = useRealtimeTranslation();
  const shouldTranslate = (enabled ?? globalEnabled) && original.trim().length > 0;
  const [translated, setTranslated] = useState<{ source: string; value: string } | undefined>();
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const refresh = (): void => setRevision((value) => value + 1);
    window.addEventListener(LOCAL_TRANSLATION_CHANGED, refresh);
    return () => window.removeEventListener(LOCAL_TRANSLATION_CHANGED, refresh);
  }, []);
  useEffect(() => {
    let active = true;
    if (shouldTranslate) {
      void translateLocally(original).then((result) => {
        if (active) setTranslated(result ? { source: original, value: result } : undefined);
      });
    }
    return () => {
      active = false;
    };
  }, [original, shouldTranslate, revision]);
  const visible = shouldTranslate && translated?.source === original ? translated.value : original;
  const label = shouldTranslate && translated?.source === original;
  if (tag === 'p')
    return (
      <p>
        {visible}
        {label && <small className='realtime-translation-tag'> · {t('news.hub.custom.machineTranslated')}</small>}
      </p>
    );
  return (
    <span>
      {visible}
      {label && <small className='realtime-translation-tag'> · {t('news.hub.custom.machineTranslated')}</small>}
    </span>
  );
};
