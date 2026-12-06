import type { PackageListing } from '@/common/packages';
import type { PackageChatWidgetPanel } from '@/common/packages/types';
export type ChatWidget = {key:string; title:string; mode:'auto'|'metrics'|'table'|'bar'|'line'|'custom';panels?:PackageChatWidgetPanel[]};
/** Catalog offers and unreviewed/local packages cannot supply chat widget presets. */
export type BoundPanel = {title:string; fields: Array<{label:string;value:string}>};
/** Bind only literal scalar own-properties to signed layout definitions. */
export function bindChatWidgetPanels(widget:ChatWidget,source:string):BoundPanel[]|null {
  if(widget.mode!=='custom'||!widget.panels?.length||widget.panels.length>4||source.length>12000)return null;
  let raw:unknown;
  try {raw=JSON.parse(source);}catch{return null;}
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return null;
  const record=raw as Record<string,unknown>;
  const result:BoundPanel[]=[];
  for(const panel of widget.panels){
    const fields:BoundPanel['fields']=[];
    if(!panel.fields.length||panel.fields.length>6)return null;
    for(const field of panel.fields){
      if(!Object.hasOwn(record,field.key))return null;
      const value=record[field.key];
      if(typeof value==='string'&&value.length<=500||typeof value==='number'&&Number.isFinite(value)||typeof value==='boolean'||value===null){
        fields.push({label:field.label,value:String(value)+(field.unit?' '+field.unit:'')});
      }else return null;
    }
    result.push({title:panel.title,fields});
  }
  return result;
}
export function resolveChatWidget(listings:readonly PackageListing[],key:string):ChatWidget|null {
  const matches:ChatWidget[]=[];
  for(const listing of listings) {
    const manifest=listing.installedManifest;
    if(listing.state!=='installed'||!listing.enabled||!listing.compatible||listing.revoked||!manifest?.artifact||
      !listing.installedPublicationReview||listing.installedVersion!==manifest.version||listing.manifest.id!==manifest.id||
      (listing.installedTrust!=='signed-first-party'&&listing.installedTrust!=='signed-store')) continue;
    for(const widget of manifest.contributions?.chatWidgets??[]) {
      if(key!==manifest.id+'/'+widget.id||widget.apiVersion!==1||!['auto','metrics','table','bar','line','custom'].includes(widget.mode)) continue;
      matches.push({key,title:widget.title,mode:widget.mode,...(widget.panels?{panels:widget.panels}:{})});
    }
  }
  return matches.length===1?matches[0]:null;
}
