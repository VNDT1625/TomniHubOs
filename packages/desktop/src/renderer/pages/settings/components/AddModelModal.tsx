import type { IProvider } from '@/common/config/storage';
import ModalHOC from '@/renderer/utils/ui/ModalHOC';
import TomnyModal from '@/renderer/components/base/TomnyModal';
import { Button, Select } from '@arco-design/web-react';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import useModeModeList, { providerDiscoveryHint } from '@renderer/hooks/agent/useModeModeList';
import {
  isNewApiPlatform,
  MODEL_PLATFORMS,
  NEW_API_PROTOCOL_OPTIONS,
  detectNewApiProtocol,
} from '@/renderer/utils/model/modelPlatforms';

const AddModelModal = ModalHOC<{ data?: IProvider; onSubmit: (model: IProvider) => void }>(
  ({ modalProps, data, onSubmit, modalCtrl }) => {
    const { t } = useTranslation();
    const [model, setModel] = useState('');
    const [modelProtocol, setModelProtocol] = useState<string>('openai');
    const isNewApi = isNewApiPlatform(data?.platform ?? '');
    useEffect(() => {
      if (modalProps.visible) {
        setModel('');
        setModelProtocol('openai');
      }
    }, [modalProps.visible, data?.id]);
    const skipProtocol = useMemo(() => {
      if (!data?.base_url) return false;
      return MODEL_PLATFORMS.some(
        (p) => p.skipProtocolDetection && p.base_url && data.base_url.includes(new URL(p.base_url).host)
      );
    }, [data?.base_url]);
    const { data: modelList, isLoading, error, mutate } = useModeModeList(modalProps.visible ? data?.id : undefined);
    const existingModels = data?.models || [];
    const optionsList = useMemo(() => {
      return (modelList?.models ?? []).map((item) => ({
        ...item,
        disabled: data?.models?.includes(item.value) ?? false,
      }));
    }, [modelList, data?.models]);
    const handleConfirm = useCallback(() => {
      const normalized = model.trim();
      if (!data || !normalized || existingModels.includes(normalized)) return;
      const updatedData: IProvider = { ...data, models: [...existingModels, normalized] };

      // new-api 平台：添加模型协议配置 / new-api platform: add model protocol config
      // Skip for gateways with built-in format translation
      if (isNewApi && !skipProtocol) {
        updatedData.model_protocols = { ...data?.model_protocols, [normalized]: modelProtocol };
      }

      onSubmit(updatedData);
    }, [data, existingModels, model, modelProtocol, isNewApi, skipProtocol, onSubmit, modalCtrl]);

    return (
      <TomnyModal
        visible={modalProps.visible}
        onCancel={modalCtrl.close}
        header={{ title: t('settings.addModel'), showClose: true }}
        style={{ maxHeight: '90vh' }}
        contentStyle={{
          background: 'var(--dialog-fill-0)',
          borderRadius: 16,
          padding: '20px 24px',
          overflow: 'auto',
        }}
        onOk={handleConfirm}
        okText={t('common.confirm')}
        cancelText={t('common.cancel')}
        okButtonProps={{ disabled: !model.trim() || existingModels.includes(model.trim()) }}
      >
        <div className='flex flex-col gap-16px pt-20px'>
          <div className='space-y-8px'>
            <div className='text-13px font-500 text-t-secondary'>{t('settings.addModelPlaceholder')}</div>
            <Select
              showSearch
              options={optionsList}
              loading={isLoading}
              onChange={(value: string) => {
                setModel(value);
                if (isNewApi && !skipProtocol) setModelProtocol(detectNewApiProtocol(value));
              }}
              value={model}
              allowCreate
              placeholder={t('settings.addModelPlaceholder')}
              filterOption={(inputValue, option) => {
                const props = (option as React.ReactElement<{ value?: string; children?: React.ReactNode }>)?.props;
                const val = typeof props?.value === 'string' ? props.value : '';
                const lab = typeof props?.children === 'string' ? props.children : '';
                return (
                  val.toLowerCase().includes(inputValue.toLowerCase()) ||
                  lab.toLowerCase().includes(inputValue.toLowerCase())
                );
              }}
            ></Select>
            {error && (
              <div className='text-12px text-warning' role='status'>
                {providerDiscoveryHint(error)}
              </div>
            )}
            {!error && !isLoading && modelList && optionsList.length === 0 && (
              <div className='text-12px text-t-secondary'>
                No models returned. Enter a documented model ID manually.
              </div>
            )}
            <Button
              size='mini'
              disabled={!data?.id || isLoading}
              onClick={() => void mutate().catch((): void => undefined)}
            >
              {t('common.refresh', { defaultValue: 'Refresh' })}
            </Button>
          </div>

          {/* New API 协议选择 / New API Protocol Selection */}
          {isNewApi && !skipProtocol && (
            <div className='space-y-8px'>
              <div className='text-13px font-500 text-t-secondary'>{t('settings.modelProtocol')}</div>
              <Select
                value={modelProtocol}
                onChange={setModelProtocol}
                options={NEW_API_PROTOCOL_OPTIONS}
                triggerProps={{ getPopupContainer: (node) => node.parentElement || document.body }}
              />
              <div className='text-11px text-t-secondary leading-4'>{t('settings.modelProtocolTip')}</div>
            </div>
          )}

          <div className='space-y-8px'>
            {/* <div className='text-13px font-500 text-t-secondary'>{t('settings.current_modelsLabel')}</div>
          {existingModels.length === 0 ? (
            <div className='text-13px text-t-secondary bg-fill-1 rd-8px px-12px py-14px border border-dashed border-border-2'>{t('settings.addModelNoExisting')}</div>
          ) : (
            <div className='flex flex-wrap gap-8px bg-1 rd-8px px-12px py-10px border border-solid border-border-2'>
              {previewModels.map((item) => (
                <Tag key={item} bordered color='arcoblue' className='text-12px'>
                  {item}
                </Tag>
              ))}
              {remainingCount > 0 && <Tag bordered>{t('settings.addModelMoreCount', { count: remainingCount })}</Tag>}
            </div>
          )} */}
          </div>

          {/* <div className='text-12px tet-t-tertiary leading-5 bg-fill-1 rd-8px px-12px py-10px border border-dashed border-border-2'>{t('settings.addModelTips')}</div> */}
        </div>
        {/* <div className='text-12px text-t-secondary leading-5 my-4'>{model ? t('settings.addModelSelectedHint', { model }) : t('settings.addModelHint')}</div> */}
      </TomnyModal>
    );
  }
);

export default AddModelModal;
