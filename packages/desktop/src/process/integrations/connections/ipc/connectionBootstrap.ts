/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import { app, dialog, ipcMain, net, shell, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { JsonlDurableEventStore } from '@process/services/agentChat/durability';
import i18n, { i18nReady } from '@process/services/i18n';
import type { ConnectionRegistry } from '@process/integrations/connections/core/registry';
import type { ConnectionRuntime } from '@process/integrations/connections/wiring/connectionRuntime';
import type { ApprovalSubject } from '@process/integrations/connections/core/types';
import { registerCoreWorkspacePackageCliPort } from '@process/agentRuntime/agentMesh/mcp/coreWorkspaceServer';
import {
  collectOwnSecretValues,
  createCorePackageCliPort,
  createPackageCliService,
} from '@process/integrations/connections/cli/packageCliService';
import { getPackageSecretPort } from '@process/resources/packageSecrets/packageSecretPort';
import { registerPackageConnectionsBridge } from './connectionBridge';
import { registerExtensionStripBridge } from './extensionStripBridge';
import { createExtensionStripActions } from './extensionStripActions';
import { activeBrowserTabUrl } from '@process/browser/browserBridge';
import { webOriginOf } from '@/common/integrations/extensions/siteAccess';
import {
  EXTENSION_PREFS_FILE,
  sharedExtensionUserState,
} from '@process/integrations/browserExtensions/state/userState';
import {
  defaultExtensionHostManager,
  loadedStripRecords,
} from '@process/integrations/connections/hosts/exec/extensionHost';
import { registerRepoStoreBridge } from './repoStoreBridge';
import { registerLocalKeyBridge } from './localKeyBridge';
import {
  countLocalBuiltPackages,
  revokeLocalSigningKey,
} from '@process/integrations/connections/wiring/localRevocation';
import type { ExtensionInstallDeps } from '@process/integrations/repoSources/folder';
import { registerPackageCliBridge } from './packageCliBridge';
import {
  setInstallActivationConfirm,
  type InstallActivationAnswer,
  type InstallActivationItem,
  type InstallActivationRequest,
} from '@process/integrations/connections/wiring/installActivation';
import { setPackageEnabled } from '@process/integrations/connections/wiring/packageSwitch';
import {
  createStartAgainRunner,
  setStartAgainRunner,
} from '@process/integrations/connections/wiring/startAgainApproval';
import { INSTALL_APPROVAL_CHANNELS } from '@/common/types/platform/packageConnections';
import { createInstallApprovalBroker } from './installApprovalBroker';
import {
  createServiceNotifier,
  packageUpdateEvent,
  type InternalEvent,
} from '@process/system/hubActivity/notifications/internalNotificationSources';
import { registerLauncherBridge, launchInstalledApplication } from './launcherBridge';
import { registerConnectorBridge } from '@process/connectors/connectorBridge';
import { BLENDER_DATA_FOLDER_CONFIG_KEY } from '@/common/integrations/connectors/blenderDataFolder';
import type { DataRootPorts } from '@process/connectors/blender/policy/dataRoots';
import { registerBlenderDataFolderBridge } from '@process/connectors/blender/settings/dataFolderBridge';
import { createBlenderDataRootPorts } from '@process/connectors/blender/settings/dataFolderPorts';
import { createBlenderDataFolderService } from '@process/connectors/blender/settings/dataFolderService';
import { ProcessConfig } from '@process/utils/initStorage';
import { createNodeConnectPorts } from '@process/connectors/connect/nodePorts';
import { createPairingService, createPairingKeyStore, createPackagePairingVault, createLoopbackTransport } from '@process/connectors/blender/pairing';
import { probeAddonIdentity } from '@process/connectors/connect/identity';
import { createConnectService } from '@process/connectors/connect/service';
import { createConnectorToolGate, setConnectorToolGate } from '@process/connectors/gate';
import { createConnectorSetup, createVersionedFolderCandidates } from '@process/connectors/setup';
import { createConnectorToolIndex } from '@process/connectors/toolIndex';
import { connectorAnnotationCache } from '@process/connectors/toolClass';
import { readInside } from '@process/integrations/connections/core/registry';
import { getRuntimeProbe } from '@process/integrations/connections/core/runtimeProbe';
import { createNativeInstalledAppProbe } from '@process/integrations/runtime/installedAppProbe';
import { createLauncherBindings } from '@process/integrations/runtime/launcherBindings';

type Options = Readonly<{
  getWindow: () => BrowserWindow | null;
  verifySender: (event: IpcMainInvokeEvent) => boolean;
  registry: ConnectionRegistry;
  /** Rules (S11) and services (S17) of the connection runtime; without them those channels are not registered. */
  runtime?: Pick<ConnectionRuntime, 'rules' | 'services'>;
}>;

/**
 * The `chromeWebStoreSource` switch (D14). On by default (owner decision 2026-10-15): the Web Store source still verifies every download (CRX3 proof, allowed hosts).
 * See D14 in docs/platform/repotopackage-design.md.
 */
const CHROME_WEB_STORE_SOURCE_ENABLED = true;

/** The native dialog shows at most this much of the description; the full text stays in the approval hash. */
const MAX_DETAIL_CHARS = 1800;

/** The install dialog shows at most this much; the approval hashes cover the whole description regardless. */
const MAX_ACTIVATION_DETAIL_CHARS = 3000;

const activationDetailOf = (items: readonly InstallActivationItem[]): string => {
  const text = items
    .map((item) =>
      [
        `${item.kind}: ${item.subject.title}`,
        ...item.subject.lines.map((line) => `  ${line.label}: ${line.value}`),
      ].join('\n')
    )
    .join('\n\n');
  return text.length > MAX_ACTIVATION_DETAIL_CHARS ? `${text.slice(0, MAX_ACTIVATION_DETAIL_CHARS - 1)}…` : text;
};

const detailOf = (subject: ApprovalSubject): string => {
  const text = subject.lines.map((line) => `${line.label}: ${line.value}`).join('\n');
  return text.length > MAX_DETAIL_CHARS ? `${text.slice(0, MAX_DETAIL_CHARS - 1)}…` : text;
};

/**
 * Wires the connection controls to the application main frame, a native confirmation and content-free receipts.
 * Only the main window's top frame may call them.
 */
/**
 * Dependencies of the extension sources (folder, .zip, .crx, Web Store). The build uses Main's own signing key and
 * output directory, exactly as `/repotopackage` does; the renderer supplies only the source it was allowed to name.
 */
const extensionInstallDeps = async (): Promise<ExtensionInstallDeps> => {
  const [{ buildTomnyPackageFromRepo }, packageBridge, { createRepoToPackageEnvironment }] = await Promise.all([
    import('@process/extensions/package-manager/repoPackaging/packager'),
    import('@process/extensions/package-manager/packageBridge'),
    import('@process/services/database/nativeConversation/repoToPackageEnvironment'),
  ]);
  const environment = createRepoToPackageEnvironment(undefined);
  return {
    build: (request) =>
      buildTomnyPackageFromRepo({
                source: request.source,
        packageId:request.packageId,
        version:request.version,
        name:request.name,
        allowLocalOutsideWorkspace: true,
        outputDirectory: environment.outputDirectory,
        signing: {
          keyDirectory: environment.keyStore.directory,
          protect: environment.keyStore.protect,
          unprotect: environment.keyStore.unprotect,
        },
        ...(request.signal === undefined ? {} : { signal: request.signal }),
        ...(request.onProgress === undefined ? {} : { onProgress: request.onProgress }),
      }),
    install: (artifactPath) => packageBridge.installLocalBuiltPackage(artifactPath, { activateConnections: true }),
    discardArtifact: (artifactPath) => rm(artifactPath, { force: true }),
  };
};

/** The display name of an installed package for the approval dialog; undefined when it is not installed. */
const packageNameOf = async (packageId: string): Promise<string | undefined> => {
  const bridge = await import('@process/extensions/package-manager/packageBridge');
  const service = bridge.getPackageManagerService();
  const listing = await service.status(packageId).catch((): undefined => undefined);
  return listing?.manifest.name;
};

/** How long the start-again question waits for the main window to load before it gives up for this app run. */
const START_AGAIN_WINDOW_WAIT_MS = 10 * 60_000;

/** Service errors and package updates go through the Notification Hub's own source mechanism (`ingest`). */
const notifyHub = (event: InternalEvent): void => {
  void import('@process/system/hubActivity/notifications/notificationHubBridge')
    .then((module) => module.getNotificationHub()?.ingest(event))
    .catch((): undefined => undefined);
};
const START_AGAIN_WINDOW_POLL_MS = 500;

/** The main window once it exists and has finished loading; undefined when that does not happen within the wait. */
const loadedMainWindow = async (getWindow: () => BrowserWindow | null): Promise<BrowserWindow | undefined> => {
  const deadline = Date.now() + START_AGAIN_WINDOW_WAIT_MS;
  while (Date.now() < deadline) {
    const window = getWindow();
    if (window && !window.isDestroyed() && !window.webContents.isDestroyed() && !window.webContents.isLoading()) {
      return window;
    }
    await new Promise<void>((resolve) => setTimeout(resolve, START_AGAIN_WINDOW_POLL_MS));
  }
  return undefined;
};

export const registerDesktopPackageConnections = (options: Options): (() => void) => {
  const journal = new JsonlDurableEventStore(
    path.join(app.getPath('userData'), 'tomny-core', 'runs', 'package-connections.jsonl')
  );
  const ready = journal.initialize();
  void ready.catch((): undefined => undefined);
  let tail: Promise<unknown> = ready;

  const trusted = (event: IpcMainInvokeEvent): boolean => {
    const window = options.getWindow();
    return Boolean(
      window &&
      !window.isDestroyed() &&
      !event.sender.isDestroyed() &&
      window.webContents === event.sender &&
      event.senderFrame === event.sender.mainFrame &&
      options.verifySender(event)
    );
  };

  // CLIs and tools that are turned on: the Terminal menu (ids in, one typed-not-run line out) and the agent tool.
  const cliService = createPackageCliService({
    registry: options.registry,
    secretValues: (packageId) => collectOwnSecretValues(getPackageSecretPort(packageId)),
    record: async (run) => {
      const next = tail.then(() =>
        journal.append({
          sessionId: run.packageId,
          requestId: `package-cli:${run.outcome}`,
          kind: 'custom',
          visibility: 'private',
          payload: {
            origin: 'package-cli',
            connectionId: run.connectionId,
            outcome: run.outcome,
            ...(run.code === undefined ? {} : { code: run.code }),
            exitCode: run.exitCode ?? null,
            argumentCount: run.argumentCount,
            durationMs: run.durationMs,
            truncated: run.truncated,
          },
        })
      );
      tail = next.catch((): undefined => undefined);
      await next;
    },
  });
  const disposeCliBridge = registerPackageCliBridge(cliService);
  registerCoreWorkspacePackageCliPort(createCorePackageCliPort(cliService));

  // One consolidated confirmation per package, for a fresh install and for the package master switch alike. The in-app
  // dialog answers when the main window can show it; only without a window does the native dialog ask. The default is Cancel.
  const approvalBroker = createInstallApprovalBroker({
    send: (payload) => {
      const window = options.getWindow();
      if (!window || window.isDestroyed() || window.webContents.isDestroyed()) return false;
      window.webContents.send(INSTALL_APPROVAL_CHANNELS.request, payload);
      return true;
    },
  });
  // Only the main window's top frame may answer, and an answer must match the pending request (see the broker).
  const answerApproval = (event: IpcMainInvokeEvent, payload: unknown): boolean =>
    trusted(event) && approvalBroker.respond(payload);
  ipcMain.handle(INSTALL_APPROVAL_CHANNELS.respond, answerApproval);
  // A reloaded main window asks for the requests still waiting (the run and its Main-side promise are unaffected by a reload).
  ipcMain.handle(INSTALL_APPROVAL_CHANNELS.pending, (event: IpcMainInvokeEvent) =>
    trusted(event) ? approvalBroker.pending() : []
  );
  const nativeActivationConfirm = async (request: InstallActivationRequest): Promise<InstallActivationAnswer> => {
    await i18nReady;
    const window = options.getWindow();
    const parent = window && !window.isDestroyed() ? window : undefined;
    const dialogOptions = {
      type: 'warning' as const,
      title: i18n.t('guid.hubHome.connections.activationTitle'),
      message: i18n.t('guid.hubHome.connections.activationMessage', {
        package: request.packageId,
        total: request.items.length,
      }),
      detail: activationDetailOf(request.items),
      buttons: [i18n.t('guid.hubHome.explorer.cancel'), i18n.t('guid.hubHome.explorer.approve')],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
      checkboxLabel: i18n.t('guid.hubHome.connections.autoStart'),
      checkboxChecked: false,
    };
    const result = parent
      ? await dialog.showMessageBox(parent, dialogOptions)
      : await dialog.showMessageBox(dialogOptions);
    return { approved: result.response === 1, autoStart: result.checkboxChecked };
  };
  const activationConfirm = async (request: InstallActivationRequest): Promise<InstallActivationAnswer> => {
    await i18nReady;
    const packageName = await packageNameOf(request.packageId);
    const inApp = await approvalBroker.ask(request, packageName ?? request.packageId);
    return inApp ?? nativeActivationConfirm(request);
  };
  setInstallActivationConfirm(activationConfirm);
  // The one-time start-again question of code connections that wait for an approval (wiring/startAgainApproval.ts). It is asked
  // only once the main window has loaded, so the dialog has a renderer; a renderer that mounts later gets it replayed by the broker.
  setStartAgainRunner(
    createStartAgainRunner({
      registry: options.registry,
      packageName: packageNameOf,
      ask: async (request, packageName, prompt) => {
        if ((await loadedMainWindow(options.getWindow)) === undefined) return undefined;
        return approvalBroker.ask(request, packageName, prompt);
      },
    })
  );

  const unsubscribeServices = options.runtime?.services.subscribe(createServiceNotifier(notifyHub));
    // Read-only checks when the person opens the Store. Cache by installed version,
  // bound network concurrency and do not install or activate anything.
  type ChromeCheck={status:'update-available'|'up-to-date'|'unknown';installedVersion:string;latestVersion?:string};
  const chromeChecks=new Map<string,{version:string;expires:number;result:ChromeCheck}>();
  const chromeChecksInFlight=new Map<string,Promise<ChromeCheck>>();
  const disposeRepoStore = registerRepoStoreBridge({
    ipcMain,
    verifySender: trusted,
    selectFolder: async (event) => {
      const window = options.getWindow();
      if (!window || !trusted(event)) return undefined;
      await i18nReady;
      const selection = await dialog.showOpenDialog(window, {
        title: i18n.t('guid.hubHome.storeImport.chooseFolder'),
        properties: ['openDirectory'],
      });
      return selection.canceled ? undefined : selection.filePaths[0];
    },
    build: async (source, workspaceRoot, publish) => {
      const [{ runRepoToPackageChat }, { createRepoToPackageEnvironment }] = await Promise.all([
        import('@process/extensions/package-manager/repoPackaging'),
        import('@process/services/database/nativeConversation/repoToPackageEnvironment'),
      ]);
      const environment = createRepoToPackageEnvironment(workspaceRoot);
      return runRepoToPackageChat(
        source,
        {
          ...environment,
          allowedGitHosts: ['github.com'],
        },
        publish
      );
    },
    install: async (artifactPath) => {
      const { installLocalBuiltPackage } = await import('@process/extensions/package-manager/packageBridge');
      return installLocalBuiltPackage(artifactPath, { activateConnections: true });
    },
    selectExtensionFile: async (event) => {
      const window = options.getWindow();
      if (!window || !trusted(event)) return undefined;
      await i18nReady;
      const selection = await dialog.showOpenDialog(window, {
        title: i18n.t('guid.hubHome.storeImport.chooseExtensionFile'),
        properties: ['openFile'],
        filters: [{ name: i18n.t('guid.hubHome.storeImport.extensionFilter'), extensions: ['zip', 'crx'] }],
      });
      return selection.canceled ? undefined : selection.filePaths[0];
    },
    installExtensionFile: async (filePath, publish) => {
      const [{ installExtensionFromFile }, deps] = await Promise.all([
        import('@process/integrations/repoSources/crx'),
        extensionInstallDeps(),
      ]);
      const result = await installExtensionFromFile(deps, filePath, { onProgress: publish });
      return { packageId: result.install.packageId, version: result.install.version };
    },
    installChromeWebStore: async (input, publish) => {
      const [{ installExtensionFromChromeWebStore, createFetchStorePort }, deps] = await Promise.all([
        import('@process/integrations/repoSources/chromeWebStore'),
        extensionInstallDeps(),
      ]);
      // Electron's net.fetch follows the redirect policy of the store module; it sends no cookies.
      const port = createFetchStorePort(net.fetch as unknown as Parameters<typeof createFetchStorePort>[0], {
        chromiumVersion: process.versions.chrome,
      });
      const result = await installExtensionFromChromeWebStore(deps, port, input, { onProgress: publish });
      return { packageId: result.install.packageId, version: result.install.version };
    },
    chromeWebStoreEnabled: () => CHROME_WEB_STORE_SOURCE_ENABLED,
        checkUpdate: async (packageId) => {
      const chromeId=/^com\.community\.chrome\.([a-p]{32})$/u.exec(packageId)?.[1];
      if(chromeId){
        const [packageBridge,{checkChromeWebStoreUpdate,createFetchStorePort},{extensionIdFromKey}]=await Promise.all([
          import('@process/extensions/package-manager/packageBridge'),
          import('@process/integrations/repoSources/chromeWebStore'),
          import('@process/integrations/browserExtensions/workingCopy'),
        ]);
        const loaded=await packageBridge.getConnectionRuntime().loadPackage(packageId);
        if(!loaded)throw Object.assign(new Error('Not installed'),{code:'NOT_INSTALLED'});
        if(loaded.trust!=='local-built')throw Object.assign(new Error('Not local built'),{code:'NOT_LOCAL_BUILT'});
        const extension=loaded.adapter.connections.find(item=>item.kind==='extension'&&item.publicKey&&extensionIdFromKey(item.publicKey)===chromeId);
        if(extension?.kind!=='extension'||!extension.version)throw Object.assign(new Error('No verified Chrome identity'),{code:'NO_PROVENANCE'});
                const version=extension.version;
        const cached=chromeChecks.get(packageId);
        if(cached?.version===version&&cached.expires>Date.now())return cached.result;
        const key=packageId+':'+version;
        const pending=chromeChecksInFlight.get(key);
        if(pending)return pending;
        if(chromeChecksInFlight.size>=3)throw Object.assign(new Error('Too many update checks'),{code:'BUSY'});
        const job=(async():Promise<ChromeCheck>=>{
          const latest=await checkChromeWebStoreUpdate(createFetchStorePort(net.fetch as unknown as Parameters<typeof createFetchStorePort>[0],{chromiumVersion:process.versions.chrome}),chromeId,version,{timeoutMs:15_000});
          const result:ChromeCheck={status:latest?(latest.newer?'update-available':'up-to-date'):'unknown',installedVersion:version,latestVersion:latest?.latestVersion};
          if(chromeChecks.size>=256)chromeChecks.delete(chromeChecks.keys().next().value!);
          chromeChecks.set(packageId,{version,expires:Date.now()+3600_000,result});
          if(latest?.newer)notifyHub(packageUpdateEvent({packageId,title:extension.title,remoteCommit:latest.latestVersion}));
          return result;
        })();
        chromeChecksInFlight.set(key,job);
        try{return await job;}finally{chromeChecksInFlight.delete(key);}
      }
      const [{ checkSourceUpdate }, { createGitRemote }, packageBridge] = await Promise.all([
        import('@process/integrations/repoSources/update'),
        import('@process/integrations/repoSources/gitRemote'),
        import('@process/extensions/package-manager/packageBridge'),
      ]);
      const outcome = await checkSourceUpdate(
        {
          packages: packageBridge.getPackageManagerService(),
          loadInstalled: packageBridge.getConnectionRuntime().loadPackage,
          remote: createGitRemote(),
        },
        packageId
      );
      // The Notification Hub learns of an update only because the person asked for this check (no periodic polling).
      if (outcome.status === 'update-available') {
        notifyHub(packageUpdateEvent({ packageId, title: packageId, remoteCommit: outcome.remoteCommit }));
      }
      return outcome;
    },
  });

  const launcherProbe = createNativeInstalledAppProbe();
  const launcherBindings = createLauncherBindings(
    path.join(app.getPath('userData'), 'launcher-bindings.json'),
    launcherProbe
  );
  const disposeLauncher = registerLauncherBridge({
    ipcMain,
    verifySender: trusted,
    registry: options.registry,
    bindings: launcherBindings,
    probe: launcherProbe,
    chooseFile: async (event, executable) => {
      const window = options.getWindow();
      if (!window || !trusted(event)) return undefined;
      const result = await dialog.showOpenDialog(window, {
        title: executable,
        properties: ['openFile'],
        filters: process.platform === 'win32' ? [{ name: 'Executable', extensions: ['exe', 'com'] }] : undefined,
      });
      return result.canceled ? undefined : result.filePaths[0];
    },
    openExternal: (url) => shell.openExternal(url),
    launch: launchInstalledApplication,
  });

  // Connectors (docs/platform/connectors-design.md C4, C8): one Main-owned gate for connector tool calls, and the
  // read-only setup status. The gate is installed here and read by the agent runtime's permission seam.
  const connectorGate = createConnectorToolGate(
    createConnectorToolIndex({
      catalogServers: async () => {
        const { getMcpRegistry } = await import('@process/resources/mcpRegistry/mcpRegistryBridge');
        return (await getMcpRegistry().list()).map((server) => ({ id: server.id, name: server.name, enabled:server.enabled,last_test_status:server.last_test_status,transport:server.transport,tools:server.tools }));
      },
      enabledMcp: async () =>
        (await options.registry.enabledOfKind('mcp')).map((entry) => ({
          packageId: entry.packageId,
          key: entry.key,
          connection: entry.connection,
          ...(entry.context.trust === undefined ? {} : { trust: entry.context.trust }),
        })),
      annotations: connectorAnnotationCache,
    })
  );
  setConnectorToolGate(connectorGate);
  const connectorSetup = createConnectorSetup({
    loadPackage: async (packageId) =>
      (await import('@process/extensions/package-manager/packageBridge')).getConnectionRuntime().loadPackage(packageId),
    isEnabled: async (packageId, key) =>
      (await options.registry.view(packageId)).some((view) => view.key === key && view.state.enabled),
    probe: launcherProbe,
    linkedExecutable: (packageId, launcherId) => launcherBindings.get(packageId, launcherId),
    commandExists: async (command) => (await getRuntimeProbe().programProbe(command)).ok === true,
    readPackageFile: (loaded, relativePath) => readInside(loaded.packageDirectory, relativePath),
    moreCandidates: createVersionedFolderCandidates(process.env, process.platform, 'Blender Foundation'),
  });
    // Tomny Blender Support is optional: keys are created only in the approved Connect run.
  // The package secret store retains the admin secret; the packaged MCP gets only its derived agent key.
  const blenderPairing = createPairingService({
    store: createPairingKeyStore(createPackagePairingVault('com.tomni.connector.blender')),
    transport: createLoopbackTransport({ port: 9877 }),
    initialRoots: async () => {
      const current = await blenderDataFolder.resolution();
      return current === undefined ? undefined : [{ kind: 'data' as const, path: current.status.path }];
    },
  });
  // The Connect flow (section 4.4): environment check, then an automatic run for a plan the person confirmed in the

  // renderer dialog. Receipts are content free (step, outcome, code), written to the same private journal.
  const connectService = createConnectService({
    inputs: connectorSetup.connectInputs,
        ports: createNodeConnectPorts({
      bridgeIdentity: async (port, signal) => {
        if (port !== 9877) return probeAddonIdentity(port, signal);
        try {
          const current = await blenderDataFolder.resolution();
          if (current === undefined) return { kind: 'no-answer' };
          await blenderPairing.setRoots([{ kind: 'data', path: current.status.path }]);
          return { kind: 'ours' };
        } catch {
          return { kind: 'not-ours' };
        }
      },
    }),
    pairing: blenderPairing.connectHook('com.tomni.connector.blender'),

    audit: (event) => {
      const next = tail.then(() =>
        journal.append({
          sessionId: `${event.packageId}:${event.connectionId}`,
          requestId: `connector-connect:${event.step}`,
          kind: 'custom',
          visibility: 'private',
          payload: {
            origin: 'human-connector-connect',
            runId: event.runId,
            step: event.step,
            outcome: event.outcome,
            ...(event.code === undefined ? {} : { code: event.code }),
          },
        })
      );
      tail = next.catch((): undefined => undefined);
    },
  });
  const disposeConnectorBridge = registerConnectorBridge({
    ipcMain,
    verifySender: trusted,
    gate: connectorGate,
    setup: connectorSetup,
    connect: connectService,
    reveal: (absolutePath) => shell.showItemInFolder(absolutePath),
  });
  // The folder the Blender agent works in (design 3.9, T21). Settings reads and changes it; the choice is validated
  // here again, and the saved value is re-validated on every read.
  let blenderDataPorts: Promise<DataRootPorts> | undefined;
  const blenderDataFolder = createBlenderDataFolderService({
    getPorts: () => {
      blenderDataPorts ??= createBlenderDataRootPorts({
        os: process.platform,
        env: process.env,
        homeDir: app.getPath('home'),
        documentsDir: () => {
          try {
            return app.getPath('documents');
          } catch {
            return undefined;
          }
        },
        userData: app.getPath('userData'),
      });
      return blenderDataPorts;
    },
    store: {
      read: () => ProcessConfig.get(BLENDER_DATA_FOLDER_CONFIG_KEY),
      write: async (value) => {
        if (value === undefined) await ProcessConfig.remove(BLENDER_DATA_FOLDER_CONFIG_KEY);
        else await ProcessConfig.set(BLENDER_DATA_FOLDER_CONFIG_KEY, value);
      },
    },
  });
    const detachBlenderRoots = blenderDataFolder.subscribe((resolution) => {
    void blenderPairing.status().then((status) => {
      if (status.paired) return blenderPairing.setRoots([{ kind: 'data', path: resolution.status.path }]);
      return undefined;
    }).catch((): undefined => undefined);
  });
  const disposeBlenderDataFolder = registerBlenderDataFolderBridge({
    ipcMain,
    verifySender: trusted,
    service: blenderDataFolder,
    audit: (record) => {
      const next = tail.then(() =>
        journal.append({
          sessionId: 'connector:blender-data-folder',
          requestId: `blender-data-folder:${record.operation}`,
          kind: 'custom',
          visibility: 'private',
          payload: { origin: 'human-blender-data-folder', operation: record.operation, outcome: record.outcome },
        })
      );
      tail = next.catch((): undefined => undefined);
    },
  });
  const disposeConnectors = (): void => {
        connectService.dispose();
    detachBlenderRoots();
    blenderPairing.dispose();

    disposeConnectorBridge();
    disposeBlenderDataFolder();
  };

  const disposeConnectionsBridge = registerPackageConnectionsBridge({
    ipcMain,
    verifySender: trusted,
    registry: options.registry,
    ...(options.runtime ? { rules: options.runtime.rules, services: options.runtime.services } : {}),
    setPackageEnabled: (event, packageId, enabled) =>
      setPackageEnabled({ registry: options.registry, confirm: activationConfirm }, packageId, enabled),
    confirmEnable: async (event, detail) => {
      await i18nReady;
      const window = options.getWindow();
      if (!window || !trusted(event)) return false;
      const result = await dialog.showMessageBox(window, {
        type: 'warning',
        title: i18n.t('guid.hubHome.connections.confirmTitle'),
        message: i18n.t('guid.hubHome.connections.confirmEnable', {
          package: detail.packageId,
          title: detail.subject.title,
        }),
        detail: detailOf(detail.subject),
        buttons: [i18n.t('guid.hubHome.explorer.cancel'), i18n.t('guid.hubHome.explorer.approve')],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      });
      return result.response === 1;
    },
    audit: async (record) => {
      const next = tail.then(() =>
        journal.append({
          sessionId: record.subjectId,
          requestId: `package-connection:${record.operation}`,
          kind: 'custom',
          visibility: 'private',
          payload: { origin: 'human-package-connections', operation: record.operation, status: record.status },
        })
      );
      tail = next.catch((): undefined => undefined);
      await next;
    },
  });
  // Revokes this machine's local signing key. Main asks first (default: cancel) and writes a content-free receipt.
  const disposeLocalKeys = registerLocalKeyBridge({
    ipcMain,
    verifySender: trusted,
    confirm: async (event) => {
      await i18nReady;
      const window = options.getWindow();
      if (!window || !trusted(event)) return false;
      const packageBridge = await import('@process/extensions/package-manager/packageBridge');
      const packages = await countLocalBuiltPackages(packageBridge.getPackageManagerService());
      const result = await dialog.showMessageBox(window, {
        type: 'warning',
        title: i18n.t('guid.hubHome.localKey.revokeTitle'),
        message: i18n.t('guid.hubHome.localKey.revokeMessage', { packages }),
        detail: i18n.t('guid.hubHome.localKey.revokeDetail'),
        buttons: [i18n.t('guid.hubHome.explorer.cancel'), i18n.t('guid.hubHome.localKey.revokeApprove')],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      });
      return result.response === 1;
    },
    revoke: async () => {
      const packageBridge = await import('@process/extensions/package-manager/packageBridge');
      const outcome = await revokeLocalSigningKey({
        keys: packageBridge.getLocalSigningKeys(),
        packages: packageBridge.getPackageManagerService(),
        registry: options.registry,
      });
      return outcome.unsignedPackages;
    },
    audit: async (record) => {
      const next = tail.then(() =>
        journal.append({
          sessionId: 'local-key',
          requestId: 'package-local-key:revoke',
          kind: 'custom',
          visibility: 'private',
          payload: {
            origin: 'human-local-key',
            operation: 'revoke',
            status: record.status,
            ...(record.unsignedPackages === undefined ? {} : { unsignedPackages: record.unsignedPackages }),
          },
        })
      );
      tail = next.catch((): undefined => undefined);
      await next;
    },
  });

  // Pins, site access and uninstall of the header strip. The origin is the active tab's own URL, read here.
  const userStatePath = path.join(app.getPath('userData'), EXTENSION_PREFS_FILE);
  const activeOrigin = (requestedTabId?: string): string | undefined => {
    const url = activeBrowserTabUrl(requestedTabId);
    return url === undefined ? undefined : webOriginOf(url);
  };
  const stripActions = createExtensionStripActions({
    records: () => loadedStripRecords(),
    userState: () => sharedExtensionUserState(userStatePath),
    activeOrigin: () => activeOrigin(),
    applySiteAccess: async (extensionId, config) => {
      await (await defaultExtensionHostManager()).setSiteAccess(extensionId, config);
    },
    isExtensionPackage: async (packageId) =>
      (await options.registry.view(packageId)).some((view) => view.connection.kind === 'extension'),
    confirmUninstall: async (packageId) => {
      await i18nReady;
      const window = options.getWindow();
      if (!window || window.isDestroyed()) return false;
      const result = await dialog.showMessageBox(window, {
        type: 'warning',
        title: i18n.t('guid.hubHome.connections.confirmUninstallTitle'),
        message: i18n.t('guid.hubHome.connections.confirmUninstall', { package: packageId }),
        buttons: [i18n.t('guid.hubHome.explorer.cancel'), i18n.t('guid.hubHome.connections.uninstallApprove')],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      });
      return result.response === 1;
    },
    uninstallPackage: async (packageId) => {
      const bridge = await import('@process/extensions/package-manager/packageBridge');
      await bridge.getPackageManagerService().uninstall(packageId);
    },
    log: (message, error) => console.error(`[ExtensionStrip] ${message}`, error),
  });
  const disposeExtensionStrip = registerExtensionStripBridge({
    ipcMain,
    verifySender: trusted,
    records: () => loadedStripRecords(),
    userState: () => sharedExtensionUserState(userStatePath),
        activeOrigin,
    actions: stripActions,
    invokeAction:async id=>{const parent=options.getWindow();if(!parent||parent.isDestroyed()||!activeOrigin())return false;return await (await defaultExtensionHostManager()).invokeAction?.(id,parent)===true;},
  });
  return () => {
    setInstallActivationConfirm(undefined);
    setStartAgainRunner(undefined);
    ipcMain.removeHandler(INSTALL_APPROVAL_CHANNELS.respond);
    ipcMain.removeHandler(INSTALL_APPROVAL_CHANNELS.pending);
    approvalBroker.dispose();
    unsubscribeServices?.();
    disposeExtensionStrip();
    disposeLocalKeys();
    disposeConnectionsBridge();
    disposeConnectors();
    setConnectorToolGate(undefined);
    disposeLauncher();
    disposeRepoStore();
    disposeCliBridge();
    registerCoreWorkspacePackageCliPort(undefined);
  };
};
