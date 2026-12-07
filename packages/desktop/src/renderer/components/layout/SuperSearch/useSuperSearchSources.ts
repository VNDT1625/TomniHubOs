/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import type { TChatConversation } from '@/common/config/storage';
import type { PackageContributionState, PackageListing, PackageSearchSourceContribution, RegisteredPackageContribution } from '@/common/packages';
import type { LibraryEntrySummary } from '@/common/integrations/library/libraryContracts';
import { HUB_APPS } from '@/renderer/pages/guid/HubHome/catalog';
import { getRunnablePackageModules } from '@/renderer/pages/hub/PackageAppHost';
import { packageClient } from '@/renderer/pages/hub/packageClient';
import type { SuperSearchConfig } from './engine/config';
import type { SearchProvider } from './engine/types';
import {
  createConnectedProvider,
  discoverSearchTools,
  type ConnectedInvoker,
  type ConnectedServerInfo,
} from './providers/connectedProvider';
import { buildAppEntries, createAppsProvider } from './providers/appsProvider';
import { buildLocalEntries, createLibraryFilesProvider } from './providers/localCorpus';
import { createPackageSearchProviders, onPackageSearchSourceAdaptersChanged } from './providers/packageSources';
import { createLocalProvider } from './providers/localProvider';
import {
  createCustomProvider,
  createEngineProvider,
  createWebProvider,
  WEB_ENGINES,
  type WebLabels,
} from './providers/webSources';
import type { SuperSearchMode } from './useSuperSearch';

const aliasFromName = (name: string): string => {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
    .slice(0, 8);
  return slug.length > 0 ? slug : 'mcp';
};

export type UseSuperSearchSourcesOptions = {
  mode: SuperSearchMode;
  config: SuperSearchConfig;
  /** Live data (conversations, connected servers) is loaded each time the panel becomes active. */
  active: boolean;
  /** Host-supplied executor for connected search tools. Absent = connected sources report "unavailable". */
  invokeConnected?: ConnectedInvoker;
};

/**
 * Builds the provider list for the current mode. In the Browser app only the general search engines
 * are offered; elsewhere the in-app, web, per-site and connected sources are.
 */
