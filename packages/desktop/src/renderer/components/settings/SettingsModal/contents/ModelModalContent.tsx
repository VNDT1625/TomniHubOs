/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import type { IProvider } from '@/common/config/storage';
import {
  Button,
  Card,
  Divider,
  Message,
  Modal,
  Popconfirm,
  Collapse,
  Tag,
  Switch,
  Tooltip,
} from '@arco-design/web-react';
import { DeleteFour, Info, Minus, Plus, Write, Heartbeat } from '@icon-park/react';
import { KeyRound, UserRound, ChevronRight, Network } from 'lucide-react';
import React, { useEffect, useRef,useState } from 'react';
import { useTranslation } from 'react-i18next';
import AddModelModal from '@/renderer/pages/settings/components/AddModelModal';
import AddPlatformModal from '@/renderer/pages/settings/components/AddPlatformModal';
import { isNewApiPlatform, MODEL_PLATFORMS, NEW_API_PROTOCOL_OPTIONS } from '@/renderer/utils/model/modelPlatforms';
import EditModeModal from '@/renderer/pages/settings/components/EditModeModal';
import TomnyScrollArea from '@/renderer/components/base/TomnyScrollArea';
import { useProvidersQuery } from '@/renderer/hooks/agent/useModelProviderList';
import { testSavedProviderModel } from '@/renderer/hooks/agent/useModeModeList';
import {createModelTestQueue} from '@/renderer/hooks/agent/modelTestQueue';
import type {ProviderModelTestNativeResult} from '@/common/types/platform/electron';
import {ModelCheckResult,modelTestFailureText,type ModelCheckObservation} from './ModelCheckResult';

import ModelConsumerPanel from '@/renderer/pages/settings/ModelConsumerPanel';
import ModelTelemetryCenter from '@/renderer/pages/settings/ModelTelemetryCenter';
import ProviderAccountsModal from '@/renderer/pages/settings/ProviderAccountsModal';
import { formatGatewayModelId } from '@/common/models/gatewayModelId';

import { TOMNI_GATEWAY_PROVIDER_ID } from '@/common/router9';
import { useSettingsViewMode } from '../settingsViewContext';
import { consumePendingDeepLink } from '@/renderer/hooks/system/useDeepLink';
import '../model-provider.css';

/**
 * 获取协议显示标签颜色
 * Get protocol badge color
 */
const getProtocolColor = (protocol: string): string => {
  switch (protocol) {
    case 'gemini':
      return 'blue';
    case 'anthropic':
      return 'orange';
    case 'openai':
    default:
      return 'green';
  }
};

/**
 * 获取协议显示名称
 * Get protocol display name
 */
const getProtocolLabel = (protocol: string): string => {
  return NEW_API_PROTOCOL_OPTIONS.find((p) => p.value === protocol)?.label || 'OpenAI';
};

/**
 * 获取下一个协议（循环切换）
 * Get next protocol (cycle through options)
 */
const getNextProtocol = (current: string): string => {
  const idx = NEW_API_PROTOCOL_OPTIONS.findIndex((p) => p.value === current);
  const nextIdx = (idx + 1) % NEW_API_PROTOCOL_OPTIONS.length;
  return NEW_API_PROTOCOL_OPTIONS[nextIdx].value;
};

// Calculate API Key count
const getApiKeyCount = (provider:IProvider):number|string => provider.api_key_count??'—';

/**
 * 获取供应商的启用状态（全选/半选/全不选）
 * Get provider enable state (all/partial/none)
 */
const getProviderState = (platform: IProvider): { checked: boolean; indeterminate: boolean } => {
  if (!platform.model_enabled) {
    // 没有 model_enabled 记录，默认全部启用
    return { checked: true, indeterminate: false };
  }

  const models = platform.models ?? [];
  const enabledCount = models.filter((model) => platform.model_enabled?.[model] !== false).length;
  const totalCount = models.length;

  if (enabledCount === 0) {
    return { checked: false, indeterminate: false }; // 全不选
  } else if (enabledCount === totalCount) {
    return { checked: true, indeterminate: false }; // 全选
  } else {
    return { checked: true, indeterminate: true }; // 半选（有模型开启，显示为开启状态）
  }
};

