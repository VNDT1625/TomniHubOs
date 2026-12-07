import { z, type ZodTypeAny } from 'zod';
import { ipcBridge } from '@/common';
import type { ConfigKey, ConfigKeyMap } from '@/common/config/configKeys';
import { ProcessConfig } from '@process/utils/initStorage';
import { getCloseToTrayEnabled, setCloseToTrayEnabled } from '@process/utils/tray';
import { SERVICE_SETTINGS } from './tomnyAppControlServiceSettings';

export const SETTINGS_TABS = [
  'profile', 'billing', 'personal', 'model', 'capabilities', 'pipeline', 'aiconfig',
  'display', 'notification', 'webui', 'resource', 'privacy', 'system', 'about',
] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];
export type SettingsSensitivity = 'direct' | 'confirm' | 'inapp_manual';

export type SettingSnapshot = { value: unknown; persisted: unknown };
export type StandaloneSettingResult = { before: unknown; after: unknown; persisted: unknown; verified: true; rollbackSupported: false };
export type AppControlSettingDescriptor = {
  id: string;
  tab: SettingsTab;
  labelKey: string;
  schema: ZodTypeAny;
  schemaJson: Record<string, unknown>;
  defaultValue?: unknown;
  sensitivity: SettingsSensitivity;
  adapter: {
    read: () => Promise<SettingSnapshot>;
    write?: (value: unknown) => Promise<void>;
    reset?: () => Promise<void>;
    restore?: (persisted: unknown) => Promise<void>;
  };
  readback: () => Promise<SettingSnapshot>;
  guideTarget: string;
  sideEffect?: string;
    readOnly?: boolean;
  /** Confirmed service operations may expose vetted, non-secret status fields. */
  readPublic?: boolean;
  /** Operations that cannot be transactionally undone must never enter batch/reset. */
  standalone?: (value: unknown) => Promise<StandaloneSettingResult>;
  legacyKey?: 'closeToTray' | 'autoPreviewOfficeFiles';
};

const publish = (key: string, value: unknown, removed = false): void => {
  ipcBridge.systemSettings.appControlSettingsChanged.emit({ key, value, removed });
};

const same = (left: unknown, right: unknown): boolean => {
  if (Object.is(left, right)) return true;
  try { return JSON.stringify(left) === JSON.stringify(right); } catch { return false; }
};

const configSetting = <K extends ConfigKey>(options: {
  id: string;
  tab: SettingsTab;
  labelKey: string;
  key: K;
  schema: ZodTypeAny;
  schemaJson: Record<string, unknown>;
  defaultValue?: unknown;
  sensitivity?: SettingsSensitivity;
  guideTarget?: string;
  sideEffect?: string;
  legacyKey?: 'closeToTray' | 'autoPreviewOfficeFiles';
  write?: (value: ConfigKeyMap[K]) => Promise<void>;
  reset?: () => Promise<void>;
  read?: () => Promise<SettingSnapshot>;
}): AppControlSettingDescriptor => {
  const read = options.read ?? (async () => {
    const persisted = await ProcessConfig.get(options.key);
    return { value: persisted === undefined ? options.defaultValue ?? null : persisted, persisted: persisted ?? null };
  });
  const write = options.write ?? (async (value: ConfigKeyMap[K]) => {
    await ProcessConfig.set(options.key, value);
    publish(String(options.key), value);
  });
  const reset = options.reset ?? (async () => {
    await ProcessConfig.remove(options.key);
    publish(String(options.key), null, true);
  });
  return {
    id: options.id,
    tab: options.tab,
    labelKey: options.labelKey,
    schema: options.schema,
    schemaJson: options.schemaJson,
    defaultValue: options.defaultValue,
    sensitivity: options.sensitivity ?? 'direct',
    adapter: {
      read,
      write: (value) => write(value as ConfigKeyMap[K]),
      reset,
      restore: async (persisted) => {
        if (persisted === null || persisted === undefined) await reset();
        else await write(persisted as ConfigKeyMap[K]);
      },
    },
    readback: read,
    guideTarget: options.guideTarget ?? `settings.${options.tab}.${options.id.split('.').at(-1)}`,
    sideEffect: options.sideEffect,
    legacyKey: options.legacyKey,
  };
};

