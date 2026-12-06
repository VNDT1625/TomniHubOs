/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The `chrome.*` shim without Electron (docs/platform/repotopackage-design.md section 12.3): grant registry, router,
 * the API groups and the event bus, behind the {@link ExtensionShimPort} that the extension host drives.
 *
 * Adding an API group means: write its `ApiMethod` list under `groups/`, add it to {@link createExtensionShim}, and
 * (when the preload installs it) add its namespace to `SHIM_NAMESPACES` in `contract.ts`. A unit test compares the
 * preload spec with the router so the two cannot drift.
 */

import { EXTENSION_ID_PATTERN } from '@process/integrations/browserExtensions/api/contract';
import {
  createGrantRegistry,
  grantSeedFromManifest,
  type ExtensionGrantSeed,
} from '@process/integrations/browserExtensions/api/grants';
import {
  defaultSiteAccessConfig,
  effectiveSiteAccess,
  type SiteAccessConfig,
} from '@/common/integrations/extensions/siteAccess';
import type { GrantRegistry, OptionalGrantStore } from '@process/integrations/browserExtensions/api/grants';
import { createActionApi, type ActionStore } from '@process/integrations/browserExtensions/api/groups/ui/action';
import {
  createContextMenusApi,
  type ContextMenusPort,
} from '@process/integrations/browserExtensions/api/groups/browser/contextMenus';
import { createCookiesApi, type CookiesPort } from '@process/integrations/browserExtensions/api/groups/data/cookies';
import {
  createDownloadsApi,
  type DownloadsPort,
} from '@process/integrations/browserExtensions/api/groups/data/downloads';
import {
  createStorageSyncApi,
  type SyncStoragePort,
} from '@process/integrations/browserExtensions/api/groups/data/storageSync';
import { createWindowsApi, type WindowsPort } from '@process/integrations/browserExtensions/api/groups/browser/windows';
import {
  createWebNavigationApi,
  type WebNavigationPort,
} from '@process/integrations/browserExtensions/api/groups/browser/webNavigation';
import {
  createNotificationsApi,
  type NotificationsPort,
} from '@process/integrations/browserExtensions/api/groups/ui/notifications';
import {createDebuggerApi,type DebuggerPort} from '@process/integrations/browserExtensions/api/groups/browser/debugger';
import {createNativeMessagingApi,type NativeMessagingPort} from '@process/integrations/browserExtensions/api/groups/data/nativeMessaging';
import {createSidePanelApi,type SidePanelPort} from '@process/integrations/browserExtensions/api/groups/ui/sidePanel';
import {createIdentityApi,type IdentityPort} from '@process/integrations/browserExtensions/api/groups/ui/identity';
import {createWebRequestApi,type WebRequestPort} from '@process/integrations/browserExtensions/api/groups/browser/webRequest';
import {createBookmarksApi,type BookmarkPort} from '@process/integrations/browserExtensions/api/groups/data/bookmarks';
import {createHistoryApi} from '@process/integrations/browserExtensions/api/groups/data/history';
import {createOffscreenApi,type OffscreenPort} from '@process/integrations/browserExtensions/api/groups/ui/offscreen';
import { createCommandsApi, type CommandsPort } from '@process/integrations/browserExtensions/api/groups/ui/commands';
import { createTabsApi, type TabsPort } from '@process/integrations/browserExtensions/api/groups/browser/tabs';
import { createDeclarativeNetRequestApi } from '@process/integrations/browserExtensions/api/groups/declarativeNetRequest';
import {
  createPermissionsApi,
  denyAllPrompt,
  type PermissionPromptPort,
} from '@process/integrations/browserExtensions/api/groups/permissions';
import {
  createApiRouter,
  type ApiAuditEntry,
  type ApiRouter,
} from '@process/integrations/browserExtensions/api/router';
import {
  createExtensionEventBus,
  type ApiGroup,
  type ExtensionEventBus,
  type ExtensionShimPort,
} from '@process/integrations/browserExtensions/api/types';

/** What the Hub offers the groups that need more than the extension's own grants. A group without its port answers UNSUPPORTED. */
export type ShimPorts = Readonly<{
  tabs?: TabsPort;
  contextMenus?: ContextMenusPort;
  cookies?: CookiesPort;
  windows?: WindowsPort;
  webNavigation?: WebNavigationPort;
  notifications?: NotificationsPort;
  downloads?: DownloadsPort;
  /** The local store behind `chrome.storage.sync`. Absent: the sync API answers UNSUPPORTED. */
  syncStorage?: SyncStoragePort;
    commands?: CommandsPort;
    offscreen?: OffscreenPort;
    bookmarks?: BookmarkPort;
    webRequest?:WebRequestPort;
    identity?:IdentityPort;
    sidePanel?:SidePanelPort;
  debugger?:DebuggerPort;
  nativeMessaging?:NativeMessagingPort;
}>;