/**
 * 检查模型是否启用
 * Check if model is enabled
 */
const isModelEnabled = (platform: IProvider, model: string): boolean => {
  if (!platform.model_enabled) return true; // 默认启用
  return platform.model_enabled[model] !== false;
};

const ModelModalContent: React.FC = () => {
  const { t } = useTranslation();
  const viewMode = useSettingsViewMode();
  const isPageMode = viewMode === 'page';
  const [collapseKey, setCollapseKey] = useState<Record<string, boolean>>({});
  const [connectionsOpen, setConnectionsOpen] = useState(false);
  const [modelAccountId, setModelAccountId] = useState<string | null>(null);
  const [accountsOpen, setAccountsOpen] = useState(false);
  const [gatewayOpen, setGatewayOpen] = useState(false);
  const [healthCheckLoading, setHealthCheckLoading] = useState<Record<string, boolean>>({});
  const [checkResults,setCheckResults]=useState<Record<string,ModelCheckObservation>>({});
  const checksInFlight=useRef(new Set<string>());
  const checkQueue=useRef(createModelTestQueue());
  const [queuedChecks,setQueuedChecks]=useState<Record<string,boolean>>({});

  const { data, mutate } = useProvidersQuery();
  // The managed gateway is an internal routing provider, not a second direct
  // API-key row. It remains available to all model selectors through the
  // provider store for compatibility; new consumers use the native Model Gateway.
  const directProviders = (data ?? []).filter((provider) => provider.id !== TOMNI_GATEWAY_PROVIDER_ID);
  const connectionProviders = directProviders.filter((p) =>
    modelAccountId ? p.id === modelAccountId : p.auth_type !== 'oauth'
  );
  const [message, messageContext] = Message.useMessage();

  /**
   * Create when the provider id is new, update otherwise.
   * The caller is expected to have mutated the id-bearing record already.
   */
  const persistPlatform = async (platform: IProvider): Promise<void> => {
    const existing = (data || []).some((item) => item.id === platform.id);
    if (existing) {
      const { id, ...body } = platform;
      await ipcBridge.mode.updateProvider.invoke({ id, ...body });
    } else {
      await ipcBridge.mode.createProvider.invoke(platform);
    }
  };

  const updatePlatform = (platform: IProvider, success: () => void) => {
    const existing = (data || []).find((item) => item.id === platform.id);
    const metadata: IProvider = {
      ...platform,
      api_key: '',
      ...(platform.bedrock_config ? { bedrock_config: { ...platform.bedrock_config, secret_access_key: '' } } : {}),
    };
    const nextArray = existing
      ? (data || []).map((item) => (item.id === platform.id ? { ...item, ...metadata } : item))
      : [...(data || []), metadata];

    // Optimistic update
    void mutate(nextArray, false);

    persistPlatform(platform)
      .then(() => {
        void mutate();
        success();
      })
      .catch((error) => {
        void mutate();
        console.error('Failed to save provider:', error);
        // 409 Conflict — duplicate id (rare pre-launch); different toast
        const msg = error instanceof Error ? error.message : String(error);
        if (msg.includes('409')) {
          message.error(t('settings.providerIdConflict', { defaultValue: 'Provider id already exists, retry.' }));
        } else {
          message.error(t('settings.saveModelConfigFailed'));
        }
      });
  };

  const removePlatform = (id: string) => {
    const nextArray = (data ?? []).filter((item: IProvider) => item.id !== id);
    void mutate(nextArray, false);
    ipcBridge.mode.deleteProvider
      .invoke({ id })
      .then(() => {
        void mutate();
      })
      .catch((error) => {
        void mutate();
        console.error('Failed to delete provider:', error);
        message.error(t('settings.saveModelConfigFailed'));
      });
  };

  // 切换供应商启用状态（全选 ↔ 全不选）
  const toggleProviderEnabled = (platform: IProvider) => {
    const { checked } = getProviderState(platform);
    const newState = !checked; // 切换状态

    // 批量更新所有模型状态
    const model_enabled: Record<string, boolean> = {};
    (platform.models ?? []).forEach((model) => {
      model_enabled[model] = newState;
    });

    const updated = {
      ...platform,
      model_enabled,
    };
    updatePlatform(updated, () => {});
  };

  // 切换模型启用状态
  const toggleModelEnabled = (platform: IProvider, model: string, enabled: boolean) => {
    const model_enabled = { ...platform.model_enabled };
    model_enabled[model] = enabled;

    const updated = {
      ...platform,
      model_enabled,
    };

    updatePlatform(updated, () => {});
  };

    // Publish the result before touching persistence. A slow provider-store
  // write or an overlay-hidden toast must never swallow a test outcome.
  const performHealthCheck = async (platform:IProvider, modelName:string) => {
    const key=JSON.stringify([platform.id,modelName]);
    if(checksInFlight.current.has(key))return;
    checksInFlight.current.add(key);
    setHealthCheckLoading(prev=>({...prev,[key]:true}));
    setCheckResults(prev=>{const next={...prev};delete next[key];return next;});
        setQueuedChecks(prev=>({...prev,[key]:true}));
    await checkQueue.current.enqueue(async()=>{
    setQueuedChecks(prev=>({...prev,[key]:false}));
    const started=Date.now();
    let result:ProviderModelTestNativeResult;
                    try { result = await testSavedProviderModel(platform.id, modelName); }
    catch{result={ok:false,code:'MODEL_TEST_FAILED'};}
    const latency=result.ok?result.latencyMs:Date.now()-started;
    const observation={result,latency,checkedAt:Date.now()};
        checksInFlight.current.delete(key);
    setCheckResults(prev=>({...prev,[key]:observation}));
    setHealthCheckLoading(prev=>({...prev,[key]:false}));
    const persistable=result.ok||('code' in result&&!['MODEL_TEST_BUSY','MODEL_TEST_ACCOUNT_REQUIRED','MODEL_TEST_CANCELLED','MODEL_TEST_UNTRUSTED','MODEL_TEST_INVALID_REQUEST','MODEL_TEST_UNAVAILABLE','MODEL_TEST_FAILED','MODEL_TEST_IPC_TIMEOUT','MODEL_TEST_IPC_UNAVAILABLE'].includes(result.code));
    try{
      if(!persistable)return;
      const latestData=await ipcBridge.mode.listProviders.invoke();
      const latest=latestData?.find(item=>item.id===platform.id);
      if(!latest?.models?.includes(modelName))return;
      const model_health={...latest.model_health,[modelName]:{
        status:result.ok?'healthy' as const:'unhealthy' as const,
        verification:'inference' as const,last_check:observation.checkedAt,latency,
        error:result.ok===true?undefined:modelTestFailureText(result.code,result.upstreamStatus)
      }};
      await ipcBridge.mode.updateProvider.invoke({id:platform.id,model_health});
      await mutate();
    }catch{
      setCheckResults(prev=>prev[key]===observation?{...prev,[key]:{...observation,saveError:true}}:prev);
                }
    });
  };

  const clearAllHealthData = () => {
    setCheckResults({});
    if (!data) return;
    const nextArray: IProvider[] = data.map((platform: IProvider) => ({
      ...platform,
      model_health: undefined as IProvider['model_health'],
    }));
    void mutate(nextArray, false);

    Promise.all(
      (data || []).map((platform) => ipcBridge.mode.updateProvider.invoke({ id: platform.id, model_health: {} }))
    )
      .then(() => {
        void mutate();
        Message.success({
          content: t('settings.healthStatusCleared'),
          duration: 2000,
        });
      })
      .catch((error) => {
        void mutate();
        console.error('Failed to clear health status:', error);
        message.error(t('settings.saveModelConfigFailed'));
      });
  };

  const [addPlatformModalCtrl, addPlatformModalContext] = AddPlatformModal.useModal({
    onSubmit(platform) {
      updatePlatform(platform, () => {
        setCollapseKey((prev) => ({ ...prev, [platform.id]: true }));
        addPlatformModalCtrl.close();
        if ((platform.models ?? []).length === 0) {
          addModelModalCtrl.open({ data: { ...platform, api_key: '' } });
        }
      });
    },
  });

  // Consume pending deep-link data on mount (set by useDeepLink hook before navigation)
  useEffect(() => {
    const pending = consumePendingDeepLink();
    if (pending) {
      addPlatformModalCtrl.open({ deepLinkData: pending });
    }
  }, [addPlatformModalCtrl]);

  const [addModelModalCtrl, addModelModalContext] = AddModelModal.useModal({
    onSubmit(platform) {
      updatePlatform(platform, () => {
        setCollapseKey((prev) => ({ ...prev, [platform.id]: true }));
        addModelModalCtrl.close();
      });
    },
  });

  const [editModalCtrl, editModalContext] = EditModeModal.useModal({
    onChange(platform) {
      updatePlatform(platform, () => editModalCtrl.close());
    },
  });

  return (
    <div className='settings-model-overview'>
      {messageContext}
      {addPlatformModalContext}
      {editModalContext}
      {addModelModalContext}

      <Card
        title={t('settings.gatewayConnections', { defaultValue: 'Connections' })}
        bordered={false}
        className='settings-flat-section'
      >
        <div className='settings-connection-grid'>
          <button
            type='button'
            className='settings-connection-action'
            onClick={() => {
              setModelAccountId(null);
              setConnectionsOpen(true);
            }}
          >
            <span className='settings-connection-action__icon'>
              <KeyRound size={19} aria-hidden='true' />
            </span>
            <span className='settings-connection-action__copy'>
              <strong>API Key & URL</strong>
              <small>{t('settings.gatewayViewMore', { defaultValue: 'View details' })}</small>
            </span>
            <span className='settings-connection-action__count'>
              {directProviders.filter((p) => p.auth_type !== 'oauth').length}
            </span>
            <ChevronRight size={16} aria-hidden='true' />
          </button>
          <button type='button' className='settings-connection-action' onClick={() => setAccountsOpen(true)}>
            <span className='settings-connection-action__icon'>
              <UserRound size={19} aria-hidden='true' />
            </span>
            <span className='settings-connection-action__copy'>
              <strong>OAuth Accounts</strong>
              <small>{t('settings.gatewayViewMore', { defaultValue: 'View details' })}</small>
            </span>
            <span className='settings-connection-action__count'>
              {directProviders.filter((p) => p.auth_type === 'oauth').length}
            </span>
            <ChevronRight size={16} aria-hidden='true' />
          </button>
        </div>
      </Card>
      <ModelTelemetryCenter providers={directProviders} />
      <Card title='Model Gateway' bordered={false} className='settings-flat-section'>
        <button type='button' className='settings-connection-action' onClick={() => setGatewayOpen(true)}>
          <span className='settings-connection-action__icon'>
            <Network size={19} aria-hidden='true' />
          </span>
          <span className='settings-connection-action__copy'>
            <strong>
              {t('settings.gatewayCredentialsAndCli', { defaultValue: 'API credentials & CLI configuration' })}
            </strong>
          </span>
          <ChevronRight size={16} aria-hidden='true' />
        </button>
      </Card>
      <ProviderAccountsModal
        visible={accountsOpen}
        providers={directProviders}
        onClose={() => setAccountsOpen(false)}
        onChanged={async () => await mutate()}
        onModels={(id, discover) => {
          setModelAccountId(id);
          setCollapseKey((prev) => ({ ...prev, [id]: true }));
          setAccountsOpen(false);
          setConnectionsOpen(true);
          if (discover)
            void ipcBridge.mode.listProviders
              .invoke()
              .then((rows) => {
                const saved = rows.find((p) => p.id === id && p.auth_type === 'oauth');
                if (saved) addModelModalCtrl.open({ data: saved });
              })
              .catch(() => message.error('OAuth model catalog could not be opened.'));
        }}
      />
      <Modal
        title={modelAccountId ? connectionProviders[0]?.name + ' · Models' : 'API Key & URL'}
        visible={connectionsOpen}
        onCancel={() => {
          setConnectionsOpen(false);
          if (modelAccountId) setAccountsOpen(true);
        }}
        footer={null}
        style={{ width: 'min(1100px, 94vw)' }}
      >
        {!modelAccountId && (
          <div className='flex gap-8px mb-12px flex-wrap'>
            <Button onClick={clearAllHealthData}>{t('settings.clearStatus')}</Button>
            <Button type='primary' icon={<Plus size='16' />} onClick={() => addPlatformModalCtrl.open()}>
              {t('settings.addModel')}
            </Button>
          </div>
        )}

        <div style={{ maxHeight: '65vh', overflow: 'auto' }}>
          <TomnyScrollArea className='flex-1 min-h-0' disableOverflow={isPageMode}>
            {!modelAccountId && (
              <div className='mb-10px'>
                <div className='text-14px font-600 text-t-primary'>
                  {t('settings.directProvidersTitle', { defaultValue: 'Direct provider connections' })}
                </div>
                <div className='text-12px text-t-secondary mt-2px'>
                  {t('settings.directProvidersDescription', {
                    defaultValue: 'Tomny connects directly with the API key and endpoint saved for each provider.',
                  })}
                </div>
              </div>
            )}
            {connectionProviders.length === 0 ? (
              <div className='flex flex-col items-center justify-center py-40px'>
                <Info theme='outline' size='48' className='text-t-secondary mb-16px' />
                <h3 className='text-16px font-500 text-t-primary mb-8px'>{t('settings.noConfiguredModels')}</h3>
                <p className='text-14px text-t-secondary text-center max-w-400px'>
                  {t('settings.needHelpConfigGuide')}
                  <a
                    href='https://github.com/VNDT1625/OmniAgent/wiki/LLM-Configuration'
                    target='_blank'
                    rel='noopener noreferrer'
                    className='text-[rgb(var(--primary-6))] hover:text-[rgb(var(--primary-5))] underline ml-4px'
                  >
                    {t('settings.configGuide')}
                  </a>
                  {t('settings.configGuideSuffix')}
                </p>
              </div>
            ) : (
              <div className='space-y-16px'>
                {connectionProviders.map((platform: IProvider) => {
                  const key = platform.id;
                  const isExpanded = collapseKey[platform.id] ?? false;
                  return (
                    <Collapse
                      activeKey={isExpanded ? ['image-generation'] : []}
                      onChange={(_, activeKeys) => {
                        const expanded = activeKeys.includes('image-generation');
                        setCollapseKey((prev) => ({ ...prev, [platform.id]: expanded }));
                      }}
                      key={key}
                      bordered
                      expandIconPosition='left'
                      className={`[&_.arco-collapse-item]:!border-0 [&_.arco-collapse-item]:!rounded-12px [&_.arco-collapse-item]:!overflow-hidden [&_.arco-collapse-item]:!bg-[var(--color-bg-2)] [&_.arco-collapse-item-header]:!bg-[var(--fill-0)] [&_.arco-collapse-item-header]:!pl-36px [&_.arco-collapse-item-header]:!pr-12px [&_.arco-collapse-item-header]:!py-8px [&_.arco-collapse-item-header]:transition-colors [&_.arco-collapse-item-header]:hover:!bg-[var(--color-bg-2)] [&_.arco-collapse-item-header]:!gap-8px [&_.arco-collapse-item-header-title]:!min-w-0 [&_.arco-collapse-item-header-icon]:!text-2 [&_.arco-collapse-item-header:hover_.arco-collapse-item-header-icon]:!text-1 [&_.arco-collapse-item-content]:!bg-fill-1 [&_.arco-collapse-item-content-box]:!px-10px [&_.arco-collapse-item-content-box]:!py-8px [&_.arco-collapse-item-content]:!border-t [&_.arco-collapse-item-content]:!border-[var(--color-border-2)] ${
                        isExpanded
                          ? '[&_.arco-collapse-item-header]:!rounded-t-12px [&_.arco-collapse-item-header]:!rounded-b-0 [&_.arco-collapse-item-content]:!rounded-b-12px'
                          : '[&_.arco-collapse-item-header]:!rounded-12px'
                      }`}
                    >
                      <Collapse.Item
                        name='image-generation'
                        className='[&_.arco-collapse-item-header-title]:flex-1 group'
                        header={
                          <div className='group flex items-center justify-between w-full min-h-32px gap-8px min-w-0'>
                            <span
                              className={`text-14px font-500 truncate min-w-0 transition-colors ${isExpanded ? 'text-t-primary' : 'text-2 group-hover:text-1'}`}
                            >
                              {platform.name}
                            </span>
                            <div
                              className='flex items-center gap-8px shrink-0'
                              onClick={(e) => {
                                e.stopPropagation();
                              }}
                              onMouseDown={(e) => {
                                e.stopPropagation();
                              }}
                            >
                              <span className='text-12px text-t-secondary whitespace-nowrap hidden md:inline-flex items-center overflow-hidden max-w-0 opacity-0 group-hover:max-w-320px group-hover:opacity-100 transition-all duration-180'>
                                <span
                                  className='cursor-pointer hover:text-t-primary transition-colors'
                                  onClick={() => setCollapseKey((prev) => ({ ...prev, [platform.id]: !isExpanded }))}
                                >
                                  {t('settings.modelCount')}（{(platform.models ?? []).length}）
                                </span>
                                <span className='mx-6px'>|</span>
                                <span
                                  className='cursor-pointer hover:text-t-primary transition-colors'
                                  onClick={() => editModalCtrl.open({ data: platform })}
                                >
                                  {t('settings.apiKeyCount')}（{getApiKeyCount(platform)}）
                                </span>
                              </span>
                              <span className='text-12px text-t-secondary whitespace-nowrap md:hidden'>
                                {(platform.models ?? []).length} / {getApiKeyCount(platform)}
                              </span>
                              {/* 供应商启用开关 / Provider enable switch */}
                              <Switch
                                size='small'
                                checked={getProviderState(platform).checked}
                                onChange={() => toggleProviderEnabled(platform)}
                              />
                              {platform.auth_type === 'oauth' && (
                                <Button
                                  size='mini'
                                  type='text'
                                  onClick={() => {
                                    setConnectionsOpen(false);
                                    setAccountsOpen(true);
                                  }}
                                >
                                  OAuth
                                </Button>
                              )}
                              <div className='flex items-center gap-4px'>
                                <Button
                                  size='mini'
                                  className='model-provider-action-btn !w-28px !h-28px !min-w-28px text-t-secondary hover:text-t-primary'
                                  icon={<Plus size='14' />}
                                  onClick={() => addModelModalCtrl.open({ data: platform })}
                                />
                                {platform.auth_type !== 'oauth' && (
                                  <>
                                    <Popconfirm
                                      title={t('settings.deleteAllModelConfirm')}
                                      onOk={() => removePlatform(platform.id)}
                                    >
                                      <Button
                                        size='mini'
                                        className='model-provider-action-btn !w-28px !h-28px !min-w-28px text-t-secondary hover:text-t-primary'
                                        icon={<Minus size='14' />}
                                      />
                                    </Popconfirm>
                                    <Button
                                      size='mini'
                                      className='model-provider-action-btn !w-28px !h-28px !min-w-28px text-t-secondary hover:text-t-primary'
                                      icon={<Write size='14' />}
                                      onClick={() => editModalCtrl.open({ data: platform })}
                                    />
                                  </>
                                )}
                              </div>
                            </div>
                          </div>
                        }
                      >
                        <div className='text-12px text-t-secondary px-8px py-6px'>{t('settings.modelTestHint',{defaultValue:'Add a model, enable it, then use Test to verify the actual API connection. Listing models alone does not confirm chat works. Each Test sends one short request and may use provider quota.'})}</div>
                        {(platform.models ?? []).map((model: string, index: number, arr: string[]) => {
                          const isNewApiProvider = isNewApiPlatform(platform.platform);
                          const shouldShowProtocol =
                            isNewApiProvider &&
                            !MODEL_PLATFORMS.some(
                              (p) =>
                                p.skipProtocolDetection &&
                                p.base_url &&
                                platform.base_url?.includes(new URL(p.base_url).host)
                            );
                          const modelProtocol = platform.model_protocols?.[model] || 'openai';
                          const model_health = platform.model_health?.[model];
                          const checkKey=JSON.stringify([platform.id,model]);
                          const healthStatus =
                            model_health?.verification === 'inference' ? model_health.status : 'unknown';

                          return (
                            <div key={model}>
                              <div className='flex items-center justify-between px-8px py-12px transition-colors hover:bg-[var(--fill-0)]'>
                                <div className='flex items-center gap-8px'>
                                  {/* 健康状态指示器 / Health status indicator */}
                                  {healthStatus !== 'unknown' && (
                                    <Tooltip
                                      content={
                                        <div>
                                          <div className='flex items-center gap-4px'>
                                            <span>{healthStatus === 'healthy' ? '✅' : '❌'}</span>
                                            <span>
                                              {healthStatus === 'healthy'
                                                ? 'Live inference passed'
                                                : 'Live inference failed'}
                                            </span>
                                          </div>
                                          {model_health?.latency && (
                                            <div className='text-12px mt-4px'>
                                              {t('settings.latency')}: {model_health.latency}ms
                                            </div>
                                          )}
                                          {model_health?.error && (
                                            <div className='text-12px mt-4px'>{model_health.error}</div>
                                          )}
                                          {model_health?.last_check && (
                                            <div className='text-12px mt-4px'>
                                              {t('mcp.lastCheck')}: {new Date(model_health.last_check).toLocaleString()}
                                            </div>
                                          )}
                                        </div>
                                      }
                                    >
                                      <div
                                        className={`w-8px h-8px rounded-full ${healthStatus === 'healthy' ? 'bg-green-500' : 'bg-red-500'}`}
                                      />
                                    </Tooltip>
                                  )}

                                  <span className='text-14px text-t-primary'>{model}</span>

                                  {/* New API 协议标签（点击循环切换）/ New API protocol badge (click to cycle) */}
                                  {shouldShowProtocol && (
                                    <Tag
                                      size='small'
                                      color={getProtocolColor(modelProtocol)}
                                      className='cursor-pointer select-none'
                                      onClick={() => {
                                        const nextProtocol = getNextProtocol(modelProtocol);
                                        const newProtocols = { ...platform.model_protocols };
                                        newProtocols[model] = nextProtocol;
                                        updatePlatform({ ...platform, model_protocols: newProtocols }, () => {});
                                      }}
                                    >
                                      {getProtocolLabel(modelProtocol)}
                                    </Tag>
                                  )}

                                  {/* 模型启用开关 / Model enable switch */}
                                  <Switch
                                    size='small'
                                    checked={isModelEnabled(platform, model)}
                                    onChange={(checked) => toggleModelEnabled(platform, model, checked)}
                                  />
                                </div>

                                <div className='flex items-center gap-6px shrink-0'>
                                  {/* 心跳检测按钮 / Health check button */}
                                  <Tooltip content={t('settings.modelTestTooltip',{defaultValue:'Test live model response (may use credits)'})}>
                                    
                                      <Button
                                        size='mini'
                                        className='!h-28px !bg-[var(--color-bg-1)] text-t-secondary hover:text-t-primary hover:!bg-[var(--fill-0)]'
                                        icon={<Heartbeat theme='outline' size='16' />}
                                        aria-label={t('settings.modelTestButton',{defaultValue:'Test'})+' '+model}
                                        loading={healthCheckLoading[checkKey]}
                                        disabled={!isModelEnabled(platform, model)||!!healthCheckLoading[checkKey]}
                                        onClick={()=>void performHealthCheck(platform,model)}
                                      >{t('settings.modelTestButton',{defaultValue:'Test'})}</Button>
                                  </Tooltip>

                                  <Popconfirm
                                    title={t('settings.deleteModelConfirm')}
                                    onOk={() => {
                                      const newModels = platform.models.filter((item: string) => item !== model);
                                      // 同时清理模型相关状态，避免删除后重加模型时复用脏状态
                                      // Clean all per-model state to avoid stale state on re-add.
                                      const newProtocols = { ...platform.model_protocols };
                                      const newModelEnabled = { ...platform.model_enabled };
                                      const newModelHealth = { ...platform.model_health };
                                      delete newProtocols[model];
                                      delete newModelEnabled[model];
                                      delete newModelHealth[model];

                                      updatePlatform(
                                        {
                                          ...platform,
                                          models: newModels,
                                          model_protocols:
                                            Object.keys(newProtocols).length > 0 ? newProtocols : undefined,
                                          model_enabled:
                                            Object.keys(newModelEnabled).length > 0 ? newModelEnabled : undefined,
                                          model_health:
                                            Object.keys(newModelHealth).length > 0 ? newModelHealth : undefined,
                                        },
                                        () => {}
                                      );
                                    }}
                                  >
                                    <Button
                                      size='mini'
                                      className='!w-28px !h-28px !min-w-28px !bg-[var(--color-bg-1)] text-t-secondary hover:text-t-primary hover:!bg-[var(--fill-0)]'
                                      icon={<DeleteFour theme='outline' size='18' strokeWidth={2} />}
                                    />
                                  </Popconfirm>
                                </div>
                              </div>
                              <ModelCheckResult loading={!!healthCheckLoading[checkKey]} queued={!!queuedChecks[checkKey]} observation={checkResults[checkKey]} saved={model_health}/>
                              {index < arr.length - 1 && (
                                <Divider className='!my-0 !border-[var(--color-border-2)]/70' />
                              )}
                            </div>
                          );
                        })}
                      </Collapse.Item>
                    </Collapse>
                  );
                })}
              </div>
            )}
          </TomnyScrollArea>
        </div>
      </Modal>
      <Modal
        title='Model Gateway'
        visible={gatewayOpen}
        onCancel={() => setGatewayOpen(false)}
        footer={null}
        style={{ width: 'min(1100px, 94vw)' }}
      >
        <div style={{ maxHeight: '70vh', overflow: 'auto' }}>
          <div className='flex flex-col gap-16px'>
            <ModelConsumerPanel
              availableModels={directProviders
                .filter((provider) => provider.enabled !== false)
                .flatMap((provider) =>
                  (provider.models ?? [])
                    .filter((model) => isModelEnabled(provider, model))
                    .map((model) => ({
                      value: formatGatewayModelId(provider.id, model),
                      label: `${provider.name} · ${model}`,
                    }))
                )
                .filter((model) => model.value.length <= 200)}
            />
          </div>
        </div>
      </Modal>
    </div>
  );
};

export default ModelModalContent;
