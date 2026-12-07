import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { configService } from '@/common/config/configService';
import { supportsMediaModel } from '@/common/config/providerMediaCapabilities';
import { useProvidersQuery } from '@/renderer/hooks/agent/useModelProviderList';
import {
  MEDIA_MODALITIES,
  mediaReferenceKey,
  parseMediaDefaults,
  type MediaDefaults,
  type MediaModality,
} from './mediaDefaultsContract';

const CONFIG_KEY = 'ai.mediaModelDefaults';
const LABELS = {
  image: 'Image',
  video: 'Video',
  audioGeneration: 'Audio generation',
  tts: 'Text to speech (TTS)',
  stt: 'Speech to text (STT)',
};

/** Only expose model/provider combinations with a brokered media transport. */
export default function MediaModelDefaults(): React.JSX.Element {
  const { t } = useTranslation();
  const { data, error: catalogError, mutate } = useProvidersQuery();
  const [defaults, setDefaults] = useState<MediaDefaults>({});
  const [state, setState] = useState<'loading' | 'ready' | 'saving' | 'saved' | 'loadError' | 'saveError'>('loading');
  const busy = useRef(false);
  const mounted = useRef(false);
  const [attempt, setAttempt] = useState(0);
  const optionsByModality = useMemo(() => {
    const result = {} as Record<MediaModality, Array<{ reference: NonNullable<MediaDefaults[MediaModality]>; value: string; label: string }>>;
    for (const modality of MEDIA_MODALITIES) {
      result[modality] = (data ?? [])
        .filter((provider) => provider.enabled !== false)
        .flatMap((provider) =>
          [...new Set(provider.models)]
            .filter((modelId) => provider.model_enabled?.[modelId] !== false)
            .filter((modelId) => {
              if (modality === 'image') return true;
              if (modality === 'tts' && provider.platform?.toLowerCase() === 'elevenlabs') return false;
              return supportsMediaModel(provider.platform, modality, modelId);
            })
            .flatMap((modelId) => {
              try {
                const reference = parseMediaDefaults({ image: { providerId: provider.id, modelId } }).image;
                return reference
                  ? [{ reference, value: mediaReferenceKey(reference), label: `${provider.name} / ${modelId}` }]
                  : [];
              } catch {
                return [];
              }
            })
        );
    }
    return result;
  }, [data]);
  const hasAnyOptions = MEDIA_MODALITIES.some((modality) => optionsByModality[modality].length > 0);

  useEffect(() => {
    mounted.current = true;
    let active = true;
    setState('loading');
    void configService
      .whenReady()
      .then(() => configService.refresh(CONFIG_KEY))
      .then((value) => {
        const parsed = parseMediaDefaults(value);
        if (active) {
          setDefaults(parsed);
          setState('ready');
        }
      })
      .catch(() => {
        if (active) setState('loadError');
      });
    return () => {
      active = false;
      mounted.current = false;
    };
  }, [attempt]);

  const save = async (modality: MediaModality, value: string): Promise<void> => {
    if (busy.current) return;
    const option = optionsByModality[modality].find((item) => item.value === value);
    if (value && !option) return;
    const previous = defaults;
    const next = { ...previous };
    if (option) next[modality] = option.reference;
    else delete next[modality];
    busy.current = true;
    setState('saving');
    try {
            const expected = parseMediaDefaults(next);
      await configService.set(CONFIG_KEY, expected);
      const confirmed = parseMediaDefaults(await configService.refresh(CONFIG_KEY));
      if (JSON.stringify(confirmed) !== JSON.stringify(expected)) {
        configService.setLocal(CONFIG_KEY, confirmed);
        if (mounted.current) { setDefaults(confirmed); setState('saveError'); }
        return;
      }
      if (mounted.current) {
        setDefaults(confirmed);
        setState('saved');
      }
    } catch {
      configService.setLocal(CONFIG_KEY, previous);
      if (mounted.current) setState('saveError');
    } finally {
      busy.current = false;
    }
  };

  const unavailable =
    state === 'loading' || state === 'loadError' || state === 'saving' || !data || Boolean(catalogError);
  return (
    <section aria-label={t('settings.mediaDefaults.title', { defaultValue: 'Media model defaults' })}>
      <h3>{t('settings.mediaDefaults.title', { defaultValue: 'Media model defaults' })}</h3>
      <p>
        {t('settings.mediaDefaults.transportNotice', {
          defaultValue:
            'Image uses the exact configured provider. Video uses xAI Grok Imagine Video; audio generation uses ElevenLabs Music; TTS uses OpenAI speech models; STT uses OpenAI, Deepgram or ElevenLabs transcription. Every external media request requires fresh permission. STT uploads the selected audio file only after confirmation.',
        })}
      </p>
      {(state === 'loading' || (!data && !catalogError)) && (
        <p role='status'>{t('settings.mediaDefaults.loading', { defaultValue: 'Loading model defaults…' })}</p>
      )}
      {(state === 'loadError' || catalogError) && (
        <div role='alert'>
          <p>
            {t('settings.mediaDefaults.loadError', {
              defaultValue: 'Could not load model defaults or the configured catalog.',
            })}
          </p>
          <button
            type='button'
            onClick={() => {
              setAttempt((value) => value + 1);
              void mutate().catch((): undefined => undefined);
            }}
          >
            {t('settings.mediaDefaults.retry', { defaultValue: 'Retry' })}
          </button>
        </div>
      )}
      {data && !hasAnyOptions && (
        <p>
          {t('settings.mediaDefaults.empty', {
            defaultValue: 'No enabled models with a supported media transport. Configure a supported provider and model first.',
          })}
        </p>
      )}
      <fieldset disabled={unavailable}>
        {MEDIA_MODALITIES.map((modality) => {
          const reference = defaults[modality];
          const value = reference ? mediaReferenceKey(reference) : '';
          const options = optionsByModality[modality];
          const missing = Boolean(value) && !options.some((option) => option.value === value);
          return (
            <p key={modality}>
              <label>
                {t(`settings.mediaDefaults.${modality}`, { defaultValue: LABELS[modality] })}
                <select
                  value={value}
                  onChange={(event) => {
                    void save(modality, event.target.value);
                  }}
                >
                  <option value=''>{t('settings.mediaDefaults.none', { defaultValue: 'Not selected (clear)' })}</option>
                  {missing && (
                    <option value={value} disabled>
                      {t('settings.mediaDefaults.unavailable', {
                        defaultValue: 'Saved model unavailable — choose another or clear',
                      })}
                    </option>
                  )}
                  {options.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
            </p>
          );
        })}
      </fieldset>
      {state === 'saving' && <p role='status'>{t('settings.mediaDefaults.saving', { defaultValue: 'Saving…' })}</p>}
      {state === 'saved' && (
        <p role='status'>{t('settings.mediaDefaults.saved', { defaultValue: 'Model defaults saved.' })}</p>
      )}
      {state === 'saveError' && (
        <p role='alert'>
          {t('settings.mediaDefaults.saveError', {
            defaultValue: 'Could not save. The last acknowledged choices are retained; select again to retry.',
          })}
        </p>
      )}
    </section>
  );
}
