/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Code shared by the two preload entries of the `chrome.*` shim (docs/platform/repotopackage-design.md sections 12.3
 * and 12.8).
 *
 * The three `*InWorld` functions are serialized by Electron (`contextBridge.executeInMainWorld` sends
 * `func.toString()`) and run in the page or service worker. They therefore must not reference anything outside their
 * own body: no imports, no helpers from this file, no closure variables. A unit test evaluates their source text in an
 * empty realm to keep that true.
 *
 * Rules the installer follows (spike S-2):
 * - it only fills gaps: a member the browser already provides is never replaced;
 * - the namespace objects it creates carry no secret and no identity: every call goes to Main, which derives the
 *   extension from the sender;
 * - a page's `chrome` may not exist yet when the frame preload runs, so it is created when missing.
 */

import { SHIM_CALL_CHANNEL, type ApiResult } from '@/process/integrations/browserExtensions/api/contract';

/** The part of `ipcRenderer` the call bridge uses. */
export type InvokeRenderer = Readonly<{ invoke: (channel: string, ...args: unknown[]) => Promise<unknown> }>;

/** Sends one call to Main and always resolves with a plain `ApiResult` (an unreachable Main becomes `FAILED`). */
export const createCall =
  (renderer: InvokeRenderer) =>
  async (method: string, args: unknown[]): Promise<ApiResult> => {
    try {
      const result = await renderer.invoke(SHIM_CALL_CHANNEL, { method, args });
      if (typeof result === 'object' && result !== null && typeof (result as { ok?: unknown }).ok === 'boolean') {
        return result as ApiResult;
      }
      return { ok: false, code: 'FAILED', message: 'Unexpected reply from the extension API bridge.' };
    } catch {
      return { ok: false, code: 'FAILED', message: 'The extension API bridge is unavailable.' };
    }
  };

/**
 * Runs in the main world. Adds `chrome.<path>.<method>` (promise and callback styles) and `chrome.<path>.<event>`
 * (`addListener`, `removeListener`, `hasListener`, `hasListeners`) for every namespace in `namespaces`, skipping any
 * member that already exists. Also publishes `globalThis[Symbol.for('tomny.ext.dispatch')](name, payload)`, which the
 * worker preload calls to deliver an event.
 */
