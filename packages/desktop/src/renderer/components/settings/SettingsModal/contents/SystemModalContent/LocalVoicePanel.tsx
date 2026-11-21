/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import {
  LOCAL_TTS_SPEED_MAX,
  LOCAL_TTS_SPEED_MIN,
  LOCAL_TTS_STEPS,
  LOCAL_TTS_VOICES,
  type LocalTtsConfig,
  type LocalTtsEngine,
  type LocalTtsModelStatus,
  type LocalTtsStatus,
  type LocalTtsSteps,
  type LocalTtsVoice,
} from '@/common/types/provider/localVoice';
import { Button, Progress, Select, Switch } from '@arco-design/web-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import PreferenceRow from './PreferenceRow';

const PREVIEW_TEXT: Record<string, string> = {
  vi: 'Xin chào, đây là giọng đọc được tạo ngay trên máy của bạn.',
  en: 'Hello, this is narration generated on your device.',
};

const ENGINE_LABEL: Record<LocalTtsEngine, string> = {
  supertonic3: 'Supertonic 3',
  korva: 'KorvaTTS',
};

const formatBytes = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const megabytes = bytes / (1024 * 1024);
  return `${megabytes >= 100 ? Math.round(megabytes) : megabytes.toFixed(1)} MB`;
};

const baseLanguage = (language: string): string => language.toLowerCase().split(/[-_]/)[0] ?? 'en';

const stateLabelKey = (state: LocalTtsModelStatus['state']): string => {
  switch (state) {
    case 'ready':
      return 'localVoice.stateReady';
    case 'installing':
      return 'localVoice.stateInstalling';
    case 'verifying':
      return 'localVoice.stateVerifying';
    case 'error':
      return 'localVoice.stateError';
    default:
      return 'localVoice.stateNotInstalled';
  }
};

/**
 * Advanced narration-voice settings. Model files are only fetched from the
 * pinned manifest after the user presses Download; the preview button is an
 * explicit user action and never runs during idle.
 */
