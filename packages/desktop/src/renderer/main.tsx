/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

// Runtime patches must be imported early
import './utils/ui/runtimePatches';

// Browser adapter setup
import '@/common/adapter/browser';

// React and core dependencies
import type { PropsWithChildren } from 'react';
import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';

// Context providers
import { AuthProvider } from './hooks/context/AuthContext';
import { FeedbackProvider, useFeedback } from './hooks/context/FeedbackContext';
import { ThemeProvider } from './hooks/context/ThemeContext';
import { PreviewProvider } from './pages/conversation/Preview/context/PreviewContext';

// Arco Design
import { Button, ConfigProvider, Result, Space, Typography } from '@arco-design/web-react';
// Configure Arco Design to use React 18's createRoot, fixing Message component's CopyReactDOM.render error
import '@arco-design/web-react/es/_util/react-19-adapter';
import '@arco-design/web-react/dist/css/arco.css';
import enUS from '@arco-design/web-react/es/locale/en-US';
import jaJP from '@arco-design/web-react/es/locale/ja-JP';
import zhCN from '@arco-design/web-react/es/locale/zh-CN';
import zhTW from '@arco-design/web-react/es/locale/zh-TW';
import koKR from '@arco-design/web-react/es/locale/ko-KR';
import { useTranslation } from 'react-i18next';

// Styles
import 'uno.css';
import './styles/arco-override.css';
import './styles/tomni-ui.css';

// Config service — kick off initialization before i18n / theme modules load,
// so their startup paths (which await configService.whenReady()) observe the
// authoritative settings from the backend instead of the empty cache.
import { configService } from '@/common/config/configService';
import { ipcBridge } from '@/common';
configService.initialize().catch((err) => {
  console.error('Failed to initialize config:', err);
});

// i18n
import './services/i18n';
import { registerPwa } from './services/registerPwa';

import { mutate as swrMutate } from 'swr';
import { DETECTED_AGENTS_SWR_KEY, fetchDetectedAgents } from './utils/model/agentTypes';
import { repairAllCronJobTimeZonesOnce } from '@renderer/pages/cron/repairCronJobTimeZone';

// Components and utilities
import Layout from './components/layout/Layout';
import Router from './components/layout/Router';
import Sider from './components/layout/Sider';
import DevConsoleOverlay from './components/devtools/DevConsoleOverlay';
import InstallApprovalHost from './pages/integrations/installApproval/InstallApprovalHost';
import PluginBuilderHost from './pages/settings/ToolsSettings/PluginBuilderHost';
import { useAuth } from './hooks/context/AuthContext';
import { ConversationHistoryProvider } from './hooks/context/ConversationHistoryContext';
import HOC from './utils/ui/HOC';
import type { BackendStartupFailureInfo } from '@/common/types/platform/electron';

const TOMNI_DOWNLOAD_URL = 'https://github.com/VNDT1625/OmniAgent/';

// Patch Korean locale with missing properties from English locale
const koKRComplete = {
  ...koKR,
  Calendar: {
    ...koKR.Calendar,
    monthFormat: enUS.Calendar.monthFormat,
    yearFormat: enUS.Calendar.yearFormat,
  },
  DatePicker: {
    ...koKR.DatePicker,
    Calendar: {
      ...koKR.DatePicker.Calendar,
      monthFormat: enUS.Calendar.monthFormat,
      yearFormat: enUS.Calendar.yearFormat,
    },
  },
  Form: enUS.Form,
  ColorPicker: enUS.ColorPicker,
};

const arcoLocales: Record<string, typeof enUS> = {
  'zh-CN': zhCN,
  'zh-TW': zhTW,
  'ja-JP': jaJP,
  'ko-KR': koKRComplete,
  'en-US': enUS,
};

const AppProviders: React.FC<PropsWithChildren> = ({ children }) =>
  React.createElement(
    AuthProvider,
    null,
    React.createElement(
      ThemeProvider,
      null,
      React.createElement(
        PreviewProvider,
        null,
        React.createElement(
          FeedbackProvider,
          null,
          children,
          React.createElement(DevConsoleOverlay, null),
          React.createElement(InstallApprovalHost, null),
          React.createElement(PluginBuilderHost, null)
        )
      )
    )
  );

const Config: React.FC<PropsWithChildren> = ({ children }) => {
  const {
    i18n: { language },
  } = useTranslation();
  const arcoLocale = arcoLocales[language] ?? enUS;

  return React.createElement(ConfigProvider, { theme: { primaryColor: '#4E5969' }, locale: arcoLocale }, children);
};