export type ExtensionShimDeps = Readonly<{
  ports?: ShimPorts;
  /** Asks the person for an optional permission. Defaults to refusing. */
  prompt?: PermissionPromptPort;
  /** Keeps optional grants across restarts. Defaults to memory only. */
  optionalGrants?: OptionalGrantStore;
    audit?: (entry: ApiAuditEntry) => void;
  invokeActionShortcut?:(extensionId:string)=>boolean;
  log?: (message: string, error?: unknown) => void;
}>;

export type ExtensionShim = Readonly<{
  port: ExtensionShimPort;
  router: ApiRouter;
  grants: GrantRegistry;
  events: ExtensionEventBus;
  /** Toolbar state of every extension (title, popup, badge) and the way to report a click; T4.5 reads it. */
    action: ActionStore;
  /** Main-only user gesture; never registered as a chrome API. */
  invokeUserAction:(extensionId:string)=>{popup:string;tabId:number}|undefined;
  /** Stops listening to the ports. */
  dispose: () => void;
}>;

export const createExtensionShim = (deps: ExtensionShimDeps = {}): ExtensionShim => {
  const log =
    deps.log ?? ((message: string, error?: unknown) => console.error(`[BrowserExtensions] ${message}`, error));
  const grants = createGrantRegistry({
    ...(deps.optionalGrants === undefined ? {} : { store: deps.optionalGrants }),
    log: (message) => log(message),
  });
  const events = createExtensionEventBus();
    const ports = deps.ports ?? {};
  const activeTabGrants=new Map<string,{tabId:number;url:string;expires:number;grant:ReturnType<GrantRegistry['get']>}>();
  const hasActiveTabGrant=(extensionId:string,tab:{id:number;url:string;active:boolean}):boolean=>{
    const entry=activeTabGrants.get(extensionId);
    return !!entry&&entry.grant===grants.get(extensionId)&&entry.expires>Date.now()&&tab.active&&entry.tabId===tab.id&&entry.url===tab.url;
  };
  const revokeTab=ports.tabs?.subscribe(event=>{
    if(event.type==='removed'||(event.type==='updated'&&(event.changes.url!==undefined||event.changes.status==='loading'))){
      const tabId=event.type==='removed'?event.tabId:event.tab.id;
      for(const [id,entry] of activeTabGrants)if(entry.tabId===tabId)activeTabGrants.delete(id);
    }
  });
  const context = { grants, events,hasActiveTabGrant };
  const action = createActionApi(context, ports.tabs);
    const sessionStorage=createStorageSyncApi(context,undefined,'session');
      const offscreen=createOffscreenApi(context,ports.offscreen);
    const history=createHistoryApi(context,ports.webNavigation,ports.tabs);
    const identity=createIdentityApi(context,ports.identity);
    const sidePanel=createSidePanelApi(context,ports.tabs,ports.sidePanel);
  const debuggerApi=createDebuggerApi(context,ports.tabs,ports.debugger);
  const nativeMessaging=createNativeMessagingApi(context,ports.nativeMessaging);
  const groups: readonly ApiGroup[] = [
        offscreen,
            history,
        identity,
        sidePanel,
    debuggerApi,
    nativeMessaging,



        createBookmarksApi(context,ports.bookmarks),
    createWebRequestApi(context,ports.webRequest,ports.tabs),


    { methods: createPermissionsApi({ prompt: deps.prompt ?? denyAllPrompt, events }) },
    { methods: createDeclarativeNetRequestApi() },
    createTabsApi(context, ports.tabs),
    createContextMenusApi(context, ports.contextMenus),
    action,
    createCookiesApi(context, ports.cookies),
    createWindowsApi(context, ports.windows, ports.tabs),
    createWebNavigationApi(context, ports.webNavigation, ports.tabs),
    createNotificationsApi(context, ports.notifications),
    createDownloadsApi(context, ports.downloads),
        createStorageSyncApi(context, ports.syncStorage),
    sessionStorage,
        createCommandsApi(context,ports.commands,process.platform,(id,tabId)=>ports.tabs?.list().some(tab=>tab.id===tabId&&tab.active&&!tab.loading&&/^https?:\/\//u.test(tab.url))===true&&deps.invokeActionShortcut?.(id)===true),
  ];
  const router = createApiRouter({
    grants,
    methods: groups.flatMap((group) => group.methods),
    audit:
      deps.audit ??
      ((entry) => {
        log(
          `API ${entry.method} ${entry.outcome}${entry.code === undefined ? '' : ` (${entry.code})`}`,
          entry.extensionId
        );
      }),
  });

  // Each attached extension keeps its manifest seed and the person's site access. The grants registry is rebuilt from
  // them: a broad host permission is active only under `all-sites`, or for a site the person allowed.
  const attached = new Map<string, Readonly<{ seed: ExtensionGrantSeed; siteAccess: SiteAccessConfig }>>();
    // Electron webRequest competes with native DNR even for terminal events.
  // Prefer native filtering whenever a DNR-capable extension is attached.
  const refreshNetwork=():void=>{
    const entries=[...attached.values()];
    const hasDnr=entries.some(({seed})=>seed.staticRulesets.length>0||[...seed.permissions,...seed.optionalPermissions].some(p=>p.startsWith('declarativeNetRequest')));
    const wanted=entries.some(({seed})=>grants.get(seed.extensionId)?.hasPermission('webRequest'));
    ports.webRequest?.setEnabled?.(wanted&&!hasDnr);
  };
  const unsubscribeNetwork=events.subscribe(event=>{if(event.name==='permissions.onAdded'||event.name==='permissions.onRemoved')refreshNetwork();});
  const applySiteAccess = (extensionId: string): void => {
    const entry = attached.get(extensionId);
    if (entry === undefined) return;
    const view = effectiveSiteAccess({
      declared: entry.seed.hostPermissions,
      optional: entry.seed.optionalHostPermissions,
      config: entry.siteAccess,
    });
        grants.register({ ...entry.seed, hostPermissions: view.active });
    refreshNetwork();
  };

  const port: ExtensionShimPort = {
    attach: (input) => {
      const { extensionId, packageId, connectionId, manifest } = input;
      if (!EXTENSION_ID_PATTERN.test(extensionId)) throw new Error('The extension id is not well formed.');
      const seed = grantSeedFromManifest({ extensionId, packageId, connectionId }, manifest);
      if (seed === undefined) throw new Error('The extension manifest cannot be used by the Chrome API shim.');
            activeTabGrants.delete(extensionId);
            sessionStorage.reset(extensionId);
            offscreen.reset(extensionId);
            history.reset(extensionId);
            identity.reset(extensionId);
            sidePanel.reset(extensionId);
      debuggerApi.reset(extensionId);
      nativeMessaging.reset(extensionId);
      attached.set(extensionId, {
        seed,
        siteAccess: input.siteAccess ?? defaultSiteAccessConfig(seed.hostPermissions),
      });
      applySiteAccess(extensionId);
    },
    detach: (extensionId) => {
            activeTabGrants.delete(extensionId);
            sessionStorage.reset(extensionId);
            offscreen.reset(extensionId);
            history.reset(extensionId);
            identity.reset(extensionId);
            sidePanel.reset(extensionId);
      debuggerApi.reset(extensionId);
      nativeMessaging.reset(extensionId);
      attached.delete(extensionId);
            grants.unregister(extensionId);
      refreshNetwork();
    },
    setSiteAccess: (extensionId, siteAccess) => {
      const entry = attached.get(extensionId);
      if (entry === undefined) return;
            activeTabGrants.delete(extensionId);
                  offscreen.reset(extensionId);
            history.reset(extensionId);
            identity.reset(extensionId);
            sidePanel.reset(extensionId);
      debuggerApi.reset(extensionId);
      nativeMessaging.reset(extensionId);
      attached.set(extensionId, { ...entry, siteAccess });
      applySiteAccess(extensionId);
    },
  };
  return {
    port,
    router,
    grants,
    events,
        action: action.store,
    invokeUserAction:extensionId=>{
      const grant=grants.get(extensionId);
      const tab=ports.tabs?.list().find(item=>item.active&&!item.loading&&/^https?:\/\//u.test(item.url));
             if(!grant||!tab)return undefined;
              nativeMessaging.userAction(extensionId);
       debuggerApi.userAction(extensionId);
      if(grant.hasPermission('activeTab'))activeTabGrants.set(extensionId,{tabId:tab.id,url:tab.url,expires:Date.now()+300_000,grant});
      const popup=action.store.get(extensionId,tab.id)?.popup??'';
            if(sidePanel.userAction(extensionId,tab,!popup))return {popup:'',tabId:tab.id};
      if(!popup)action.store.click(extensionId,tab.id);
      return {popup,tabId:tab.id};
    },
    dispose: () => {
            revokeTab?.();
      unsubscribeNetwork();
      ports.webRequest?.setEnabled?.(false);
      activeTabGrants.clear();
      for (const group of groups) group.dispose?.();
    },
  };
};