export const installShimInWorld = (
  call: (method: string, args: unknown[]) => Promise<{ ok: boolean; value?: unknown; message?: string }>,
  namespaces: readonly {
    path: string;
    methods: readonly string[];
    events: readonly string[];
    replace?: readonly string[];
  }[]
): void => {
  type Bag = Record<string | symbol, unknown>;
  const root = globalThis as unknown as Bag;
  if (typeof root.chrome !== 'object' || root.chrome === null) root.chrome = {};
  const chromeObject = root.chrome as Bag;
  const listeners = new Map<string, Set<(...values: unknown[]) => void>>();

  const setLastError = (message: string): void => {
    try {
      const runtime = chromeObject.runtime as Bag | undefined;
      if (runtime) runtime.lastError = { message };
    } catch {
      // lastError is best effort.
    }
  };
  const clearLastError = (): void => {
    try {
      const runtime = chromeObject.runtime as Bag | undefined;
      if (runtime) runtime.lastError = undefined;
    } catch {
      // lastError is best effort.
    }
  };

    let menuQueue:Promise<unknown>=Promise.resolve();
  let menuCounter=0;
  const menuPrefix='tomny-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2)+'-';
  const makeMethod =

    (fullName: string) =>
    (...args: unknown[]): unknown => {
            if(fullName==='identity.getRedirectURL'){
        const id=(chromeObject.runtime as Bag|undefined)?.id;
        const path=args[0]??'';
        if(typeof id!=='string'||!/^[a-p]{32}$/u.test(id)||typeof path!=='string'||path.length>512||/[\\\u0000-\u001f]/u.test(path)||path.startsWith('//')||args.length>1)throw new TypeError('Invalid extension redirect path.');
        return new URL('/'+path.replace(/^\//u,''),'https://'+id+'.chromiumapp.org').href;
      }
      const last = args.length > 0 ? args[args.length - 1] : undefined;
      const callback = typeof last === 'function' ? (args.pop() as (value?: unknown) => void) : undefined;
            let menuId:string|undefined;
      if(fullName==='contextMenus.create'){
        const details=args[0];
        if(!details||typeof details!=='object'||Array.isArray(details))throw new TypeError('Context menu properties are required.');
        const value=details as Record<string,unknown>;
        if(value.id!==undefined&&typeof value.id!=='string')throw new TypeError('Context menu ID must be a string.');
        menuId=(value.id as string|undefined)??menuPrefix+(++menuCounter);
        args[0]={...value,id:menuId};
      }
      const run=async()=>{
        const result = await call(fullName, args);
        if (result && result.ok) return result.value;
        throw new Error(
          result && typeof result.message === 'string' ? result.message : 'The extension API call failed.'
        );
            };
      const isMenu=fullName.startsWith('contextMenus.');
      const promise=isMenu?menuQueue.then(run):run();
      if(isMenu)menuQueue=promise.catch(():undefined=>undefined);
      if(menuId!==undefined&&!callback){
        void promise.catch(error=>console.error(error));
        return menuId;
      }
      if (!callback) return promise;
      promise.then(
        (value) => {
                    callback(menuId!==undefined?undefined:value);
        },
        (error: unknown) => {
          const message = (error as { message?: unknown } | null)?.message;
          setLastError(typeof message === 'string' ? message : 'The extension API call failed.');
          try {
            callback();
          } finally {
            clearLastError();
          }
        }
      );
            return menuId;
    };

    type NetworkFilter={urls:string[];types?:string[];tabId?:number;windowId?:number};
  const networkFilters=new Map<string,Map<(...values:unknown[])=>void,NetworkFilter>>();
  const matchNetworkUrl=(pattern:string,raw:string):boolean=>{
    if(pattern==='<all_urls>')return /^https?:\/\//u.test(raw);
    const parts=/^(https?|\*):\/\/(\*|\*\.[a-zA-Z0-9.-]+|[a-zA-Z0-9.-]+)(\/.*)$/u.exec(pattern);
    if(!parts)return false;
    try{
      const url=new URL(raw),scheme=parts[1],host=parts[2]!,path=parts[3]!;
      if((scheme==='*'?!/^https?:$/u.test(url.protocol):url.protocol!==scheme+':')||(host!=='*'&&(host.startsWith('*.')?!(url.hostname===host.slice(2)||url.hostname.endsWith(host.slice(1))):url.hostname!==host)))return false;
      const value=url.pathname+url.search;
      // Bounded wildcard matching without evaluating a caller's regular expression.
      let p=0,t=0,star=-1,resume=0;
      while(t<value.length){
        if(p<path.length&&path[p]==='*'){star=p++;resume=t;}
        else if(p<path.length&&path[p]===value[t]){p++;t++;}
        else if(star>=0){p=star+1;t=++resume;}
        else return false;
      }
      while(path[p]==='*')p++;
      return p===path.length;
    }catch{return false;}
  };
  const makeEvent = (fullName: string) => {
    const set = new Set<(...values: unknown[]) => void>();
    listeners.set(fullName, set);
    return {
            addListener:(listener:unknown,filter?:unknown,extra?:unknown):void=>{
        if(typeof listener!=='function')return;
        const fn=listener as (...values:unknown[])=>void;
        if(fullName.startsWith('webRequest.')){
          const f=filter as NetworkFilter|undefined;
          if(!f||!Array.isArray(f.urls)||!f.urls.length||f.urls.length>100||f.urls.some(p=>typeof p!=='string'||p.length>500)||f.types!==undefined&&(!Array.isArray(f.types)||f.types.length>32||f.types.some(t=>typeof t!=='string'))||extra!==undefined&&(!Array.isArray(extra)||extra.length!==0))throw new TypeError('Only read-only WebRequest filters are supported.');
          let filters=networkFilters.get(fullName);
          if(!filters){filters=new Map();networkFilters.set(fullName,filters);}
          if(filters.size>=64&&!filters.has(fn))throw new Error('Too many WebRequest listeners.');
          filters.set(fn,{urls:[...f.urls],types:f.types?[...f.types]:undefined,tabId:f.tabId,windowId:f.windowId});
        }
        set.add(fn);
      },
      removeListener: (listener: unknown): void => {
                set.delete(listener as (...values: unknown[]) => void);
        networkFilters.get(fullName)?.delete(listener as (...values:unknown[])=>void);
      },
      hasListener: (listener: unknown): boolean => set.has(listener as (...values: unknown[]) => void),
      hasListeners: (): boolean => set.size > 0,
    };
  };

  // The object at a dotted path such as `storage.sync`, created on the way when missing.
  const objectAt = (dotted: string): Bag | undefined => {
    let parent: Bag = chromeObject;
    for (const part of dotted.split('.')) {
      if (typeof parent[part] !== 'object' || parent[part] === null) {
        try {
          parent[part] = {};
        } catch {
          return undefined;
        }
      }
      parent = parent[part] as Bag;
    }
    return parent;
  };

  for (const namespace of namespaces) {
    const target = objectAt(namespace.path);
    if (target === undefined) continue;
    const replaced = namespace.replace ?? [];
    for (const member of namespace.methods) {
      if (typeof target[member] === 'function' && !replaced.includes(member)) continue;
      try {
        target[member] = makeMethod(`${namespace.path}.${member}`);
      } catch {
        // A frozen namespace keeps what it has.
      }
    }
    for (const member of namespace.events) {
      if (target[member] !== undefined && !replaced.includes(member)) continue;
      try {
                const event=makeEvent(`${namespace.path}.${member}`);
        // Chromium exposes some events as getter-only properties. Replace the
        // accessor when configurable, or patch the stable native event object.
        try {target[member]=event;} catch {/* getter-only */}
        if(target[member]===event)continue;
        try {Object.defineProperty(target,member,{value:event,configurable:true,writable:true,enumerable:true});} catch {/* fixed accessor */}
        if(target[member]===event)continue;
        const existing=target[member];
        if(typeof existing==='object'&&existing!==null){
          for(const [key,value] of Object.entries(event)){
            try {Object.defineProperty(existing,key,{value,configurable:true,writable:true});} catch {/* immutable native event */}
          }
        }
      } catch {
        // Leave genuinely immutable native members untouched.
      }
    }
  }

    // Global storage.onChanged combines the native local store and both shim areas.
  const storage=objectAt('storage');
  if(storage){
    const native=storage.onChanged as {addListener?:(listener:(...args:unknown[])=>void)=>void}|undefined;
    const globalEvent=makeEvent('storage.onChanged');
    const forward=(changes:unknown,area:unknown):void=>{
      if(area!=='local'&&area!=='managed')return;
      for(const listener of Array.from(listeners.get('storage.onChanged')??[])){
        try{listener(changes,area);}catch(error){console.error(error);}
      }
    };
    try{native?.addListener?.(forward);}catch{/* native event unavailable */}
    try{storage.onChanged=globalEvent;}catch{/* getter-only */}
    if(storage.onChanged!==globalEvent){
      try{Object.defineProperty(storage,'onChanged',{value:globalEvent,configurable:true,writable:true});}catch{/* fixed accessor */}
    }
    if(storage.onChanged!==globalEvent&&native){
      for(const [key,value] of Object.entries(globalEvent)){
        try{Object.defineProperty(native,key,{value,configurable:true,writable:true});}catch{/* immutable native event */}
      }
    }
  }
  root[Symbol.for('tomny.ext.dispatch')] = (name: unknown, payload: unknown, args?: unknown): void => {
    if(name==='storage.sync.onChanged'||name==='storage.session.onChanged'){
      for(const listener of Array.from(listeners.get('storage.onChanged')??[])){
        try{listener(payload,name.split('.')[1]);}catch(error){console.error(error);}
      }
    }
    const set = typeof name === 'string' ? listeners.get(name) : undefined;
    if (!set) return;
    for (const listener of Array.from(set)) {
      try {
                if(typeof name==='string'&&name.startsWith('webRequest.')){
          const filter=networkFilters.get(name)?.get(listener);
          const details=payload as {url?:string;type?:string;tabId?:number};
          if(!filter||typeof details?.url!=='string'||!filter.urls.some(pattern=>matchNetworkUrl(pattern,details.url!))||filter.types&&!filter.types.includes(details.type??'')||filter.tabId!==undefined&&filter.tabId!==details.tabId||filter.windowId!==undefined&&filter.windowId!==1)continue;
        }
        if (Array.isArray(args)) listener(...args);
        else listener(payload);
      } catch (error) {
        try {
          console.error(error);
        } catch {
          // Nothing to do when the console is gone.
        }
      }
    }
  };
};

/** Runs in the main world of a service worker: hands one event to the listeners the installer collected. */
export const dispatchEventInWorld = (name: string, payload: unknown, args?: unknown): void => {
  const dispatch = (globalThis as unknown as Record<symbol, unknown>)[Symbol.for('tomny.ext.dispatch')];
  if (typeof dispatch === 'function') (dispatch as (n: string, p: unknown, a?: unknown) => void)(name, payload, args);
};

/** Runs in the main world of a service worker: the origin the worker script runs at, for the guard in the preload. */
export const readWorkerOriginInWorld = (): string => {
  const location = (globalThis as unknown as { location?: { protocol?: string; hostname?: string } }).location;
  return location ? `${location.protocol ?? ''}//${location.hostname ?? ''}` : '';
};

/**
 * Runs in the main world of a service worker: switches on the given static rulesets of this extension, unless some are
 * already on. `chrome.declarativeNetRequest` can be missing for a moment at `starting`, so it waits briefly. Resolves
 * with a short status for the log; it never rejects.
 */
export const applyStaticRulesetsInWorld = async (enableRulesetIds: readonly string[]): Promise<string> => {
  const root = globalThis as unknown as {
    chrome?: {
      declarativeNetRequest?: {
        getEnabledRulesets?: () => Promise<string[]>;
        updateEnabledRulesets?: (options: { enableRulesetIds: string[] }) => Promise<void>;
      };
    };
  };
  const api = () => root.chrome?.declarativeNetRequest;
  try {
    for (let attempt = 0; attempt < 20 && !(api()?.updateEnabledRulesets && api()?.getEnabledRulesets); attempt += 1) {
      // oxlint-disable-next-line no-await-in-loop -- polling for the API to appear
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 100);
      });
    }
    const dnr = api();
    if (!dnr || !dnr.updateEnabledRulesets || !dnr.getEnabledRulesets) return 'unavailable';
    if (enableRulesetIds.length === 0) return 'nothing-to-enable';
    const already = await dnr.getEnabledRulesets();
    if (already.length > 0) return 'already-enabled';
    await dnr.updateEnabledRulesets({ enableRulesetIds: [...enableRulesetIds] });
    return 'enabled';
  } catch (error) {
    const message = (error as { message?: unknown } | null)?.message;
    return `error: ${typeof message === 'string' ? message : 'unknown'}`;
  }
};
