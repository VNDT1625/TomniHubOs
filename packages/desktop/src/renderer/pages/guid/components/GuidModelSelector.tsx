/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { IProvider, TProviderWithModel } from '@/common/config/storage';
import { iconColors } from '@/renderer/styles/colors';
import { getModelDisplayLabel } from '@/renderer/utils/model/agentLogo';
import type { AcpModelInfo } from '../types';
import { getAvailableModels } from '../utils/modelUtils';
import { Button, Dropdown, Menu, Tooltip } from '@arco-design/web-react';
import { Brain, Down, Plus } from '@icon-park/react';
import OpenAI from '@lobehub/icons/es/OpenAI/components/Mono';
import Claude from '@lobehub/icons/es/Claude/components/Mono';
import Gemini from '@lobehub/icons/es/Gemini/components/Mono';
import React from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { useProvidersQuery } from '@/renderer/hooks/agent/useModelProviderList';
import { tomnyHostedModelChannels } from '@/common/types/provider/tomnyHostedModelChannels';
import type {
  TomnyHostedBalanceUpdate,
  TomnyHostedCatalogSnapshot,
} from '@/common/types/provider/tomnyHostedModelChannels';

type ProviderLogoProps = { platform?: string };
const ProviderLogo: React.FC<ProviderLogoProps> = ({ platform }) => {
  const brand = platform?.toLowerCase();
  const Icon =
    brand === 'openai'
      ? OpenAI
      : brand === 'anthropic' || brand === 'claude'
        ? Claude
        : brand === 'gemini' || brand === 'google'
          ? Gemini
          : null;
  return (
    <span className='guid-provider-logo' aria-hidden='true'>
      {Icon ? <Icon size={16} /> : <Brain theme='outline' size='16' />}
    </span>
  );
};

type GuidModelSelectorProps = {
  // Gemini model state
  isGeminiMode: boolean;
  modelList: IProvider[];
  current_model: TProviderWithModel | undefined;
  setCurrentModel: (model: TProviderWithModel) => Promise<void>;

  // ACP model state
  currentAcpCachedModelInfo: AcpModelInfo | null;
  cliModelStatus?: 'idle' | 'loading' | 'ready' | 'cached' | 'unsupported' | 'error';
  refreshCliModels?: () => void;
  selectedAcpModel: string | null;
  setSelectedAcpModel: React.Dispatch<React.SetStateAction<string | null>>;
};

