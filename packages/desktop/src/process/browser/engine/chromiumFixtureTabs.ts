import {randomUUID} from 'node:crypto';
import type {BrowserContext,Page} from 'playwright';

type Tab=Readonly<{id:string;url:string;title:string}>;
type RecordTab={page:Page;context:BrowserContext};
const MAX_TABS=8;
const TIMEOUT=5000;
/** Development-only transport for a single explicit loopback fixture server.
 * This tests the Browser/Agent operation seam, not arbitrary web access.
 * Never expose this to renderer or agent tools without the platform policy gates.
 */
export const createChromiumFixtureTabs=(getContext:()=>BrowserContext|undefined,fixtureOrigin:string)=>{
  const origin=new URL(fixtureOrigin);
  if(origin.protocol!=='http:'||origin.hostname!=='127.0.0.1'||!origin.port||origin.username||origin.password||origin.pathname!=='/'||origin.search||origin.hash)throw new Error('CHROMIUM_FIXTURE_ORIGIN_REQUIRED');
  const allowed=(raw:string):boolean=>{
    try{const url=new URL(raw);return url.origin===origin.origin&&!url.username&&!url.password&&raw.length<=4096;}catch{return false;}
  };
  const checkUrl=(raw:string):string=>{
    if(!allowed(raw))throw new Error('CHROMIUM_FIXTURE_URL_DENIED');
    return new URL(raw).href;
  };
  const tabs=new Map<string,RecordTab>();
  const prune=():void=>{
    const current=getContext();
    for(const [id,entry] of tabs)if(entry.context!==current||entry.page.isClosed())tabs.delete(id);
  };
  const need=(id:string):RecordTab=>{
    prune();
    const entry=tabs.get(id);
    if(!entry||!allowed(entry.page.url()))throw new Error('CHROMIUM_FIXTURE_TAB_UNAVAILABLE');
    return entry;
  };
  const check=(id:string,entry:RecordTab):void=>{
    if(need(id)!==entry)throw new Error('CHROMIUM_FIXTURE_TAB_CHANGED');
  };
  const describe=async(id:string,entry:RecordTab):Promise<Tab>=>{
    check(id,entry);
    const title=(await entry.page.title()).slice(0,512);
    check(id,entry);
    return {id,url:entry.page.url(),title};
  };
  const navigate=async(id:string,raw:string):Promise<Tab>=>{
    const url=checkUrl(raw),entry=need(id);
    await entry.page.goto(url,{waitUntil:'domcontentloaded',timeout:TIMEOUT});
    if(!allowed(entry.page.url())){await entry.page.close();throw new Error('CHROMIUM_FIXTURE_URL_DENIED');}
    return describe(id,entry);
  };
  let opening=0;
  return {
    open:async(raw:string):Promise<Tab>=>{
      const url=checkUrl(raw);
      prune();
      const context=getContext();
      if(!context||tabs.size+opening>=MAX_TABS)throw new Error('CHROMIUM_FIXTURE_CAPACITY');
      opening++;
      let page:Page|undefined;
      try{
        page=await context.newPage();
        const id=randomUUID(),entry={page,context};
        await page.setViewportSize({width:1024,height:768});
        await page.route('**/*',route=>allowed(route.request().url())?route.continue():route.abort());
        page.on('popup',popup=>{void popup.close().catch(():undefined=>undefined);});
        page.once('close',()=>tabs.delete(id));
        tabs.set(id,entry);
        await page.goto(url,{waitUntil:'domcontentloaded',timeout:TIMEOUT});
        return await describe(id,entry);
      }catch(error){if(page&&!page.isClosed())await page.close();throw error;}
      finally{opening--;}
    },
    navigate,
    list:async():Promise<Tab[]>=>{
      prune();
      return Promise.all([...tabs].map(([id,entry])=>describe(id,entry)));
    },
    readText:async(id:string):Promise<string>=>{
      const entry=need(id);
      const text=await entry.page.locator('body').innerText({timeout:TIMEOUT});
      check(id,entry);
      return text.slice(0,48_000);
    },
    click:async(id:string,selector:string):Promise<void>=>{
      const entry=need(id);
      if(typeof selector!=='string'||!selector.length||selector.length>256)throw new Error('CHROMIUM_FIXTURE_SELECTOR_INVALID');
      await entry.page.locator(selector).click({timeout:TIMEOUT});
      if(!allowed(entry.page.url())){await entry.page.close();throw new Error('CHROMIUM_FIXTURE_URL_DENIED');}
      check(id,entry);
    },
    capture:async(id:string):Promise<string>=>{
      const entry=need(id);
      const image=await entry.page.screenshot({type:'png',timeout:TIMEOUT,fullPage:false});
      check(id,entry);
      if(image.length>8*1024**2)throw new Error('CHROMIUM_FIXTURE_IMAGE_LIMIT');
      return 'data:image/png;base64,'+image.toString('base64');
    },
    close:async(id:string):Promise<void>=>{
      prune();
      const entry=tabs.get(id);if(!entry)return;
      await entry.page.close();tabs.delete(id);
    },
    dispose:async():Promise<void>=>{
      prune();await Promise.all([...tabs.values()].map(entry=>entry.page.close()));tabs.clear();
    },
  };
};
