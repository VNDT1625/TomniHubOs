import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { configService } from '@/common/config/configService';
import type { ConfigKeyMap } from '@/common/config/configKeys';
import { useProvidersQuery } from '@/renderer/hooks/agent/useModelProviderList';
import { getAvailableModels } from '@/renderer/pages/guid/utils/modelUtils';

const KEY = 'tomnyagentic.defaultModel' as const;
type Selection = NonNullable<ConfigKeyMap[typeof KEY]>;
const modelKey = (selection?: Pick<Selection, 'id' | 'use_model'>) =>
  selection ? JSON.stringify([selection.id, selection.use_model]) : '';

/** Global default for new Tomny conversations; not a per-harness pipeline override. */
export default function DefaultAgentModelSettings(): React.JSX.Element {
  const { i18n } = useTranslation();
  const vi = i18n?.language?.startsWith('vi');
  const t = (en: string, vn: string) => vi ? vn : en;
  const { data: providers, error: providerError, mutate } = useProvidersQuery();
  const [saved, setSaved] = useState<Selection>();
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const lock = useRef(false);
  const load = useCallback(async () => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError(false);
    try {
      setSaved(await configService.refresh(KEY));
      setLoaded(true);
    } catch {
      setLoaded(false);
      setError(true);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }, []);
  useEffect(() => {
    void load();
    return configService.subscribe(KEY, (value) => {
      if (!lock.current) setSaved(value as Selection | undefined);
    });
  }, [load]);

  const options = (providers ?? []).filter((provider) => provider.enabled !== false).flatMap((provider) =>
    getAvailableModels(provider).map((model) => ({
      selection: { id: provider.id, use_model: model },
      label: provider.name + ' · ' + model,
    }))
  );
  const available = new Map(options.map((option) => [modelKey(option.selection), option]));
  const save = async (key: string) => {
    if (!loaded || lock.current || (key && !available.has(key))) return;
    if (key === modelKey(saved)) return;
    const next = available.get(key)?.selection;
    lock.current = true;
    setBusy(true);
    setError(false);
    try {
      if (next) await configService.set(KEY, next);
      else await configService.remove(KEY);
      const actual = await configService.refresh(KEY);
      setSaved(actual);
      if (modelKey(actual) !== modelKey(next)) setError(true);
    } catch {
      try { setSaved(await configService.refresh(KEY)); }
      catch {
        setLoaded(false);
        configService.setLocal(KEY, saved);
      }
      setError(true);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  return (
    <section className='settings-panel space-y-8px' aria-label={t('Default conversation model', 'Model hội thoại mặc định')}>
      <label className='flex flex-col gap-6px'>
        <strong>{t('Default conversation model', 'Model hội thoại mặc định')}</strong>
        <select
          data-tomny-guide='settings.model.defaultModel'
          aria-label={t('Default conversation model', 'Model hội thoại mặc định')}
          value={modelKey(saved)}
          disabled={!loaded || busy || !providers || Boolean(providerError)}
          onChange={(event) => void save(event.target.value)}
          className='w-full rounded border border-solid border-[var(--color-border-2)] px-8px py-6px'
        >
          <option value=''>{t('No saved preference', 'Không đặt mặc định')}</option>
          {saved && !available.has(modelKey(saved)) && (
            <option value={modelKey(saved)} disabled>{saved.use_model} · {t('Saved model (not in current catalog)', 'Model đã lưu (không có trong danh sách hiện tại)')}</option>
          )}
          {Array.from(available.entries()).map(([key, option]) => <option key={key} value={key}>{option.label}</option>)}
        </select>
      </label>
      <p className='text-12px text-t-secondary'>{t('Applies to new Tomny conversations. Harness profiles keep their existing pipeline, toolset and execution settings.', 'Áp dụng cho hội thoại Tomny mới. Hồ sơ Harness giữ nguyên luồng, bộ công cụ và cách thực thi.')}</p>
      {(error || providerError) && <p role='alert'>{t('Could not verify the saved model. Refresh and retry.', 'Không xác nhận được model đã lưu. Hãy làm mới và thử lại.')}</p>}
      <button type='button' disabled={busy} onClick={() => { void mutate(); void load(); }}>{t('Refresh model settings', 'Làm mới cài đặt model')}</button>
    </section>
  );
}
