import { hasVerifiedDevSignedPackageIdentity, type PackageListing, type PackageManifest } from '@/common/packages';
import { extensionTags, storeCategories, type StoreCategory } from '@/common/integrations/extensions/compatibility';

export const STORE_CATEGORY_INFO: Record<StoreCategory, { vi: string; en: string; mark: string; color: string; viDescription: string; enDescription: string }> = {
  apps: {vi:'Ứng dụng',en:'Apps',mark:'AP',color:'#527cdb',viDescription:'Không gian làm việc độc lập',enDescription:'Independent workspaces'},
  extensions: {vi:'Tiện ích',en:'Extensions',mark:'EX',color:'#8764cc',viDescription:'Mở rộng từng ứng dụng',enDescription:'Extend a specific app'},
  plugins: {vi:'Plugin',en:'Plugins',mark:'PL',color:'#b97929',viDescription:'Bổ sung công cụ và tích hợp',enDescription:'Tools and integrations'},
  skills: {vi:'Kỹ năng',en:'Skills',mark:'SK',color:'#168b9b',viDescription:'Bổ sung hướng dẫn cho AI',enDescription:'Instructions for AI'},
  hooks: {vi:'Hook',en:'Hooks',mark:'HK',color:'#29976f',viDescription:'Tự động hóa theo sự kiện',enDescription:'Event-driven automation'},
  connectors: {vi:'Kết nối',en:'Connectors',mark:'CN',color:'#c05c92',viDescription:'Kết nối dịch vụ bên ngoài',enDescription:'Connect external services'},
  characters: {vi:'Nhân vật',en:'Characters',mark:'CH',color:'#7465d4',viDescription:'Cấu hình nhân vật AI',enDescription:'AI character configuration'},
  harness: {vi:'Harness',en:'Harness',mark:'HR',color:'#647b91',viDescription:'Quy trình thực thi Agent',enDescription:'Agent execution workflow'},
  themes: {vi:'Giao diện',en:'Themes',mark:'TH',color:'#c17b48',viDescription:'Tùy biến diện mạo Tomny',enDescription:'Customize Tomny appearance'},
  other: {vi:'Khác',en:'Other',mark:'OT',color:'#718096',viDescription:'Package chức năng khác',enDescription:'Other capabilities'},
};
export const displayCategory = (manifest:PackageManifest) => storeCategories(manifest)[0] ?? 'other';
export function describePackage(manifest:PackageManifest) {
  const targets = [...new Set(extensionTags(manifest.tags).map(ext=>ext.targetHost).filter((x):x is string=>Boolean(x)))];
  const moduleTitles = [...new Set(manifest.modules.map(module=>module.title))];
  const operations = manifest.aiAccess?.operations ?? [];
  return {category:displayCategory(manifest),targets,moduleTitles,operations,permissions:manifest.permissions.length,dependencies:manifest.dependencies.length};
}
/** UI mirrors the Main-process fail-closed admission gate; Main remains authoritative. */
export const canEnablePackageListing = (listing: PackageListing): boolean => {
  if (
    listing.state !== 'installed' ||
    !listing.compatible ||
    listing.revoked === true ||
    listing.installedTrust === 'unsigned-revoked'
  ) {
    return false;
  }
  const installedTrust = listing.installedTrust ?? listing.trust;
  if (installedTrust === 'dev-signed') {
    return hasVerifiedDevSignedPackageIdentity(listing);
  }
  return true;
};

export function packageMatchesQuery(manifest:PackageManifest,query:string):boolean {
  const data = describePackage(manifest);
  const terms=query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const haystack=[manifest.name,manifest.description,manifest.id,manifest.publisherId,...manifest.tags,...data.targets,...data.moduleTitles,...storeCategories(manifest).flatMap(category=>[STORE_CATEGORY_INFO[category].vi,STORE_CATEGORY_INFO[category].en]),...data.operations.map(operation=>operation.id)].join(' ').toLowerCase();
  return terms.every(term=>haystack.includes(term));
}
export function listingStatus(listing:PackageListing):'blocked'|'update'|'ready'|'disabled'|'available'|'repair'|'working' {
  if(listing.revoked||listing.installedTrust==='unsigned-revoked'||listing.state==='quarantined'||!listing.compatible) return 'blocked';
  if(listing.state==='installing'||listing.state==='uninstalling')return 'working';
  if(listing.state==='failed'||listing.state==='needs-download')return 'repair';
  if(listing.updateAvailable)return 'update';
  if(listing.state==='installed')return listing.enabled?'ready':'disabled';
  return 'available';
}
