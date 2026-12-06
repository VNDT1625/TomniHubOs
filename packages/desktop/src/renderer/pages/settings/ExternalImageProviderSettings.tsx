import { Alert, Button, Card, Message, Select, Switch } from '@arco-design/web-react';
import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useConfig } from '@/renderer/hooks/config/useConfig';
import { useAgents } from '@/renderer/hooks/agent/useAgents';
import type { IConfigStorageRefer } from '@/common/config/storage';

type Selection = NonNullable<IConfigStorageRefer['tools.externalImageAgent']>;
const DEFAULT_SELECTION: Selection = { provider: 'external-cli', agentId: 'auto', autoReturn: true, fallback: true };
const CLI_ID = /^[a-z][a-z0-9_-]{0,63}$/u;

/** Configures Main-governed CLI delegation, not the disabled legacy Image MCP provider. */
const ExternalImageProviderSettings: React.FC = () => {
  const { t } = useTranslation();
  const [stored, persist] = useConfig('tools.externalImageAgent');
  const [selection, setSelection] = useState<Selection>(stored ?? DEFAULT_SELECTION);
  const [saving, setSaving] = useState(false);
  const { agents, isLoading, revalidate } = useAgents();

  useEffect(() => {
    if (stored) setSelection(stored);
  }, [stored]);

  const targets = useMemo(() => {
    const distinct = new Map<string, string>();
    for (const agent of agents) {
      const id = (agent.backend || agent.id).trim();
      if (agent.available && agent.enabled && id !== 'tomny' && CLI_ID.test(id)) distinct.set(id, agent.name);
    }
    return [...distinct].map(([value, label]) => ({ value, label: label + ' (' + value + ')' }));
  }, [agents]);

  const save = async (): Promise<void> => {
    setSaving(true);
    try {
      await persist(selection);
      Message.success(t('settings.externalImageProvider.saved'));
    } catch {
      Message.error(t('settings.externalImageProvider.saveFailed'));
    } finally {
      setSaving(false);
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
            onChange={(autoReturn) => setSelection((current) => ({ ...current, autoReturn }))}
          />
        </div>
        <div className='flex items-center justify-between gap-12px'>
          <span>{t('settings.externalImageProvider.fallback')}</span>
          <Switch
            checked={selection.fallback}
            onChange={(fallback) => setSelection((current) => ({ ...current, fallback }))}
          />
        </div>
        <Alert type='info' content={t('settings.externalImageProvider.notice')} />
        <div className='flex justify-end gap-8px'>
          <Button onClick={() => void revalidate()}>{t('settings.externalImageProvider.refresh')}</Button>
          <Button type='primary' loading={saving} onClick={() => void save()}>
            {t('settings.externalImageProvider.save')}
          </Button>
        </div>
      </div>
    </Card>
  );
};

export default ExternalImageProviderSettings;
