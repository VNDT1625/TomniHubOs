/** Only built-in, reviewed Settings routes and anchors may be opened by App Control. */
export const SETTINGS_TABS = [
  'profile','billing','personal','model','capabilities','pipeline','aiconfig',
  'display','notification','webui','resource','privacy','system','about',
] as const;
export type SettingsTab = typeof SETTINGS_TABS[number];
export const settingsRoute = (tab: SettingsTab): string => '/settings/' + tab;
export const tabGuideTarget = (tab: string): string | undefined =>
  (SETTINGS_TABS as readonly string[]).includes(tab) ? 'settings.'+tab+'.tab' : undefined;
export const isSettingsTab = (tab: string): tab is SettingsTab => (SETTINGS_TABS as readonly string[]).includes(tab);

/** These descriptors are rendered in Application rather than their catalog tab. */
const guideTab = (target: string, tab: SettingsTab): SettingsTab =>
  target === 'settings.profile.language' || target === 'settings.display.defaultApps' ? 'system' : tab;
export const settingsGuideRoute = (target: string, tab: SettingsTab): string => settingsRoute(guideTab(target,tab));
export const settingsGuideFallback = (target: string, tab: SettingsTab): string => tabGuideTarget(guideTab(target,tab))!;

export type GuideTargetCheck = { targetId: string; count: number; fallbackCount: number };
export type GuideValidation = { routeMatches: boolean; targets: GuideTargetCheck[] };
export type GuideReportState = 'displayed'|'paused'|'manual'|'skipped'|'completed'|'target_missing'|'validated';
export type GuideReport = { id: string; state: GuideReportState; validation?: GuideValidation };
export type AppGuide = {
  id: string; flow: 'close_to_tray'|'sign_out'|'sign_in'|'settings_target'|'settings_validate'|'settings_action';
  expiresAt: number; route?: string; targetId?: string; fallbackTarget?: string;
  targetIds?: Array<{targetId:string;fallbackTarget:string}>;
  instruction?: string; actionId?: string;
};

/** Manual workflows never accept credentials, URLs, file paths, selectors or arbitrary IPC. */
const manual = (id: string, tab: SettingsTab, description: string, targetId?: string) =>
  ({id,tab,description,targetId:targetId??tabGuideTarget(tab)!,route:settingsRoute(tab),confirmation:'always' as const,mode:'inapp_manual' as const});
export const SETTINGS_MANUAL_ACTIONS = [
  manual('providerOAuth.begin','model','Connect a provider using its normal OAuth flow.','settings.model.providers'),
  manual('providerOAuth.saveClientConfig','model','Enter OAuth client credentials in the provider form yourself.','settings.model.providers'),
  manual('providerOAuth.clear','model','Review and clear saved OAuth configuration yourself.','settings.model.providers'),
  manual('providerOAuth.disconnect','model','Select and disconnect the intended provider account yourself.','settings.model.providers'),
  manual('omniGateway.token','webui','Manage the gateway token in the app; never copy it into chat.'),
  manual('omniGateway.remote','webui','Review remote gateway access and confirm the exact exposure change.'),
  manual('omniGateway.debug','webui','Review the gateway debug controls without sharing sensitive logs.'),
  manual('webui.start','webui','Review network exposure, then start WebUI yourself.','settings.webui.enabled'),
  manual('webui.stop','webui','Stop WebUI yourself.','settings.webui.enabled'),
  manual('webui.password','webui','Enter or change the WebUI password locally; never share it.'),
  manual('webui.qr','webui','Scan any connection QR code directly; do not send it to an agent.'),
  manual('billing.quota','billing','Review the account quota and usage.'),
  manual('billing.payment','billing','Review the price and authorize payment yourself.'),
  manual('storageCenter.analyze','system','Select storage analysis in the app.'),
  manual('storageCenter.preview','system','Review the exact cleanup preview before any deletion.'),
  manual('storageCenter.cleanup','system','Review the exact deletion preview and confirm locally.'),
  manual('storageCenter.uninstall','system','Choose the exact installed app and confirm removal locally.'),
  manual('storageCenter.policy','system','Review storage policy and retention locally.'),
  manual('application.restart','system','Save work, then use the normal restart control yourself.'),
  manual('application.cdp','webui','Review browser debugging exposure before enabling it.'),
  manual('autoUpdate.check','about','Check for an update yourself.','settings.about.checkUpdates'),
  manual('autoUpdate.install','about','Review and install an update yourself.'),
  manual('autoUpdate.prerelease','about','Review the prerelease channel before changing it.'),
  manual('localTts.setup','aiconfig','Review local voice setup.'),
  manual('component.setup','system','Select the component in the app and review installation.'),
  manual('component.ollama','system','Review the Ollama setup and model download locally.'),
  manual('personal.secrets','personal','Manage secrets in the local form only.'),
  manual('capabilities.mcpService','capabilities','Review connector configuration and grants in the app.'),
  manual('capabilities.extensions','capabilities','Review extension installation and permissions locally.'),
] as const;
export type SettingsManualAction = typeof SETTINGS_MANUAL_ACTIONS[number];
export const findSettingsManualAction = (id:string) => SETTINGS_MANUAL_ACTIONS.find(item=>item.id===id);