const LocalVoicePanel: React.FC = () => {
  const { t, i18n } = useTranslation();
  const [status, setStatus] = useState<LocalTtsStatus | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const refresh = useCallback(async () => {
    const next = await ipcBridge.localTts.getStatus.invoke();
    setStatus(next);
  }, []);

  useEffect(() => {
    let active = true;
    void refresh().catch((): undefined => undefined);
    const unsubscribe = ipcBridge.localTts.changed.on((next) => {
      if (active) setStatus(next);
    });
    return () => {
      active = false;
      unsubscribe();
      audioRef.current?.pause();
      audioRef.current = null;
    };
  }, [refresh]);

  const run = async (key: string, action: () => Promise<void>): Promise<void> => {
    setBusy(key);
    setError(null);
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(null);
    }
  };

  const patchConfig = (patch: Partial<LocalTtsConfig>): Promise<void> =>
    run('config', async () => {
      const next = await ipcBridge.localTts.setConfig.invoke(patch);
      setStatus((previous) => (previous ? { ...previous, config: next } : previous));
    });

  const config = status?.config;
  const models = status?.models ?? [];
  const installedModels = models.filter((model) => model.state === 'ready');
  const activeModel = installedModels[0] ?? models.find((model) => model.available) ?? null;
  const voiceOptions = (activeModel?.voices.length ? activeModel.voices : LOCAL_TTS_VOICES).map((voice) => ({
    label: voice === 'F1' ? t('localVoice.voiceFemale') : t('localVoice.voiceMale'),
    value: voice,
  }));

  const engineOptions = [
    { label: t('localVoice.engineAuto'), value: 'auto' },
    { label: ENGINE_LABEL.supertonic3, value: 'supertonic3' },
    {
      label: ENGINE_LABEL.korva,
      value: 'korva',
      disabled: !models.find((model) => model.engine === 'korva')?.available,
    },
  ];

  const preview = (): Promise<void> =>
    run('preview', async () => {
      const language = baseLanguage(i18n.language);
      const text = PREVIEW_TEXT[language] ?? PREVIEW_TEXT.en;
      const result = await ipcBridge.localTts.synthesize.invoke({
        text,
        language: language in PREVIEW_TEXT ? language : 'en',
      });
      audioRef.current?.pause();
      const audio = new Audio(`data:${result.mimeType};base64,${result.base64}`);
      audioRef.current = audio;
      await audio.play();
    });

  return (
    <div className='px-[12px] md:px-[32px] py-16px bg-2 rd-16px space-y-12px' data-testid='local-voice-panel'>
      <div className='flex items-center justify-between'>
        <div className='text-16px text-t-primary font-600'>{t('localVoice.title')}</div>
        <Button size='mini' onClick={() => void run('refresh', refresh)}>
          {t('localVoice.refresh')}
        </Button>
      </div>
      <div className='text-12px text-t-tertiary'>{t('localVoice.explainer')}</div>

      <div className='divide-y divide-border-2'>
        <PreferenceRow label={t('localVoice.enable')} description={t('localVoice.enableDesc')}>
          <Switch
            data-testid='local-voice-enabled'
            disabled={busy !== null || !config}
            checked={config?.enabled === true}
            onChange={(enabled) => void patchConfig({ enabled })}
          />
        </PreferenceRow>
        <PreferenceRow label={t('localVoice.engine')} description={t('localVoice.engineDesc')}>
          <Select
            size='mini'
            className='w-160px'
            value={config?.engine ?? 'auto'}
            options={engineOptions}
            disabled={busy !== null || !config}
            onChange={(value) => void patchConfig({ engine: value as LocalTtsConfig['engine'] })}
          />
        </PreferenceRow>
        <PreferenceRow label={t('localVoice.voice')} description={t('localVoice.voiceDesc')}>
          <Select
            size='mini'
            className='w-160px'
            value={config?.voice ?? 'F1'}
            options={voiceOptions}
            disabled={busy !== null || !config}
            onChange={(value) => void patchConfig({ voice: value as LocalTtsVoice })}
          />
        </PreferenceRow>
        <PreferenceRow label={t('localVoice.speed')} description={t('localVoice.speedDesc')}>
          <Select
            size='mini'
            className='w-120px'
            value={String(config?.speed ?? 1)}
            options={[
              { label: '0.9x', value: '0.9' },
              { label: '1.0x', value: '1' },
              { label: '1.1x', value: '1.1' },
              { label: '1.2x', value: '1.2' },
            ]}
            disabled={busy !== null || !config}
            onChange={(value) =>
              void patchConfig({ speed: Math.min(LOCAL_TTS_SPEED_MAX, Math.max(LOCAL_TTS_SPEED_MIN, Number(value))) })
            }
          />
        </PreferenceRow>
        <PreferenceRow label={t('localVoice.steps')} description={t('localVoice.stepsDesc')}>
          <Select
            size='mini'
            className='w-160px'
            value={String(config?.steps ?? 8)}
            options={[
              { label: t('localVoice.stepsFast'), value: String(LOCAL_TTS_STEPS[0]) },
              { label: t('localVoice.stepsQuality'), value: String(LOCAL_TTS_STEPS[1]) },
            ]}
            disabled={busy !== null || !config}
            onChange={(value) => void patchConfig({ steps: Number(value) as LocalTtsSteps })}
          />
        </PreferenceRow>
        <PreferenceRow label={t('localVoice.preview')} description={t('localVoice.previewDesc')}>
          <Button
            size='mini'
            loading={busy === 'preview'}
            disabled={installedModels.length === 0}
            onClick={() => void preview()}
          >
            {t('localVoice.previewAction')}
          </Button>
        </PreferenceRow>
      </div>

      <div className='border-t border-border-2 pt-12px space-y-8px'>
        {models.map((model) => (
          <div key={model.engine} className='space-y-4px' data-testid={`local-voice-model-${model.engine}`}>
            <div className='flex items-center justify-between gap-8px'>
              <div className='text-13px text-t-primary font-600'>{ENGINE_LABEL[model.engine]}</div>
              <div className='flex items-center gap-8px'>
                <span className='text-12px text-t-secondary'>{t(stateLabelKey(model.state))}</span>
                {model.available ? (
                  <span className='text-12px text-t-tertiary'>
                    {`${formatBytes(model.installedBytes)} / ${formatBytes(model.totalBytes)}`}
                  </span>
                ) : (
                  <span className='text-12px text-t-tertiary'>{t('localVoice.unavailable')}</span>
                )}
                {model.state === 'installing' ? (
                  <Button
                    size='mini'
                    onClick={() =>
                      void run(`cancel-${model.engine}`, async () => {
                        await ipcBridge.localTts.cancelInstall.invoke({ engine: model.engine });
                      })
                    }
                  >
                    {t('localVoice.cancel')}
                  </Button>
                ) : model.state === 'ready' ? (
                  <Button
                    size='mini'
                    status='danger'
                    loading={busy === `remove-${model.engine}`}
                    onClick={() =>
                      void run(`remove-${model.engine}`, async () => {
                        await ipcBridge.localTts.remove.invoke({ engine: model.engine });
                      })
                    }
                  >
                    {t('localVoice.remove')}
                  </Button>
                ) : (
                  <Button
                    size='mini'
                    type='primary'
                    disabled={!model.available}
                    loading={busy === `install-${model.engine}`}
                    onClick={() =>
                      void run(`install-${model.engine}`, async () => {
                        await ipcBridge.localTts.install.invoke({ engine: model.engine });
                      })
                    }
                  >
                    {t('localVoice.download')}
                  </Button>
                )}
              </div>
            </div>
            {model.state === 'installing' && model.progress ? (
              <Progress
                size='small'
                percent={model.totalBytes > 0 ? Math.floor((model.installedBytes / model.totalBytes) * 100) : 0}
                formatText={(percent) => `${percent ?? 0}%`}
              />
            ) : null}
            {model.error ? <div className='text-12px text-t-tertiary'>{model.error}</div> : null}
          </div>
        ))}
        <div className='text-12px text-t-tertiary'>
          {t('localVoice.diskFree')}:{' '}
          {status?.diskFreeBytes === null || status?.diskFreeBytes === undefined
            ? t('localVoice.unknown')
            : formatBytes(status.diskFreeBytes)}
        </div>
        <div className='text-12px text-t-tertiary'>
          {t('localVoice.worker')}: {status?.worker ?? t('localVoice.unknown')}
        </div>
      </div>

      {error ? (
        <div className='text-12px text-t-tertiary' data-testid='local-voice-error'>
          {t('localVoice.error')}: {error}
        </div>
      ) : null}
    </div>
  );
};

export default LocalVoicePanel;
