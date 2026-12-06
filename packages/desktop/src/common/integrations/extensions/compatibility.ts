/** Execution target is not the header's visibility scope. No declared support grants permission. */
export const EXTENSION_FORMATS = ['chrome-mv3', 'chrome-mv2', 'userscript', 'surface-extension-v1', 'vscode-extension'] as const;
export type ExtensionFormat = (typeof EXTENSION_FORMATS)[number];
export type ExtensionTarget = Readonly<{format?: string;targetHost?: string;hostApiVersion?: number}>;
export const BROWSER_EXTENSION_FORMATS: readonly ExtensionFormat[] = ['chrome-mv3', 'chrome-mv2', 'userscript'];
export const extensionTarget = (value: ExtensionTarget): string | undefined =>
    EXTENSION_FORMATS.some(format=>format===value.format) ? value.targetHost ?? (BROWSER_EXTENSION_FORMATS.some(format => format === value.format) ? 'browser' : value.format === 'vscode-extension' ? 'ide' : undefined) : undefined;
export const browserExtensionRoute = (value: ExtensionTarget): boolean =>
  extensionTarget(value) === 'browser' && BROWSER_EXTENSION_FORMATS.some(format=>format===value.format);
export type SurfaceExtensionSupport = Readonly<{surface:string;apiVersion:1;formats:readonly ExtensionFormat[]}>;
export const surfaceSupports = (surface:SurfaceExtensionSupport, extension:ExtensionTarget): boolean =>
  extensionTarget(extension)===surface.surface && extension.hostApiVersion===surface.apiVersion && surface.formats.some(format=>format===extension.format);
/** Loaded does not mean every feature works; never infer certification from a manifest. */
export type ExtensionCompatibilityStatus = 'loaded'|'partial'|'unsupported'|'unchecked'|'error';
export function extensionCompatibilityStatus(view:{status:string;enabled:boolean;needsBuild?:boolean;unsupportedApis?:readonly string[]}):ExtensionCompatibilityStatus {
  if(view.status==='unsupported'||view.needsBuild)return 'unsupported';
  if(view.status==='error')return 'error';
  if(view.unsupportedApis?.length)return 'partial';
  return view.enabled&&view.status==='on'?'loaded':'unchecked';
}
export const EXTENSION_CATEGORIES = ['apps','plugins','skills','hooks','connectors','extensions','characters','harness','themes','other'] as const;
export type StoreCategory = (typeof EXTENSION_CATEGORIES)[number];
/** Display only. Signed adapter and Main's host check remain the execution authority. */
export const extensionDiscoveryTag = (value: ExtensionTarget): string | undefined => {
  const target=extensionTarget(value);
  return target && /^[a-z0-9][a-z0-9._-]{0,31}$/u.test(target) && EXTENSION_FORMATS.some(format=>format===value.format) && ('ext:'+target+':'+value.format).length<=64 ? 'ext:'+target+':'+value.format : undefined;
};
export const extensionTags = (tags:readonly string[]): ExtensionTarget[] => tags.flatMap(tag=>{
  const match=/^ext:([a-z0-9][a-z0-9._-]{0,31}):([a-z0-9-]+)$/u.exec(tag);
  return match && EXTENSION_FORMATS.some(format=>format===match[2]) ? [{targetHost:match[1],format:match[2]}] : [];
});
export function storeCategories(manifest:{type:string;tags:readonly string[];contributions?:object}, kinds:readonly string[]=[]):StoreCategory[] {
  const values=new Set([...manifest.tags,...kinds]);
    const result:StoreCategory[]=[];
  const contributions = manifest.contributions as Record<string,unknown> | undefined;
  const has = (key:string) => Array.isArray(contributions?.[key]) && (contributions![key] as unknown[]).length>0;
  if(manifest.type==='app')result.push('apps');
  if(values.has('plugin')||values.has('claude-plugin')||values.has('mcp')||values.has('command'))result.push('plugins');
  if(values.has('skill')||values.has('skills'))result.push('skills');
  if(values.has('hook')||values.has('hooks'))result.push('hooks');
  if(values.has('connector')||values.has('connectors'))result.push('connectors');
  if(values.has('extension')||values.has('extensions')||extensionTags(manifest.tags).length)result.push('extensions');
  if(values.has('agent')||values.has('character')||values.has('characters'))result.push('characters');
  if(values.has('harness')||Object.keys(manifest.contributions??{}).some(key=>key.startsWith('harness')))result.push('harness');
    if(has('mcpServers')&&!result.includes('plugins'))result.push('plugins');
  if((manifest.type==='ui'||has('themes'))&&!result.includes('themes'))result.push('themes');
  return result.length ? result : ['other'];
}