const GuidModelSelector: React.FC<GuidModelSelectorProps> = ({
  isGeminiMode,
  modelList,
  current_model,
  setCurrentModel,

  currentAcpCachedModelInfo,
  cliModelStatus,
  refreshCliModels,
  selectedAcpModel,
  setSelectedAcpModel,
}) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const defaultModelLabel = t('common.defaultModel');

  // 获取模型配置数据（包含健康状态）
  const { data: modelConfig } = useProvidersQuery();
  const [hostedCatalog, setHostedCatalog] = React.useState<TomnyHostedCatalogSnapshot | null>(null);
  const pendingBalanceUpdate = React.useRef<TomnyHostedBalanceUpdate | null>(null);
  React.useEffect(() => {
    let active = true;
    const applyBalanceUpdate = (
      snapshot: TomnyHostedCatalogSnapshot,
      update: TomnyHostedBalanceUpdate
    ): TomnyHostedCatalogSnapshot =>
      update.status === 'refreshed'
        ? { ...snapshot, balance: update.balance, balanceError: undefined }
        : { ...snapshot, balanceError: update.error.code };

    const unsubscribe = tomnyHostedModelChannels.balanceUpdated.on((update) => {
      pendingBalanceUpdate.current = update;
      setHostedCatalog((current) => current ? applyBalanceUpdate(current, update) : current);
    });
    void tomnyHostedModelChannels.catalog.invoke().then((result) => {
      if (!active || !result.ok) return;
      const pending = pendingBalanceUpdate.current;
      setHostedCatalog(pending ? applyBalanceUpdate(result.data, pending) : result.data);
      pendingBalanceUpdate.current = null;
    }).catch((error) => console.warn('Hosted model catalog is unavailable:', error));
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  // 过滤掉被禁用的 provider
  const enabledModelList = React.useMemo(() => {
    return modelList.filter((p) => p.enabled !== false);
  }, [modelList]);

  const autoModelLabel = t('guid.hubHome.status.automatic', { defaultValue: 'Tự động (Auto)' });
  const isAutoGemini = !current_model || current_model.use_model === 'auto' || current_model.id === 'auto';

  const isHostedModel = current_model?.id === 'tomny-hosted' && current_model.use_model.startsWith('tomny-hosted:');
  const hostedModelId = isHostedModel ? current_model!.use_model.slice('tomny-hosted:'.length) : undefined;
  const geminiSelectedLabel = React.useMemo(() => {
    if (isAutoGemini) return `${autoModelLabel} (Laya Decision)`;
    if (isHostedModel && hostedModelId) {
      return hostedCatalog?.catalog.models.find((model) => model.id === hostedModelId)?.name ?? hostedModelId;
    }
    if (!current_model?.use_model) return '';
    return current_model.use_model;
  }, [current_model?.use_model, isAutoGemini, autoModelLabel, isHostedModel, hostedModelId, hostedCatalog]);

  const geminiButtonLabel = React.useMemo(() => {
    if (isAutoGemini) return `${autoModelLabel} (Laya Decision)`;
    const label = getModelDisplayLabel({
      selected_value: current_model?.use_model,
      selectedLabel: geminiSelectedLabel,
      defaultModelLabel,
      fallbackLabel: defaultModelLabel,
    });
    return label;
  }, [current_model?.use_model, defaultModelLabel, geminiSelectedLabel, isAutoGemini, autoModelLabel]);

  // ACP models must come from the connected CLI, not the app's provider catalog.
  const nativeModels = currentAcpCachedModelInfo?.available_models ?? [];
  const effectiveAcpModelId = nativeModels.some((model) => model.id === selectedAcpModel)
    ? selectedAcpModel
    : currentAcpCachedModelInfo?.current_model_id;
  const acpSelectedLabel =
    nativeModels.find((model) => model.id === effectiveAcpModelId)?.label ||
    currentAcpCachedModelInfo?.current_model_label ||
    effectiveAcpModelId ||
    '';

  // Keep the exact CLI model name even if its native ID includes "default".
  const acpButtonLabel =
    (selectedAcpModel
      ? acpSelectedLabel
      : acpSelectedLabel
        ? `${acpSelectedLabel} · CLI default`
        : t('conversation.welcome.useCliModel')) + (cliModelStatus === 'cached' ? ' · cached' : '');

  if (isGeminiMode) {
    return (
      <Dropdown
        trigger='hover'
        droplist={
          <Menu selectedKeys={current_model && !isAutoGemini ? [current_model.id + current_model.use_model] : ['auto']}>
            <Menu.Item
              key='auto'
              className={isAutoGemini ? '!bg-2' : ''}
              onClick={() => {
                setCurrentModel({
                  id: 'auto',
                  name: 'Auto (Laya Decision)',
                  use_model: 'auto',
                  platform: 'auto',
                } as any).catch((error) => {
                  console.error('Failed to set auto model:', error);
                });
              }}
            >
              <div className='flex items-center gap-8px w-full font-medium'>
                <div className='w-6px h-6px rounded-full shrink-0 bg-blue-500' />
                <span>{autoModelLabel} (Laya Decision)</span>
              </div>
            </Menu.Item>
            {!enabledModelList || enabledModelList.length === 0
              ? [
                  <Menu.Item
                    key='no-models'
                    className='px-12px py-12px text-t-secondary text-14px text-center flex justify-center items-center'
                    disabled
                  >
                    {t('settings.noAvailableModels')}
                  </Menu.Item>,
                  <Menu.Item
                    key='add-model'
                    className='text-12px text-t-secondary'
                    onClick={() => navigate('/settings/model')}
                  >
                    <Plus theme='outline' size='12' />
                    {t('settings.addModel')}
                  </Menu.Item>,
                ]
              : [
                  ...(enabledModelList || []).map((provider) => {
                    const available_models = getAvailableModels(provider);
                    if (available_models.length === 0) return null;
                    return (
                      <Menu.ItemGroup
                        title={
                          <span className='guid-provider-heading'>
                            <ProviderLogo platform={provider.platform} />
                            {provider.name}
                          </span>
                        }
                        key={provider.id}
                      >
                        {available_models.map((modelName) => {
                          // 获取模型健康状态
                          const matchedProvider = modelConfig?.find((p) => p.id === provider.id);
                          const health = matchedProvider?.model_health?.[modelName];
                          const healthStatus = health?.verification === 'inference' ? health.status : 'unknown';
                          const healthColor =
                            healthStatus === 'healthy'
                              ? 'bg-green-500'
                              : healthStatus === 'unhealthy'
                                ? 'bg-red-500'
                                : 'bg-gray-400';

                          return (
                            <Menu.Item
                              key={provider.id + modelName}
                              className={
                                current_model?.id + current_model?.use_model === provider.id + modelName ? '!bg-2' : ''
                              }
                              onClick={() => {
                                setCurrentModel({ ...provider, use_model: modelName }).catch((error) => {
                                  console.error('Failed to set current model:', error);
                                });
                              }}
                            >
                              <div className='flex items-center gap-8px w-full'>
                                {healthStatus !== 'unknown' && (
                                  <div className={`w-6px h-6px rounded-full shrink-0 ${healthColor}`} />
                                )}
                                <span>{modelName}</span>
                              </div>
                            </Menu.Item>
                          );
                        })}
                      </Menu.ItemGroup>
                    );
                  }),
                  <Menu.Item
                    key='add-model'
                    className='text-12px text-t-secondary'
                    onClick={() => navigate('/settings/model')}
                  >
                    <Plus theme='outline' size='12' />
                    {t('settings.addModel')}
                  </Menu.Item>,
                ]}
            {hostedCatalog && (
              <Menu.ItemGroup
                title={
                  <span className='guid-provider-heading'>
                    <ProviderLogo platform='tomny-hosted' />
                    Tomny Hosted
                    {hostedCatalog.balance
                      ? <span className='text-t-secondary ml-6px'>{hostedCatalog.balance.balanceTOM.toFixed(6)} TOM</span>
                      : null}
                  </span>
                }
                key='tomny-hosted'
              >
                {hostedCatalog.availability === 'no-approved-models' && (
                  <Menu.Item key='tomny-hosted-empty' disabled>
                    No approved hosted models yet
                  </Menu.Item>
                )}
                {hostedCatalog.balanceError && (
                  <Menu.Item key='tomny-hosted-balance-error' disabled>
                    Balance unavailable: {hostedCatalog.balanceError}
                  </Menu.Item>
                )}
                {hostedCatalog.catalog.models.map((model) => (
                  <Menu.Item
                    key={'tomny-hosted:' + model.id}
                    className={hostedModelId === model.id ? '!bg-2' : ''}
                    onClick={() => {
                      void tomnyHostedModelChannels.select.invoke({ modelId: model.id }).then((result) => {
                        if (result.ok === false) {
                          console.warn('Hosted model selection failed:', result.error.code);
                          return;
                        }
                        setCurrentModel({
                          id: 'tomny-hosted',
                          name: 'Tomny Hosted',
                          platform: 'tomny-hosted',
                          use_model: 'tomny-hosted:' + model.id,
                        } as TProviderWithModel).catch((error) => {
                          console.error('Failed to persist hosted model selection:', error);
                        });
                      }).catch((error) => console.error('Hosted model selection failed:', error));
                    }}
                  >
                    <div className='flex flex-col w-full'>
                      <span>{model.name}</span>
                      <span className='text-11px text-t-secondary'>
                        {model.pricing.priceTOM.toFixed(6)} TOM / 1K total tokens
                      </span>
                    </div>
                  </Menu.Item>
                ))}
              </Menu.ItemGroup>
            )}
          </Menu>
        }
      >
        <Button
          className={'sendbox-model-btn guid-config-btn'}
          shape='round'
          size='small'
          data-testid='guid-model-selector'
        >
          <span className='flex items-center gap-6px min-w-0'>
            <ProviderLogo platform={isGeminiMode ? current_model?.platform : undefined} />
            {isAutoGemini && <div className='w-6px h-6px rounded-full shrink-0 bg-blue-500' />}
            <span>{geminiButtonLabel}</span>
            <Down theme='outline' size='12' fill={iconColors.secondary} className='shrink-0' />
          </span>
        </Button>
      </Dropdown>
    );
  }

  // ACP cached model selector
  if (currentAcpCachedModelInfo && currentAcpCachedModelInfo.available_models?.length > 0) {
    if (currentAcpCachedModelInfo.available_models.length > 0) {
      return (
        <Dropdown
          trigger='click'
          droplist={
            <Menu selectedKeys={selectedAcpModel ? [selectedAcpModel] : ['cli-default']}>
              <Menu.Item key='cli-default' onClick={() => setSelectedAcpModel(null)}>
                {t('conversation.welcome.useCliModel')} (CLI default)
              </Menu.Item>
              {currentAcpCachedModelInfo.available_models.map((model) => (
                <Menu.Item
                  key={model.id}
                  className={model.id === effectiveAcpModelId ? '!bg-2' : ''}
                  onClick={() => setSelectedAcpModel(model.id)}
                >
                  <div className='flex items-center gap-8px w-full'>
                    <span>{model.label || model.id}</span>
                  </div>
                </Menu.Item>
              ))}
              {refreshCliModels && (
                <Menu.Item key='refresh-cli-models' onClick={refreshCliModels}>
                  {t('common.refresh', { defaultValue: 'Refresh CLI models' })}
                </Menu.Item>
              )}
            </Menu>
          }
        >
          <Button className={'sendbox-model-btn guid-config-btn'} shape='round' size='small'>
            <span className='flex items-center gap-6px min-w-0'>
              <ProviderLogo platform={isGeminiMode ? current_model?.platform : undefined} />
              <span>{acpButtonLabel}</span>
              <Down theme='outline' size='12' fill={iconColors.secondary} className='shrink-0' />
            </span>
          </Button>
        </Dropdown>
      );
    }

    return (
      <Tooltip content={t('conversation.welcome.modelSwitchNotSupported')} position='top'>
        <Button
          className={'sendbox-model-btn guid-config-btn'}
          shape='round'
          size='small'
          style={{ cursor: 'default' }}
        >
          <span className='flex items-center gap-6px min-w-0'>
            <ProviderLogo platform={isGeminiMode ? current_model?.platform : undefined} />
            <span>{acpButtonLabel}</span>
          </span>
        </Button>
      </Tooltip>
    );
  }

  // A CLI with no advertised model list controls its own default. Never substitute
  // app-connected provider models or claim that Laya can choose a CLI-native model.
  return (
    <Tooltip content={t('conversation.welcome.modelSwitchNotSupported')} position='top'>
      <Button
        className='sendbox-model-btn guid-config-btn'
        shape='round'
        size='small'
        disabled={cliModelStatus === 'loading'}
        onClick={refreshCliModels}
      >
        <span className='flex items-center gap-6px min-w-0'>
          <Brain theme='outline' size='16' />
          <span>
            {cliModelStatus === 'loading'
              ? t('common.loading', { defaultValue: 'Đang lấy model CLI…' })
              : t('conversation.welcome.useCliModel')}
          </span>
        </span>
      </Button>
    </Tooltip>
  );
};

export default GuidModelSelector;
