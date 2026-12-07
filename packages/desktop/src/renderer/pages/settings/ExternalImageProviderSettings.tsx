import { Alert, Button, Card, Message, Select, Switch } from '@arco-design/web-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { configService } from '@/common/config/configService';
import { useAgents } from '@/renderer/hooks/agent/useAgents';
import type { IConfigStorageRefer } from '@/common/config/storage';

type Selection = NonNullable<IConfigStorageRefer['tools.externalImageAgent']>;
const DEFAULT_SELECTION: Selection = { provider: 'external-cli', agentId: 'auto', autoReturn: true, fallback: true };
const CLI_ID = /^[a-z][a-z0-9_-]{0,63}$/u;

/** Configures Main-governed CLI delegation, not the disabled legacy Image MCP provider. */
const ExternalImageProviderSettings: React.FC = () => {
  const { t } = useTranslation();
    const [selection, setSelection] = useState<Selection>(DEFAULT_SELECTION);
  const [confirmed, setConfirmed] = useState<Selection | null>(null);
  const [saving, setSaving] = useState(true);
  const lock = useRef(false);
  const mounted = useRef(false);
  const { agents, isLoading, revalidate } = useAgents();

  const read = async (): Promise<Selection> => {
    const value = (await configService.refresh('tools.externalImageAgent')) ?? DEFAULT_SELECTION;
    if (mounted.current) {
      setConfirmed(value);
      setSelection(value);
    }
    return value;
  };

  const load = async (): Promise<void> => {
    if (lock.current) return;
    lock.current = true;
    setSaving(true);
    try {
      await configService.whenReady();
      await read();
    } catch {
      if (mounted.current) {
        setConfirmed(null);
        Message.error(t('settings.externalImageProvider.saveFailed'));
      }
    } finally {
      lock.current = false;
      if (mounted.current) setSaving(false);
    }
  };

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => { mounted.current = false; };
  }, []);

  const targets = useMemo(() => {
    const distinct = new Map<string, string>();
    for (const agent of agents) {
      const id = (agent.backend || agent.id).trim();
      if (agent.available && agent.enabled && id !== 'tomny' && CLI_ID.test(id)) distinct.set(id, agent.name);
    }
    return [...distinct].map(([value, label]) => ({ value, label: label + ' (' + value + ')' }));
  }, [agents]);

  const save = async (): Promise<void> => {
        if (lock.current || !confirmed) return;
    lock.current = true;
    setSaving(true);
    try {
      await configService.set('tools.externalImageAgent', selection);
      const actual = await read();
      if (actual.provider !== selection.provider || actual.agentId !== selection.agentId ||
          actual.autoReturn !== selection.autoReturn || actual.fallback !== selection.fallback) {
        throw Error('EXTERNAL_IMAGE_CONFIG_READBACK_MISMATCH');
      }
      if (mounted.current) Message.success(t('settings.externalImageProvider.saved'));
    } catch {
      try {
        await read();
      } catch {
        configService.setLocal('tools.externalImageAgent', confirmed);
        if (mounted.current) {
          setSelection(confirmed);
          setConfirmed(null);
        }
      }
      if (mounted.current) Message.error(t('settings.externalImageProvider.saveFailed'));
    } finally {
      lock.current = false;
      if (mounted.current) setSaving(false);
    }
  };

  return (
    <Card title={t('settings.externalImageProvider.title')} bordered={false} className='settings-flat-section'>
      <div className='flex flex-col gap-12px'>
        <p className='m-0 text-12px text-t-secondary'>{t('settings.externalImageProvider.description')}</p>
        <div className='flex items-center justify-between gap-12px'>
          <strong className='text-13px text-t-primary'>{t('settings.externalImageProvider.agent')}</strong>
          <Select
            style={{ width: 260 }}
            value={selection.agentId}
                        loading={isLoading}
            disabled={saving || !confirmed}
            options={[
              { value: 'auto', label: t('settings.externalImageProvider.auto') },
              ...targets,
              ...(!targets.some((target) => target.value === selection.agentId) && selection.agentId !== 'auto'
                ? [
                    {
                      value: selection.agentId,
                      label: selection.agentId + ' (' + t('settings.externalImageProvider.unavailable') + ')',
                    },
                  ]
                : []),
            ]}
            onChange={(agentId) => setSelection((current) => ({ ...current, agentId }))}
          />
        </div>
        <div className='flex items-center justify-between gap-12px'>
          <span>{t('settings.externalImageProvider.return')}</span>
          <Switch
                        checked={selection.autoReturn}
            disabled={saving || !confirmed}
            onChange={(autoReturn) => setSelection((current) => ({ ...current, autoReturn }))}
          />
        </div>
        <div className='flex items-center justify-between gap-12px'>
          <span>{t('settings.externalImageProvider.fallback')}</span>
          <Switch
                        checked={selection.fallback}
            disabled={saving || !confirmed}
            onChange={(fallback) => setSelection((current) => ({ ...current, fallback }))}
          />
        </div>
        <Alert type='info' content={t('settings.externalImageProvider.notice')} />
        <div className='flex justify-end gap-8px'>
                    <Button disabled={saving} onClick={() => { void load(); void revalidate(); }}>{t('settings.externalImageProvider.refresh')}</Button>
          <Button type='primary' loading={saving} disabled={!confirmed || saving} onClick={() => void save()}>
            {t('settings.externalImageProvider.save')}
          </Button>
        </div>
      </div>
    </Card>
  );
};

export default ExternalImageProviderSettings;