export const useSuperSearchSources = ({
  mode,
  config,
  active,
  invokeConnected,
}: UseSuperSearchSourcesOptions): SearchProvider[] => {
  const { t } = useTranslation();
  const [conversations, setConversations] = useState<TChatConversation[]>([]);
  const [servers, setServers] = useState<ConnectedServerInfo[]>([]);
  const [listings, setListings] = useState<PackageListing[]>([]);
  const [libraryEntries, setLibraryEntries] = useState<LibraryEntrySummary[]>([]);
  const [packageSearchSources, setPackageSearchSources] = useState<RegisteredPackageContribution<PackageSearchSourceContribution>[]>([]);
  const [adapterRevision, setAdapterRevision] = useState(0);

  useEffect(() => {
    if (!active || mode !== 'hub') return undefined;
    let cancelled = false;
    void ipcBridge.database.getUserConversations
      .invoke({ limit: 100 })
      .then((res: { items?: TChatConversation[] }) => {
        if (!cancelled && res?.items) setConversations(res.items);
      })
      .catch(() => {});
    void ipcBridge.mcpService.listServers
      .invoke()
      .then((list) => {
        if (!cancelled && Array.isArray(list)) setServers(list);
      })
      .catch(() => {});
    // The same package listing feeds the Store and the shell launcher; a failure just leaves built-in apps.
    void Promise.resolve()
      .then(() => packageClient.list())
      .then((items) => {
        if (!cancelled && Array.isArray(items)) setListings(items);
      })
      .catch(() => {});
    const libraryApi = window.electronAPI?.library;
    if (libraryApi) {
      void libraryApi.list().then((result) => {
        if (!cancelled && result.ok) setLibraryEntries(result.data);
      }).catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [active, mode]);

  useEffect(() => onPackageSearchSourceAdaptersChanged(() => setAdapterRevision((revision) => revision + 1)), []);

  useEffect(() => {
    if (!active || mode !== 'hub') {
      setPackageSearchSources([]);
      return undefined;
    }
    let cancelled = false;
    const controller = new AbortController();
    const apply = (state: PackageContributionState): void => {
      if (!cancelled) setPackageSearchSources(state.snapshot.searchSources ?? []);
    };
    const refresh = async (): Promise<number> => {
      try {
        const state = await packageClient.contributions();
        apply(state);
        return state.snapshot.revision;
      } catch {
        if (!cancelled) setPackageSearchSources([]);
        return 0;
      }
    };
    let unsubscribe = () => {};
    try {
      unsubscribe = packageClient.onContributionsChanged(() => { void refresh(); });
    } catch {
      // Missing push bridge: fail closed; no package source adapter can be invoked.
    }
    const poll = (revision: number): void => {
      if (cancelled) return;
      void packageClient.waitForContributions(revision, controller.signal)
        .then((update) => {
          if (cancelled) return;
          apply(update.state);
          poll(update.state.snapshot.revision);
        })
        .catch(() => {
          if (!cancelled) setPackageSearchSources([]);
        });
    };
    void refresh().then((revision) => {
      if (typeof packageClient.contributionUpdateMode === 'function' && packageClient.contributionUpdateMode() === 'long-poll') poll(revision);
    });
    return () => {
      cancelled = true;
      controller.abort();
      unsubscribe();
    };
  }, [active, mode]);

  return useMemo(() => {
    const labels: WebLabels = {
      webLabel: t('common.superSearch.source.web'),
      searchWith: (engine, query) => t('common.superSearch.web.searchWith', { engine, query }),
      openSite: (site) => t('common.superSearch.web.openSite', { site }),
    };
        const engineProvider = (engine: typeof WEB_ENGINES[number]): SearchProvider => {
      const base = createEngineProvider(engine, labels);
      if (engine.id !== 'youtube') return base;
      return { ...base, timeoutMs: 9500, search: async context => {
        const fallback = await base.search(context);
        if (context.scope !== 'youtube' || context.signal.aborted || context.query.length < 2 || context.query.length > 160 || /^https?:\/\//i.test(context.query)) return fallback;
                context.onPartial?.(fallback);
        try {
          const videos = await ipcBridge.systemSettings.searchYoutubeVideos.invoke({query:context.query});
          if(context.signal.aborted || !Array.isArray(videos)) return fallback;
          const hits = videos.slice(0,6).filter(video=>video && typeof video.id==='string' && /^[A-Za-z0-9_-]{11}$/u.test(video.id) && typeof video.title==='string').map((video,index)=>({id:'youtube:video:'+video.id,sourceId:'youtube',title:video.title,subtitle:video.channel,score:1-index*.04,icon:'site' as const,action:{kind:'url' as const,url:'https://www.youtube.com/watch?v='+video.id},video}));
          return [...hits,...fallback];
        } catch { return fallback; }
      }};
    };
    if (mode === 'browser') {
      return WEB_ENGINES.filter((engine) => engine.isSearchEngine || engine.id === 'youtube').map(engineProvider);
    }
    const translate = (key: string): string => t(key);
    const libraryProvider = createLibraryFilesProvider(
      t('guid.hubHome.library.title'),
      libraryEntries,
      typeof window === 'undefined' ? undefined : window.electronAPI?.library?.searchContentIndex
    );
    const packageProviders = createPackageSearchProviders(packageSearchSources);
    return [
      ...(libraryProvider ? [libraryProvider] : []),
      ...packageProviders,
      createLocalProvider(t('common.superSearch.source.local'), () =>
        buildLocalEntries({ t: translate, conversations })
      ),
      createAppsProvider(t('common.superSearch.source.apps'), () =>
        buildAppEntries({
          builtIns: HUB_APPS.map((app) => ({
            id: app.id,
            packageId: app.packageId,
            moduleId: app.moduleId,
            category: app.category,
            path: app.path,
            title: t(app.labelKey),
            description: t(app.descriptionKey),
          })),
          listings,
          runnableModulesOf: getRunnablePackageModules,
        })
      ),
      createWebProvider(labels, config.browserEngine),
      ...WEB_ENGINES.map(engineProvider),
      ...config.custom.map((definition) => createCustomProvider(definition, labels)),
      ...discoverSearchTools(servers).map((tool) =>
        createConnectedProvider(tool, invokeConnected, aliasFromName(tool.serverName))
      ),
    ];
  }, [t, mode, conversations, servers, listings, libraryEntries, packageSearchSources, adapterRevision, config.browserEngine, config.custom, invokeConnected]);
};
