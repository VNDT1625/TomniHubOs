/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Card, InputNumber } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import NotActiveNotice from './components/NotActiveNotice';
import SettingsPageWrapper from './components/SettingsPageWrapper';
import { useNavigate } from 'react-router-dom';
import { ArrowUpRight, Activity } from 'lucide-react';
import { Button } from '@arco-design/web-react';

/**
 * Billing & usage: Tomny does not count tokens or cost yet, so this page shows what is planned without
 * numbers. Model providers bill the user directly.
 */
const BillingSettings: React.FC = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const tiles = [
    { label: 'settings.billingSettings.promptTokens', hint: 'settings.billingSettings.promptTokensDesc' },
    { label: 'settings.billingSettings.completionTokens', hint: 'settings.billingSettings.completionTokensDesc' },
    { label: 'settings.billingSettings.estimatedCost', hint: 'settings.billingSettings.estimatedCostDesc' },
  ] as const;

  return (
    <SettingsPageWrapper contentClassName='max-w-960px'>
      <div className='settings-stack'>
        <div className='settings-panel settings-action-strip'>
          <Activity size={22} aria-hidden='true' />
          <div className='settings-action-strip__copy'>
            <h2 className='settings-panel__heading'>Usage &amp; Quota</h2>
            <p>{t('settings.modelsProvidersTab', { defaultValue: 'Models & Providers' })}</p>
          </div>
                    <Button data-tomny-guide='settings.billing.viewDetails' icon={<ArrowUpRight size={16} />} onClick={() => navigate('/settings/model')}>
            {t('settings.gatewayViewMore', { defaultValue: 'View details' })}
          </Button>
        </div>
        <NotActiveNotice detail={t('settings.notActive.billing')} />

        <Card title={t('settings.billingSettings.usageTitle')} bordered={false} className='settings-flat-section'>
          <div className='settings-summary-strip'>
            {tiles.map((tile) => (
              <div key={tile.label} className='settings-metric-card'>
                <span className='text-11px text-t-tertiary'>{t(tile.label)}</span>
                <strong className='text-26px text-t-tertiary tabular-nums'>—</strong>
                <small className='text-10px text-t-tertiary'>{t(tile.hint)}</small>
              </div>
            ))}
          </div>
        </Card>

        <Card title={t('settings.billingSettings.spendingCapTitle')} bordered={false} className='settings-flat-section'>
          <div className='settings-preference-row'>
            <div>
              <strong className='text-14px text-t-primary'>{t('settings.billingSettings.spendingCapHeading')}</strong>
              <p className='text-12px text-t-tertiary m-0 mt-2px'>{t('settings.billingSettings.spendingCapDesc')}</p>
            </div>
            <div className='flex items-center gap-8px'>
              <span>{t('settings.billingSettings.spendingCapLabel')}</span>
              <InputNumber style={{ width: 120 }} prefix='$' disabled />
            </div>
          </div>
        </Card>
      </div>
    </SettingsPageWrapper>
  );
};

export default BillingSettings;
