import { Button, Card, Input, Message, Popconfirm, Select, Tag } from '@arco-design/web-react';
import { CONNECTOR_TARGETS } from '@/common/router9';
import React, { useCallback, useEffect, useState } from 'react';
import { Copy, Plus } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import type {
  TomniModelConsumerIssueResult,
  TomniModelConsumerSummary,
} from '@/common/types/provider/modelConsumerChannels';

const DEFAULT_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const ModelConsumerPanel: React.FC<{ availableModels?: readonly { value: string; label: string }[] }> = ({
  availableModels = [],
}) => {
  const { t } = useTranslation();
  const [label, setLabel] = useState('');
  const [models, setModels] = useState<string[]>([]);

  const [consumers, setConsumers] = useState<readonly TomniModelConsumerSummary[]>([]);
  const [issued, setIssued] = useState<TomniModelConsumerIssueResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [targetId, setTargetId] = useState('codex');
  const [endpoint, setEndpoint] = useState('');
  const [message, messageContext] = Message.useMessage();
  const [targetModel, setTargetModel] = useState('');

  const refresh = useCallback(async (): Promise<void> => {
    const result = await ipcBridge.modelConsumers.list.invoke();
    if (result.ok) setConsumers(result.data);
    else if ('error' in result) message.error(result.error);
  }, [message]);

  useEffect(() => {
    void ipcBridge.modelConsumers.gatewayEndpoint.invoke().then((result) => {
      if (result.ok) setEndpoint(result.data.baseUrl);
    });
  }, [consumers]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const issue = async (): Promise<void> => {
    const allowedModels = Array.from(
      new Set(models.filter((model) => availableModels.some((option) => option.value === model)))
    );
    if (!label.trim() || allowedModels.length === 0) {
      message.warning(
        t('settings.modelConsumerRequired', {
          defaultValue: 'Enter a label and at least one allowed model.',
        })
      );
      return;
    }
    setLoading(true);
    try {
      const result = await ipcBridge.modelConsumers.issue.invoke({
        label: label.trim(),
        allowedModels,
        ttlMs: DEFAULT_TTL_MS,
      });
      if ('error' in result) {
        message.error(result.error);
        return;
      }
      setIssued(result.data);
      setTargetModel(allowedModels[0] ?? '');
      setLabel('');
      setModels([]);
      await refresh();
    } finally {
      setLoading(false);
    }
  };

  const apply = async (): Promise<void> => {
    if (!issued) return;
    const result = await ipcBridge.modelConsumers.apply.invoke({
      consumerId: issued.consumerId,
      credential: issued.credential,
      targetId,
      endpoint: { baseUrl: endpoint, apiKey: issued.credential, ...(targetModel ? { model: targetModel } : {}) },
    });
    if ('error' in result) message.error(result.error);
    else message.success(t('settings.modelConsumerApplied', { defaultValue: 'Configuration applied with backup.' }));
  };

  const copyCredential = async (): Promise<void> => {
    if (!issued) return;
    await navigator.clipboard.writeText(issued.credential);
    message.success(t('settings.modelConsumerCopied', { defaultValue: 'Credential copied.' }));
  };

  const rotate = async (consumerId: string): Promise<void> => {
    const result = await ipcBridge.modelConsumers.rotate.invoke({ consumerId, ttlMs: DEFAULT_TTL_MS });
    if ('error' in result) {
      message.error(result.error);
      return;
    }
    setIssued(result.data);
    setTargetModel(consumers.find((c) => c.consumerId === consumerId)?.allowedModels[0] ?? '');
    await refresh();
  };

  const revoke = async (consumerId: string): Promise<void> => {
    const result = await ipcBridge.modelConsumers.revoke.invoke({ consumerId });
    if ('error' in result) {
      message.error(result.error);
      return;
    }
    setIssued((current) => (current?.consumerId === consumerId ? null : current));
    await refresh();
  };

  return (
    <div className='flex flex-col gap-12px'>
      {messageContext}
      <Card
        title={t('settings.modelGatewayTab', { defaultValue: 'Tomny Model Gateway' })}
        bordered={false}
        className='!bg-[var(--color-bg-2)]'
      >
        <div className='flex items-center justify-between gap-8px flex-wrap'>
          <Tag color={endpoint ? 'green' : 'gray'}>
            {endpoint
              ? t('common.success')
              : t('settings.modelGatewayUnavailable', { defaultValue: 'Endpoint unavailable' })}
          </Tag>
          <span className='font-mono text-12px text-t-secondary'>{endpoint || '—'}</span>
          <span className='text-12px text-t-secondary'>
            {t('settings.modelGatewayAvailableModels', {
              defaultValue: '{{count}} configured models',
              count: availableModels.length,
            })}
          </span>
        </div>
        <div className='mt-8px flex justify-end'>
          <Popconfirm
            title={t('settings.gatewayRestoreConfirm', {
              defaultValue: 'Restore all CLI configurations modified by Tomny?',
            })}
            onOk={async () => {
              const result = await ipcBridge.modelConsumers.restoreConfiguration.invoke();
              if ('error' in result) message.error(result.error);
              else message.success(t('settings.gatewayRestoreDone', { defaultValue: 'CLI configurations restored.' }));
            }}
          >
            <Button size='small'>{t('settings.gatewayRestore', { defaultValue: 'Restore CLI configurations' })}</Button>
          </Popconfirm>
        </div>
        <p className='text-12px text-t-secondary mb-0'>
          {t('settings.modelGatewayNativeDescription', {
            defaultValue:
              'Uses the providers configured in Direct connections and the Tomny Core credential vault. No separate gateway application is required.',
          })}
        </p>
      </Card>
      <Card
        title={t('settings.modelConsumerTitle', { defaultValue: 'Tomny gateway consumers' })}
        bordered={false}
        className='!bg-[var(--color-bg-2)]'
      >
        <div className='text-12px text-t-secondary mb-12px'>
          {t('settings.modelConsumerDescription', {
            defaultValue:
              'Issue a separate, revocable gateway credential for a CLI or app. Upstream provider keys stay in Main.',
          })}
        </div>
        <div className='flex flex-col gap-8px'>
          <Input
            value={label}
            onChange={setLabel}
            placeholder={t('settings.modelConsumerLabel', { defaultValue: 'Consumer label (for example: Codex CLI)' })}
          />
          <Select
            mode='multiple'
            showSearch
            value={models}
            onChange={setModels}
            options={[...availableModels]}
            placeholder={t('settings.modelGatewayChooseModels', { defaultValue: 'Select allowed models' })}
          />
          {availableModels.length === 0 && (
            <div className='text-12px text-t-secondary'>
              {t('settings.modelGatewayNoModels', {
                defaultValue: 'Add and enable a provider model in Direct connections first.',
              })}
            </div>
          )}
          <Button
            type='primary'
            icon={<Plus />}
            loading={loading}
            disabled={!endpoint || !label.trim() || models.length === 0}
            onClick={() => void issue()}
          >
            {t('settings.modelConsumerIssue', { defaultValue: 'Issue credential' })}
          </Button>
        </div>
      </Card>
      {issued && (
        <>
          <Card
            title={t('settings.modelConsumerApplyTitle', { defaultValue: 'Apply to a CLI or app' })}
            bordered={false}
            className='!bg-[var(--color-bg-2)]'
          >
            <div className='flex gap-8px'>
              <Select
                value={targetId}
                onChange={setTargetId}
                options={CONNECTOR_TARGETS.map((target) => ({ label: target.label, value: target.id }))}
              />
              <Input value={endpoint} readOnly />
              <Button onClick={() => void navigator.clipboard.writeText(endpoint)} disabled={!endpoint}>
                {t('common.copy', { defaultValue: 'Copy' })} URL
              </Button>
              <Button
                disabled={
                  !endpoint ||
                  !targetModel ||
                  targetId === 'claude-code' ||
                  CONNECTOR_TARGETS.find((target) => target.id === targetId)?.mechanism === 'manual'
                }
                onClick={() => void apply()}
              >
                {t('settings.modelGatewayApply', { defaultValue: 'Apply configuration' })}
              </Button>
            </div>
            {targetId === 'zed' && (
              <div className='mt-8px text-12px text-t-secondary'>
                {t('settings.modelGatewayZedHelp', {
                  defaultValue:
                    'Zed: Agent Settings → LLM Providers → Add Provider (OpenAI-compatible). Use this scoped key, Gateway URL and exact model ID. Configure the actual context window and disable unsupported tools/images. This uses Tomny models, not Zed-hosted credits.',
                })}
              </div>
            )}
            <Select
              className='mt-8px'
              value={targetModel}
              onChange={setTargetModel}
              options={(consumers.find((c) => c.consumerId === issued.consumerId)?.allowedModels ?? []).map(
                (value) => ({ value, label: availableModels.find((m) => m.value === value)?.label ?? value })
              )}
              placeholder='Model'
            />
            <p className='text-12px text-t-secondary'>
              {t('settings.modelGatewayTextProtocolLimit', {
                defaultValue:
                  'OpenAI Chat and Responses text streaming is supported. Tool calls and Claude Messages are not yet supported. CLI compatibility must be verified; applied settings are restored when Tomny closes. For manual targets, copy the URL and credential.',
              })}
            </p>
          </Card>
          <Card
            title={t('settings.modelConsumerIssued', { defaultValue: 'New credential (shown once)' })}
            bordered={false}
            className='!bg-[var(--color-bg-2)]'
          >
            <div className='flex items-center gap-8px'>
              <Input.Password value={issued.credential} readOnly />
              <Button
                aria-label={t('common.copy', { defaultValue: 'Copy' })}
                icon={<Copy />}
                onClick={() => void copyCredential()}
              />
            </div>
            <div className='text-12px text-t-secondary mt-8px'>
              {t('settings.modelConsumerExpiry', { defaultValue: 'Expires {{date}}', date: issued.expiresAt })}
            </div>
          </Card>
        </>
      )}

      <Card
        title={t('settings.modelConsumerExisting', { defaultValue: 'Existing consumers' })}
        bordered={false}
        className='!bg-[var(--color-bg-2)]'
      >
        {consumers.length === 0 ? (
          <div className='text-12px text-t-secondary'>
            {t('settings.modelConsumerNone', { defaultValue: 'No gateway consumers yet.' })}
          </div>
        ) : (
          <div className='flex flex-col gap-8px'>
            {consumers.map((consumer) => (
              <div key={consumer.consumerId} className='flex items-center justify-between gap-8px'>
                <div className='min-w-0'>
                  <div className='text-13px text-t-primary truncate'>{consumer.label}</div>
                  <div className='text-11px text-t-secondary truncate'>{consumer.allowedModels.join(', ')}</div>
                </div>
                {consumer.revokedAt ? (
                  <Tag color='red'>{t('settings.revoked', { defaultValue: 'Revoked' })}</Tag>
                ) : (
                  <>
                    <Button size='mini' onClick={() => void rotate(consumer.consumerId)}>
                      {t('settings.modelConsumerRotate', { defaultValue: 'Rotate' })}
                    </Button>
                    <Popconfirm
                      title={t('settings.modelConsumerRevokeConfirm', { defaultValue: 'Revoke this credential?' })}
                      onOk={() => void revoke(consumer.consumerId)}
                    >
                      <Button size='mini' status='danger'>
                        {t('settings.revoke', { defaultValue: 'Revoke' })}
                      </Button>
                    </Popconfirm>
                  </>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
};

export default ModelConsumerPanel;