const Main = () => {
  const { ready, status } = useAuth();
  const [configReady, setConfigReady] = useState(false);

  useEffect(() => {
    if (!ready) return;
    // WebUI must render the login route before authenticated configuration is
    // available. Waiting for protected settings/agent endpoints here creates a
    // bootstrap deadlock: unauthenticated requests fail while the login UI is
    // still hidden behind configReady.
    if (status !== 'authenticated') {
      setConfigReady(true);
      return;
    }
    setConfigReady(false);
    // Persisted configuration is the only blocking bootstrap dependency.
    // Agent discovery uses the event bridge and may remain pending when a
    // WebUI backend does not expose a desktop-only provider. Never let that
    // optional warm-up keep the entire authenticated renderer blank.
    configService
      .initialize()
      .catch((err) => {
        console.error('Failed to initialize config:', err);
      })
      .finally(() => setConfigReady(true));

    // Warm the shared SWR cache opportunistically. The pages that consume it
    // already own loading/empty states and can revalidate when the transport
    // becomes available.
    void fetchDetectedAgents()
      .then((agents) => swrMutate(DETECTED_AGENTS_SWR_KEY, agents, false))
      .catch((err) => {
        console.error('Failed to prefetch agents:', err);
      });
  }, [ready, status]);

  useEffect(() => {
    if (!ready || status !== 'authenticated') return;
    void repairAllCronJobTimeZonesOnce();
  }, [ready, status]);

  // A package changed by the main process (for example by /repotopackage in chat, which connects it after the install) tells
  // the open pages to read their lists again. Pages listen for the same window event the Hub already uses.
  // A burst of package state events (install, enable, quarantine) becomes one refresh for the open pages.
  useEffect(() => {
    let timer: number | undefined;
    const unsubscribe = ipcBridge.packagePlatform.stateChanged.on(() => {
      if (timer !== undefined) return;
      timer = window.setTimeout(() => {
        timer = undefined;
        window.dispatchEvent(new CustomEvent('tomni-packages-changed'));
      }, 150);
    });
    return () => {
      unsubscribe();
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, []);

  if (!ready || !configReady) {
    return null;
  }

  return (
    <Router
      layout={
        <ConversationHistoryProvider>
          <Layout sider={<Sider />} />
        </ConversationHistoryProvider>
      }
    />
  );
};

const App = HOC.Wrapper(Config)(Main);

const BackendIncompatibleRuntimeScreen: React.FC<{ failure: BackendStartupFailureInfo }> = ({ failure }) => {
  const { t } = useTranslation();
  const requiredVersions = failure.requiredVersions?.map((version) => `GLIBC_${version}`).join(', ');

  return (
    <div className='min-h-screen flex items-center justify-center bg-bg-1 px-6 text-center text-t-1'>
      <Result
        status='warning'
        title={t('common.backendStartup.incompatibleRuntime.title')}
        subTitle={
          <div className='mx-auto max-w-[560px] text-t-secondary'>
            <Typography.Paragraph className='m-0'>
              {t('common.backendStartup.incompatibleRuntime.description')}
            </Typography.Paragraph>
            {requiredVersions ? (
              <Typography.Paragraph className='mt-3 mb-0 text-12px text-t-tertiary'>
                {t('common.backendStartup.incompatibleRuntime.requiredVersions', { versions: requiredVersions })}
              </Typography.Paragraph>
            ) : null}
          </div>
        }
      />
    </div>
  );
};

const BackendIncompleteInstallationScreen: React.FC = () => {
  const { t } = useTranslation();
  const { openFeedback } = useFeedback();

  const handleDownload = () => {
    window.open(TOMNI_DOWNLOAD_URL, '_blank', 'noopener,noreferrer');
  };

  const handleFeedback = () => {
    void openFeedback({ module: 'system-settings' });
  };

  return (
    <div className='min-h-screen flex items-center justify-center bg-bg-1 px-6 text-center text-t-1'>
      <Result
        status='error'
        title={t('common.backendStartup.incompleteInstallation.title')}
        subTitle={
          <div className='mx-auto max-w-[560px] text-t-secondary'>
            <Typography.Paragraph className='m-0'>
              {t('common.backendStartup.incompleteInstallation.description')}
            </Typography.Paragraph>
          </div>
        }
        extra={
          <Space wrap>
            <Button type='primary' onClick={handleDownload}>
              {t('common.backendStartup.incompleteInstallation.downloadLatest')}
            </Button>
            <Button onClick={handleFeedback}>
              {t('common.backendStartup.incompleteInstallation.sendDiagnostics')}
            </Button>
          </Space>
        }
      />
    </div>
  );
};

const BackendStartupFailureScreen: React.FC<{ failure: BackendStartupFailureInfo }> = ({ failure }) => {
  if (failure.reason === 'backend_incompatible_runtime') {
    return <BackendIncompatibleRuntimeScreen failure={failure} />;
  }

  return (
    <FeedbackProvider>
      <BackendIncompleteInstallationScreen />
    </FeedbackProvider>
  );
};

void registerPwa();

const root = createRoot(document.getElementById('root')!);
const backendStartupFailure = window.__backendStartupFailure;
const shouldShowBackendStartupFailureScreen =
  backendStartupFailure?.reason === 'backend_incompatible_runtime' ||
  backendStartupFailure?.reason === 'backend_incomplete_installation';
if (backendStartupFailure && shouldShowBackendStartupFailureScreen) {
  root.render(
    <Config>
      <BackendStartupFailureScreen failure={backendStartupFailure} />
    </Config>
  );
} else {
  root.render(
    <AppProviders>
      <App />
    </AppProviders>
  );
}