const booleanSchema = z.boolean();
const booleanJson = { type: 'boolean' };
const stringSchema = z.string().trim().min(1).max(160);
const stringJson = { type: 'string', minLength: 1, maxLength: 160 };
const timeoutSchema = z.number().int().min(30).max(3600);
const timeoutJson = { type: 'integer', minimum: 30, maximum: 3600 };
const domainSchema = z.string().trim().min(1).max(253).regex(/^(?:\*\.)?(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)*[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/);

const closeToTray = configSetting({
  id: 'system.closeToTray', tab: 'system', labelKey: 'settings.system.closeToTray',
  key: 'system.closeToTray', schema: booleanSchema, schemaJson: booleanJson, defaultValue: false,
  legacyKey: 'closeToTray', sideEffect: 'Updates the live tray-close behavior and renderer state.',
  read: async () => {
    const persisted = await ProcessConfig.get('system.closeToTray');
    return { value: getCloseToTrayEnabled(), persisted: persisted ?? null };
  },
  write: async (enabled) => {
    const previous = getCloseToTrayEnabled();
    setCloseToTrayEnabled(enabled);
    try { await ProcessConfig.set('system.closeToTray', enabled); }
    catch (error) { setCloseToTrayEnabled(previous); throw error; }
    ipcBridge.systemSettings.closeToTrayChanged.emit(enabled);
    publish('system.closeToTray', enabled);
  },
  reset: async () => {
    const previous = getCloseToTrayEnabled();
    setCloseToTrayEnabled(false);
    try { await ProcessConfig.remove('system.closeToTray'); }
    catch (error) { setCloseToTrayEnabled(previous); throw error; }
    ipcBridge.systemSettings.closeToTrayChanged.emit(false);
    publish('system.closeToTray', null, true);
  },
});

const keepAwake = configSetting({
  id: 'system.keepAwake', tab: 'system', labelKey: 'settings.system.keepAwake',
  key: 'system.keepAwake', schema: booleanSchema, schemaJson: booleanJson, defaultValue: false,
  sideEffect: 'Updates the OS display-sleep blocker.',
    write: async (enabled) => {
    const bridge = await import('@process/bridge/systemSettingsBridge');
    await bridge.applyKeepAwakeSetting(enabled);
    publish('system.keepAwake', enabled);
  },
  reset: async () => {
    const bridge = await import('@process/bridge/systemSettingsBridge');
    await bridge.applyKeepAwakeSetting(false);
    await ProcessConfig.remove('system.keepAwake');
    publish('system.keepAwake', null, true);
  },
});

const agentIdleTimeout = configSetting({
  id: 'system.agentIdleTimeout', tab: 'system', labelKey: 'settings.system.agentIdleTimeout',
  key: 'acp.agentIdleTimeout', schema: z.number().int().min(1).max(60),
  schemaJson: { type: 'integer', minimum: 1, maximum: 60 }, defaultValue: 5,
  sideEffect: 'Re-arms idle timeout for already-running Agent sessions.',
    write: async (minutes) => {
    await ProcessConfig.set('acp.agentIdleTimeout', minutes);
    const { updateActiveAgentIdleTimeout } = await import('@process/agentRuntime/agentMesh/mcp/wiring');
    updateActiveAgentIdleTimeout(minutes);
    publish('acp.agentIdleTimeout', minutes);
  },
  reset: async () => {
    const { updateActiveAgentIdleTimeout } = await import('@process/agentRuntime/agentMesh/mcp/wiring');
    updateActiveAgentIdleTimeout(5);
    await ProcessConfig.remove('acp.agentIdleTimeout');
    publish('acp.agentIdleTimeout', null, true);
  },
});

const language = configSetting({
  id: 'profile.language', tab: 'profile', labelKey: 'settings.profile.language',
  key: 'language', schema: z.string().regex(/^[a-z]{2}(?:-[A-Z]{2})?$/),
  schemaJson: { type: 'string', pattern: '^[a-z]{2}(-[A-Z]{2})?$' },
  sideEffect: 'Broadcasts language change and updates Main-process translations.',
  write: async (nextLanguage) => {
    ipcBridge.systemSettings.languageChanged.emit({ language: nextLanguage });
    await ProcessConfig.set('language', nextLanguage);
    const { changeLanguage } = await import('@process/services/i18n');
    await changeLanguage(nextLanguage);
    publish('language', nextLanguage);
  },
});

const defaultWorkspace = {
  id: 'system.defaultWorkspace',
  tab: 'system' as const,
  labelKey: 'settings.system.defaultWorkspace',
  schema: stringSchema,
  schemaJson: stringJson,
  sensitivity: 'confirm' as const,
  guideTarget: 'settings.system.defaultWorkspace',
  sideEffect: 'Changes the managed default workspace and synchronizes the IDE gateway root.',
  adapter: {
    read: async (): Promise<SettingSnapshot> => {
      const bridge = await import('@process/bridge/systemSettingsBridge');
      const status = await bridge.getDefaultWorkspaceManager().resolve();
      return { value: status.configuredPath ?? status.path, persisted: status.configuredPath ?? null };
    },
    write: async (value: unknown) => {
      const bridge = await import('@process/bridge/systemSettingsBridge');
      await bridge.getDefaultWorkspaceManager().setConfigured(value as string);
      publish('workspace.defaultPath', value);
    },
    reset: async () => {
      const bridge = await import('@process/bridge/systemSettingsBridge');
      await bridge.getDefaultWorkspaceManager().setConfigured(null);
      publish('workspace.defaultPath', null, true);
    },
    restore: async (persisted: unknown) => {
      const bridge = await import('@process/bridge/systemSettingsBridge');
      await bridge.getDefaultWorkspaceManager().setConfigured(typeof persisted === 'string' ? persisted : null);
      publish('workspace.defaultPath', persisted, persisted == null);
    },
  },
  readback: async (): Promise<SettingSnapshot> => {
    const bridge = await import('@process/bridge/systemSettingsBridge');
    const status = await bridge.getDefaultWorkspaceManager().resolve();
    return { value: status.configuredPath ?? status.path, persisted: status.configuredPath ?? null };
  },
} satisfies AppControlSettingDescriptor;

const wallpaperManual: AppControlSettingDescriptor = {
  id: 'display.wallpaper', tab: 'display', labelKey: 'settings.display.wallpaper',
  schema: z.string().max(2_000_000), schemaJson: { type: 'string', maxLength: 2_000_000 },
  sensitivity: 'inapp_manual', guideTarget: 'settings.display.wallpaper',
  sideEffect: 'Image data stays in the renderer; the user chooses or clears it in the app.',
  adapter: {
    read: async () => {
      const persisted = await ProcessConfig.get('ui.wallpaper');
      return { value: null, persisted: persisted ? '[REDACTED]' : null };
    },
  },
  readback: async () => {
    const persisted = await ProcessConfig.get('ui.wallpaper');
    return { value: null, persisted: persisted ? '[REDACTED]' : null };
  },
  readOnly: true,
};

const cssManual: AppControlSettingDescriptor = {
  id: 'display.customCss', tab: 'display', labelKey: 'settings.display.customCss',
  schema: z.string().max(200_000), schemaJson: { type: 'string', maxLength: 200000 },
  sensitivity: 'inapp_manual', guideTarget: 'settings.display.customCss',
  sideEffect: 'CSS editor is user-operated in the app; App Control never injects CSS.',
  adapter: {
    read: async () => ({ value: null, persisted: (await ProcessConfig.get('customCss')) ? '[REDACTED]' : null }),
  },
  readback: async () => ({ value: null, persisted: (await ProcessConfig.get('customCss')) ? '[REDACTED]' : null }),
  readOnly: true,
};

const fileAssociation = z.union([
  z.enum(['quick-view', 'system', 'ask']),
  z.string().regex(/^package:[^:]{1,120}:[^:]{1,120}$/),
]);
const defaultAppsSchema = z.object({
  defaults: z.record(z.string().max(32), fileAssociation),
  editors: z.record(z.string().max(32), fileAssociation),
  declined: z.record(z.string().max(32), z.string().max(160)),
}).strict();

// Read-only live services expose deliberately selected fields, never raw credentials or task payloads.
const liveSetting = (id: string, tab: SettingsTab, load: () => Promise<unknown>): AppControlSettingDescriptor => {
  const read = async (): Promise<SettingSnapshot> => ({ value: await load(), persisted: null });
  return { id, tab, labelKey: 'settings.' + id, schema: z.never(), schemaJson: { not: {} },
    sensitivity: 'direct', guideTarget: 'settings.' + id, adapter: { read }, readback: read, readOnly: true };
};

const liveSettings = [
  liveSetting('system.backgroundSleepMetrics', 'system', async () => {
    const { getBackgroundSleepMetrics } = await import('@process/bridge/systemSettingsBridge');
    return getBackgroundSleepMetrics();
  }),
  liveSetting('resource.state', 'resource', async () => {
    const { getResourceCoordinator } = await import('@process/resource/resourceCoordinator');
    const { machine, mode, preset, budget, pressure, effectiveLimits, active, queued } = getResourceCoordinator().getState();
    return { machine, mode, preset, budget, pressure, effectiveLimits, activeCount: active.length, queuedCount: queued.length };
  }),
  liveSetting('resource.systemMetrics', 'resource', async () => {
    const { getSystemInfoService } = await import('@process/system/systemInfoService');
    const snapshot = getSystemInfoService().getSnapshot();
    if (!snapshot) throw new Error('APP_CONTROL_SYSTEM_METRICS_UNAVAILABLE');
    const { sampledAt, cpu, memory, uptimeSec, power, processes } = snapshot.live;
    return { sampledAt, cpu, memory, uptimeSec, power, processes: processes.map(({pid,type,cpuPercent,memoryMB,priority}) => ({pid,type,cpuPercent,memoryMB,priority})) };
  }),
  liveSetting('webui.status', 'webui', async () => {
    const { getDesktopWebUIStatus } = await import('@process/utils/webuiConfig');
    const { running, port, allowRemote } = getDesktopWebUIStatus();
    return { running, port, allowRemote };
  }),
];

export const APP_CONTROL_SETTINGS: AppControlSettingDescriptor[] = [
    ...liveSettings,
  ...SERVICE_SETTINGS,
  closeToTray,
  configSetting({
    id: 'system.autoPreviewOfficeFiles', tab: 'system', labelKey: 'settings.system.autoPreviewOfficeFiles',
    key: 'system.autoPreviewOfficeFiles', schema: booleanSchema, schemaJson: booleanJson,
    defaultValue: true, legacyKey: 'autoPreviewOfficeFiles',
  }),
  configSetting({
    id: 'notification.enabled', tab: 'notification', labelKey: 'settings.notification.enabled',
    key: 'system.notificationEnabled', schema: booleanSchema, schemaJson: booleanJson, defaultValue: true,
  }),
  configSetting({
    id: 'notification.cronEnabled', tab: 'notification', labelKey: 'settings.notification.cronEnabled',
    key: 'system.cronNotificationEnabled', schema: booleanSchema, schemaJson: booleanJson, defaultValue: false,
  }),
  keepAwake,
  configSetting({
    id: 'system.saveUploadToWorkspace', tab: 'system', labelKey: 'settings.system.saveUploadToWorkspace',
    key: 'upload.saveToWorkspace', schema: booleanSchema, schemaJson: booleanJson, defaultValue: false,
  }),
  configSetting({
    id: 'system.promptTimeout', tab: 'system', labelKey: 'settings.system.promptTimeout',
    key: 'acp.promptTimeout', schema: timeoutSchema, schemaJson: timeoutJson, defaultValue: 300,
  }),
  agentIdleTimeout,
  configSetting({
    id: 'aiconfig.tomnyIdleTimeoutSeconds', tab: 'aiconfig', labelKey: 'settings.aiconfig.tomnyIdleTimeoutSeconds',
    key: 'ai.tomnyIdleTimeoutSeconds', schema: z.number().int().min(30).max(7200),
    schemaJson: { type: 'integer', minimum: 30, maximum: 7200 }, defaultValue: 300,
  }),
  configSetting({
    id: 'profile.offlineFirst', tab: 'profile', labelKey: 'settings.profile.offlineFirst',
    key: 'profile.offlineFirst', schema: booleanSchema, schemaJson: booleanJson, defaultValue: false,
  }),
  configSetting({
    id: 'profile.trainingOptOut', tab: 'profile', labelKey: 'settings.profile.trainingOptOut',
    key: 'profile.trainingOptOut', schema: booleanSchema, schemaJson: booleanJson,
  }),
  language,
  configSetting({
    id: 'privacy.egressStrict', tab: 'privacy', labelKey: 'settings.privacy.egressStrict',
    key: 'security.egressStrict', schema: booleanSchema, schemaJson: booleanJson, defaultValue: true,
    sensitivity: 'confirm', sideEffect: 'Changes the outbound destination policy; every change requires local confirmation.',
  }),
  configSetting({
    id: 'privacy.allowedDomains', tab: 'privacy', labelKey: 'settings.privacy.allowedDomains',
    key: 'security.egressAllowedDomains', schema: z.array(domainSchema).max(200),
    schemaJson: { type: 'array', maxItems: 200, items: { type: 'string', format: 'hostname-or-wildcard' } },
    sensitivity: 'confirm', sideEffect: 'Changes the outbound destination allowlist; every change requires local confirmation.',
  }),
  configSetting({
    id: 'privacy.secretMasking', tab: 'privacy', labelKey: 'settings.privacy.secretMasking',
    key: 'security.secretMasking', schema: booleanSchema, schemaJson: booleanJson, defaultValue: true,
    sensitivity: 'confirm', sideEffect: 'Changes secret masking policy; every change requires local confirmation.',
  }),
  configSetting({
    id: 'privacy.yoloMode', tab: 'privacy', labelKey: 'settings.privacy.yoloMode',
    key: 'security.yoloMode', schema: booleanSchema, schemaJson: booleanJson, defaultValue: false,
    sensitivity: 'confirm', sideEffect: 'Changes the default execution approval mode; every change requires local confirmation.',
  }),
  configSetting({
    id: 'display.theme', tab: 'display', labelKey: 'settings.display.theme',
    key: 'theme', schema: stringSchema, schemaJson: stringJson,
  }),
  configSetting({
    id: 'display.colorScheme', tab: 'display', labelKey: 'settings.display.colorScheme',
    key: 'colorScheme', schema: z.enum(['light', 'dark', 'system']),
    schemaJson: { type: 'string', enum: ['light', 'dark', 'system'] },
  }),
  configSetting({
    id: 'display.zoomFactor', tab: 'display', labelKey: 'settings.display.zoomFactor',
    key: 'ui.zoomFactor', schema: z.number().min(0.5).max(2), schemaJson: { type: 'number', minimum: 0.5, maximum: 2 },
        defaultValue: 1, sideEffect: 'Updates the persisted app zoom preference and the live BrowserWindow zoom.',
    write: async (factor) => {
      await ProcessConfig.set('ui.zoomFactor', factor);
      const { getApplicationMainWindow } = await import('@process/bridge/applicationBridge');
      const window = getApplicationMainWindow();
      if (window && !window.isDestroyed()) window.webContents.setZoomFactor(factor);
      publish('ui.zoomFactor', factor);
    },
    reset: async () => {
      await ProcessConfig.remove('ui.zoomFactor');
      const { getApplicationMainWindow } = await import('@process/bridge/applicationBridge');
      const window = getApplicationMainWindow();
      if (window && !window.isDestroyed()) window.webContents.setZoomFactor(1);
      publish('ui.zoomFactor', null, true);
    },
  }),
  configSetting({
    id: 'display.uconDisplay', tab: 'display', labelKey: 'settings.display.uconDisplay',
    key: 'ui.uconDisplay',
    schema: z.object({
      enabled: z.boolean().optional(), animate: z.boolean().optional(), live: z.boolean().optional(),
      assistants: z.boolean().optional(), miniSubagents: z.boolean().optional(),
    }).strict(),
    schemaJson: { type: 'object', additionalProperties: false, properties: {
      enabled: { type: 'boolean' }, animate: { type: 'boolean' }, live: { type: 'boolean' },
      assistants: { type: 'boolean' }, miniSubagents: { type: 'boolean' },
    } },
  }),
  configSetting({
    id: 'display.markdownTextColors', tab: 'display', labelKey: 'settings.display.markdownTextColors',
    key: 'ui.markdownTextColors', schema: z.record(z.string().max(40), z.string().regex(/^#[0-9a-fA-F]{6}$/)).refine(v => Object.keys(v).length <= 64),
    schemaJson: { type: 'object', maxProperties: 64, additionalProperties: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' } },
  }),
  configSetting({
    id: 'display.markdownTextStyles', tab: 'display', labelKey: 'settings.display.markdownTextStyles',
    key: 'ui.markdownTextStyles',
    schema: z.object({
      heading: z.enum(['normal', 'uppercase', 'italic', 'underline', 'italic-underline']).optional(),
      bold: z.enum(['normal', 'uppercase', 'italic', 'underline', 'italic-underline']).optional(),
    }).strict(),
    schemaJson: { type: 'object', additionalProperties: false, properties: {
      heading: { type: 'string', enum: ['normal', 'uppercase', 'italic', 'underline', 'italic-underline'] },
      bold: { type: 'string', enum: ['normal', 'uppercase', 'italic', 'underline', 'italic-underline'] },
    } },
  }),
  configSetting({
    id: 'display.defaultApps', tab: 'display', labelKey: 'settings.display.defaultApps',
    key: 'files.defaultApps', schema: defaultAppsSchema,
    schemaJson: { type: 'object', required: ['defaults', 'editors', 'declined'], additionalProperties: false },
  }),
  configSetting({
    id: 'browser.openLinksInApp', tab: 'display', labelKey: 'settings.display.openLinksInApp',
    key: 'browser.openLinksInApp', schema: booleanSchema, schemaJson: booleanJson, defaultValue: false,
  }),
  configSetting({
    id: 'workspace.pasteConfirm', tab: 'system', labelKey: 'settings.system.pasteConfirm',
    key: 'workspace.pasteConfirm', schema: booleanSchema, schemaJson: booleanJson, defaultValue: true,
  }),
  defaultWorkspace,
  configSetting({
    id: 'webui.allowRemote', tab: 'webui', labelKey: 'settings.webui.allowRemote',
    key: 'webui.desktop.allowRemote', schema: booleanSchema, schemaJson: booleanJson, defaultValue: false,
    sensitivity: 'confirm', sideEffect: 'Changes remote WebUI exposure policy; user confirmation is required.',
  }),
  configSetting({
    id: 'webui.enabled', tab: 'webui', labelKey: 'settings.webui.enabled',
    key: 'webui.desktop.enabled', schema: booleanSchema, schemaJson: booleanJson, defaultValue: false,
    sensitivity: 'inapp_manual', sideEffect: 'WebUI lifecycle must be started or stopped from its in-app control.',
  }),
  configSetting({
    id: 'webui.port', tab: 'webui', labelKey: 'settings.webui.port',
    key: 'webui.desktop.port', schema: z.number().int().min(1024).max(65535),
    schemaJson: { type: 'integer', minimum: 1024, maximum: 65535 }, sensitivity: 'inapp_manual',
    sideEffect: 'Port changes require the WebUI lifecycle flow in the app.',
  }),
  configSetting({
    id: 'model.defaultMode', tab: 'model', labelKey: 'settings.model.defaultMode',
    key: 'tomnyagentic.config',
    schema: z.object({ preferredMode: z.string().trim().min(1).max(80) }).strict(),
    schemaJson: { type: 'object', required: ['preferredMode'], additionalProperties: false, properties: { preferredMode: stringJson } },
  }),
  configSetting({
    id: 'model.defaultModel', tab: 'model', labelKey: 'settings.model.defaultModel',
    key: 'tomnyagentic.defaultModel',
    schema: z.object({ id: z.string().min(1).max(200), use_model: z.string().min(1).max(200), reasoning_effort: z.string().max(40).optional() }).strict(),
    schemaJson: { type: 'object', required: ['id', 'use_model'], additionalProperties: false, properties: {
      id: { type: 'string', maxLength: 200 }, use_model: { type: 'string', maxLength: 200 }, reasoning_effort: { type: 'string', maxLength: 40 },
    } },
  }),
  {
    id: wallpaperManual.id, tab: wallpaperManual.tab, labelKey: wallpaperManual.labelKey,
    schema: wallpaperManual.schema, schemaJson: wallpaperManual.schemaJson,
    sensitivity: wallpaperManual.sensitivity, adapter: wallpaperManual.adapter, readback: wallpaperManual.readback,
    guideTarget: wallpaperManual.guideTarget, sideEffect: wallpaperManual.sideEffect, readOnly: true,
  },
  cssManual,
];

const byId = new Map(APP_CONTROL_SETTINGS.map((descriptor) => [descriptor.id, descriptor]));
const byLegacyKey = new Map(
  APP_CONTROL_SETTINGS.filter((descriptor) => descriptor.legacyKey).map((descriptor) => [descriptor.legacyKey!, descriptor.id]),
);

export const getAppControlSetting = (id: string): AppControlSettingDescriptor => {
  const descriptor = byId.get(id);
  if (!descriptor) throw new Error('APP_CONTROL_SETTINGS_UNKNOWN_ID');
  return descriptor;
};

export const resolveAppControlSettingId = (id?: string, legacyKey?: string): string => {
  if (id) return id;
  if (legacyKey) {
    const mapped = byLegacyKey.get(legacyKey as 'closeToTray' | 'autoPreviewOfficeFiles');
    if (mapped) return mapped;
  }
  throw new Error('APP_CONTROL_SETTINGS_ID_REQUIRED');
};

export const getAppControlSettingsCatalog = (tab?: SettingsTab, query?: string) => {
  const needle = query?.trim().toLocaleLowerCase();
  const items = APP_CONTROL_SETTINGS.filter((descriptor) =>
    (!tab || descriptor.tab === tab) &&
    (!needle || [descriptor.id, descriptor.labelKey, descriptor.guideTarget, descriptor.sideEffect ?? ''].some((part) => part.toLocaleLowerCase().includes(needle))),
  ).map((descriptor) => ({
    id: descriptor.id,
    tab: descriptor.tab,
    labelKey: descriptor.labelKey,
    schema: descriptor.schemaJson,
    default: descriptor.defaultValue ?? null,
    sensitivity: descriptor.sensitivity,
    guideTarget: descriptor.guideTarget,
    sideEffect: descriptor.sideEffect ?? null,
        readOnly: descriptor.readOnly ?? false,
    batchable: !!descriptor.adapter.write && !descriptor.standalone && descriptor.sensitivity !== 'inapp_manual',
    resettable: !!descriptor.adapter.reset && descriptor.sensitivity !== 'inapp_manual',
  }));
  return { count: items.length, items };
};

export const readAppControlSetting = async (id: string) => {
  const descriptor = getAppControlSetting(id);
  const snapshot = await descriptor.adapter.read();
    if (descriptor.sensitivity !== 'direct' && !descriptor.readPublic) {
    return {
      id, status: descriptor.sensitivity === 'confirm' ? 'confirmation_required' : 'manual_required',
      sensitivity: descriptor.sensitivity, configured: snapshot.persisted !== null && snapshot.persisted !== undefined,
      value: null as unknown, persisted: '[REDACTED]', guideTarget: descriptor.guideTarget,
    };
  }
  return { id, value: snapshot.value, persisted: snapshot.persisted, sensitivity: descriptor.sensitivity, guideTarget: descriptor.guideTarget };
};

export const validateAppControlSettings = (entries: Array<{ id: string; value: unknown }>) => {
  if (!entries.length || entries.length > 32) throw new Error('APP_CONTROL_SETTINGS_BATCH_SIZE_INVALID');
  const seen = new Set<string>();
  return entries.map(({ id, value }) => {
    if (seen.has(id)) throw new Error('APP_CONTROL_SETTINGS_DUPLICATE_ID');
    seen.add(id);
    const descriptor = getAppControlSetting(id);
        if (descriptor.readOnly || (!descriptor.adapter.write && !descriptor.standalone)) throw new Error('APP_CONTROL_SETTINGS_READ_ONLY');
    if (entries.length > 1 && descriptor.standalone) throw new Error('APP_CONTROL_SETTINGS_BATCH_UNSUPPORTED');
    if (descriptor.sensitivity === 'inapp_manual') throw new Error('APP_CONTROL_SETTINGS_MANUAL_REQUIRED');
    const parsed = descriptor.schema.safeParse(value);
    if (!parsed.success) throw new Error('APP_CONTROL_SETTINGS_VALIDATION_FAILED');
    return { descriptor, value: parsed.data };
  });
};

export const applyAppControlSettings = async (entries: Array<{ id: string; value: unknown }>) => {
    const prepared = validateAppControlSettings(entries);
  const standalone = prepared[0];
  if (standalone.descriptor.standalone) {
    const result = await standalone.descriptor.standalone(standalone.value);
    return [{ id: standalone.descriptor.id, ...result, sensitivity: standalone.descriptor.sensitivity, guideTarget: standalone.descriptor.guideTarget }];
  }
  const snapshots = await Promise.all(prepared.map(async ({ descriptor }) => ({
    descriptor, before: await descriptor.adapter.read(),
  })));
    const applied: typeof snapshots = [];
  try {
    for (const item of snapshots) {
      const next = prepared.find((entry) => entry.descriptor.id === item.descriptor.id)!.value;
      applied.push(item);
      await item.descriptor.adapter.write!(next);
      const after = await item.descriptor.readback();
            if (!same(after.value, next) || !same(after.persisted, next)) throw new Error('APP_CONTROL_SETTINGS_READBACK_MISMATCH');
    }
    const results = await Promise.all(snapshots.map(async (item) => {
            const snapshot = await item.descriptor.readback();
      const expected = prepared.find((entry) => entry.descriptor.id === item.descriptor.id)!.value;
      if (!same(snapshot.value, expected) || !same(snapshot.persisted, expected)) throw new Error('APP_CONTROL_SETTINGS_READBACK_MISMATCH');
      return {
        id: item.descriptor.id,
        before: item.descriptor.sensitivity === 'direct' ? item.before.value : '[REDACTED]',
        after: item.descriptor.sensitivity === 'direct' ? snapshot.value : '[REDACTED]',
        persisted: item.descriptor.sensitivity === 'direct' ? snapshot.persisted : '[REDACTED]',
        verified: true,
        sensitivity: item.descriptor.sensitivity,
        guideTarget: item.descriptor.guideTarget,
      };
    }));
    return results;
  } catch (error) {
    let rollbackFailed = false;
    for (const item of [...applied].reverse()) {
            try {
        if (!item.descriptor.adapter.restore) throw new Error('APP_CONTROL_SETTINGS_ROLLBACK_UNAVAILABLE');
        await item.descriptor.adapter.restore(item.before.persisted);
        const restored = await item.descriptor.readback();
        if (!same(restored.value, item.before.value) || !same(restored.persisted, item.before.persisted)) rollbackFailed = true;
      } catch { rollbackFailed = true; }
    }
    if (rollbackFailed) throw new Error('APP_CONTROL_SETTINGS_ROLLBACK_FAILED');
    if (error instanceof Error && error.message.startsWith('APP_CONTROL_')) throw error;
    throw new Error('APP_CONTROL_SETTINGS_WRITE_FAILED');
  }
};

export const resetAppControlSetting = async (id: string) => {
  const descriptor = getAppControlSetting(id);
  if (descriptor.readOnly || !descriptor.adapter.reset) throw new Error('APP_CONTROL_SETTINGS_READ_ONLY');
  if (descriptor.sensitivity === 'inapp_manual') throw new Error('APP_CONTROL_SETTINGS_MANUAL_REQUIRED');
    if (!descriptor.adapter.restore) throw new Error('APP_CONTROL_SETTINGS_READ_ONLY');
  const before = await descriptor.adapter.read();
  try {
    await descriptor.adapter.reset();
    const after = await descriptor.readback();
    if (after.persisted !== null && after.persisted !== undefined) throw new Error('APP_CONTROL_SETTINGS_READBACK_MISMATCH');
    if (descriptor.defaultValue !== undefined && !same(after.value, descriptor.defaultValue)) {
      throw new Error('APP_CONTROL_SETTINGS_READBACK_MISMATCH');
    }
    return {
      id,
      before: descriptor.sensitivity === 'direct' ? before.value : '[REDACTED]',
      after: descriptor.sensitivity === 'direct' ? after.value : '[REDACTED]',
      persisted: descriptor.sensitivity === 'direct' ? after.persisted : '[REDACTED]',
      verified: true,
      sensitivity: descriptor.sensitivity,
      guideTarget: descriptor.guideTarget,
    };
  } catch (error) {
    try { await descriptor.adapter.restore(before.persisted); }
    catch { throw new Error('APP_CONTROL_SETTINGS_ROLLBACK_FAILED'); }
    if (error instanceof Error && error.message.startsWith('APP_CONTROL_')) throw error;
    throw new Error('APP_CONTROL_SETTINGS_RESET_FAILED');
  }
};

export const writeCloseToTraySetting = async (enabled: boolean): Promise<boolean> => {
  const result = await applyAppControlSettings([{ id: 'system.closeToTray', value: enabled }]);
  if (!result[0]?.verified) throw new Error('APP_CONTROL_SETTINGS_READBACK_MISMATCH');
  return getCloseToTrayEnabled();
};
