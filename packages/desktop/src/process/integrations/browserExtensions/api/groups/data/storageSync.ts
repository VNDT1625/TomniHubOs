/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * `chrome.storage.sync` (docs/platform/repotopackage-design.md sections 12.3 and 12.8). Electron 37 has the object, but
 * every call on it fails ("sync is not available in this instance of Chrome"), so the shim replaces `get`, `getKeys`,
 * `set`, `remove`, `clear` and `getBytesInUse` with this implementation.
 *
 * - "Sync" here means local: the items live on this device, in one file per extension ({@link SyncStoragePort}).
 *   Nothing is sent anywhere, and nothing is shared between devices.
 * - The Chrome quotas apply: 102400 bytes in all, 8192 bytes per item and 512 items. A write over a quota is refused
 *   with Chrome's message, and none of that write is stored.
 * - Values must be JSON. The key `__proto__` is refused. Calls are serialized per extension.
 * - Every call needs the manifest `storage` permission, as in Chrome.
  * - Area-specific onChanged events are delivered to the owning extension after a successful write.
 */

import { z } from 'zod';
import {
  ApiError,
  defineApiMethod,
  type ApiGroup,
  type GroupContext,
} from '@process/integrations/browserExtensions/api/types';

export type SyncItems = Readonly<Record<string, unknown>>;

export type SyncStoragePort = Readonly<{
  /** The stored items of one extension, or undefined when it has none. Rejects when the stored data is damaged. */
  read: (extensionId: string) => Promise<SyncItems | undefined>;
  /** Replaces everything stored for the extension. */
  write: (extensionId: string, items: SyncItems) => Promise<void>;
}>;

export const SYNC_QUOTA_BYTES = 102_400;
export const SYNC_QUOTA_BYTES_PER_ITEM = 8_192;
export const SYNC_MAX_ITEMS = 512;

const STORAGE = ['storage'] as const;
const MAX_KEY = 512;
const encoder = new TextEncoder();

const keySchema = z
  .string()
  .min(1)
  .max(MAX_KEY)
  .refine((key) => key !== '__proto__', 'reserved key');
const keysSchema = z.union([z.string().max(MAX_KEY), z.array(z.string().max(MAX_KEY)).max(SYNC_MAX_ITEMS)]);
const itemsSchema = z.record(keySchema, z.unknown());

/** The JSON text of a value, or undefined when it is not JSON (a function, an undefined, a cycle). */
const serialize = (value: unknown): string | undefined => {
  try {
    return JSON.stringify(value);
  } catch {
    return undefined;
  }
};

const bytes = (text: string): number => encoder.encode(text).length;
/** Chrome counts the key and the JSON text of the value. */
const itemSize = (key: string, value: unknown): number => bytes(key) + bytes(serialize(value) ?? '');

const checkQuota = (items: ReadonlyMap<string, unknown>, written: readonly string[]): void => {
  if (items.size > SYNC_MAX_ITEMS) throw new ApiError('REJECTED', 'MAX_ITEMS quota exceeded');
  let total = 0;
  for (const [key, value] of items) {
    const size = itemSize(key, value);
    total += size;
    if (written.includes(key) && size > SYNC_QUOTA_BYTES_PER_ITEM) {
      throw new ApiError('REJECTED', 'QUOTA_BYTES_PER_ITEM quota exceeded');
    }
  }
  if (total > SYNC_QUOTA_BYTES) throw new ApiError('REJECTED', 'QUOTA_BYTES quota exceeded');
};

export const SESSION_QUOTA_BYTES=10*1024*1024;
// Session uses a separate memory-only area and is reset by its lifecycle owner.
export const createStorageSyncApi = (context: GroupContext, port: SyncStoragePort | undefined,area:'sync'|'session'='sync'): ApiGroup & {reset:(extensionId:string)=>void} => {
  const both = ['service-worker', 'frame'] as const;
  const cache = new Map<string, Map<string, unknown>>();
    const queues = new Map<string, Promise<unknown>>();
  const generations=new Map<string,object>();
  const memory=area==='session';
  const current=(id:string)=>{let generation=generations.get(id);if(!generation){generation={};generations.set(id,generation);}return generation;};
  const reset=(id:string)=>{cache.delete(id);generations.delete(id);};
  const verify=(id:string,generation:object)=>{if(memory&&generations.get(id)!==generation)throw new ApiError('REJECTED','Storage session ended.');};

  const need = (): SyncStoragePort => {
    if (port === undefined) {
      throw new ApiError('UNSUPPORTED', 'chrome.storage.sync is not available: the sync storage is not wired.');
    }
    return port;
  };
  const load = async (extensionId: string): Promise<Map<string, unknown>> => {
    const known = cache.get(extensionId);
    if (known !== undefined) return known;
        const stored = memory?undefined:await need().read(extensionId);
    const items = new Map<string, unknown>(Object.entries(stored ?? {}));
    cache.set(extensionId, items);
    return items;
  };
  const commit = async (extensionId: string, next: Map<string, unknown>,generation?:object): Promise<void> => {
        const previous = await load(extensionId);
        if(!memory)await need().write(extensionId, Object.fromEntries(next));
        if(generation)verify(extensionId,generation);
    if(memory){
      let total=0;
      for(const [id,items] of cache)if(id!==extensionId)for(const [key,value] of items)total+=itemSize(key,value);
      for(const [key,value] of next)total+=itemSize(key,value);
      if(total>64*1024*1024)throw new ApiError('REJECTED','Session storage memory limit exceeded');
    }
    cache.set(extensionId, next);
    const changes = Object.fromEntries([...new Set([...previous.keys(), ...next.keys()])].flatMap(key => {
      if (previous.has(key) === next.has(key) && serialize(previous.get(key)) === serialize(next.get(key))) return [];
      return [[key, {...(previous.has(key)?{oldValue:previous.get(key)}:{}), ...(next.has(key)?{newValue:next.get(key)}:{})}]];
    }));
    if (Object.keys(changes).length && context.grants.has(extensionId)) {
      context.events.emit({extensionId,name:'storage.'+area+'.onChanged',payload:changes});
    }
  };
  /** One operation of an extension at a time, so two writes never interleave with a read. */
  const exclusive = (extensionId: string, task: (generation?:object) => Promise<unknown>): Promise<unknown> => {
        const generation=memory?current(extensionId):undefined;
    const run=(queues.get(extensionId)??Promise.resolve()).then(()=>{
      if(generation)verify(extensionId,generation);
      return task(generation).then(value=>{if(generation)verify(extensionId,generation);return value;});
    });
    // A failed operation must not block the next one of the same extension.
        const tail=run.catch((): undefined => undefined);
    queues.set(extensionId,tail);
    void tail.then(()=>{if(queues.get(extensionId)===tail)queues.delete(extensionId);});
    return run;
  };

  const methods = [
    defineApiMethod({
      name: 'storage.'+area+'.get',
      callers: both,
      requires: STORAGE,
      args: z.union([z.tuple([]), z.tuple([z.null()]), z.tuple([keysSchema]), z.tuple([itemsSchema])]),
      handle: (call, args) =>
        exclusive(call.extensionId, async (generation) => {
          const items = await load(call.extensionId);
          const request = (args as readonly unknown[])[0];
          if (request === undefined || request === null) return Object.fromEntries(items);
          if (typeof request === 'string') {
            return items.has(request) ? Object.fromEntries([[request, items.get(request)]]) : {};
          }
          if (Array.isArray(request)) {
            return Object.fromEntries(
              (request as readonly string[]).filter((key) => items.has(key)).map((key) => [key, items.get(key)])
            );
          }
          // An object gives the default for each key that is not stored.
          return Object.fromEntries(
            Object.entries(request as SyncItems).map(([key, fallback]) => [
              key,
              items.has(key) ? items.get(key) : fallback,
            ])
          );
        }),
    }),
    defineApiMethod({
      name: 'storage.'+area+'.getKeys',
      callers: both,
      requires: STORAGE,
      args: z.tuple([]),
      handle: (call) => exclusive(call.extensionId, async () => [...(await load(call.extensionId)).keys()]),
    }),
    defineApiMethod({
      name: 'storage.'+area+'.set',
      callers: both,
      requires: STORAGE,
      args: z.tuple([itemsSchema]),
      handle: (call, [changes]) =>
        exclusive(call.extensionId, async (generation) => {
          for (const [key, value] of Object.entries(changes)) {
            if (serialize(value) === undefined) {
              throw new ApiError('INVALID_ARGUMENTS', `The value of "${key}" is not JSON.`);
            }
          }
          const next = new Map(await load(call.extensionId));
          for (const [key, value] of Object.entries(changes)) next.set(key, value);
                    if(memory){
            const total=[...next].reduce((sum,[key,value])=>sum+itemSize(key,value),0);
            if(total>SESSION_QUOTA_BYTES||next.size>10_000)throw new ApiError('REJECTED','QUOTA_BYTES quota exceeded');
          }else checkQuota(next,Object.keys(changes));
          await commit(call.extensionId, next,generation);
          return null;
        }),
    }),
    defineApiMethod({
      name: 'storage.'+area+'.remove',
      callers: both,
      requires: STORAGE,
      args: z.tuple([keysSchema]),
      handle: (call, [keys]) =>
        exclusive(call.extensionId, async (generation) => {
          const next = new Map(await load(call.extensionId));
          for (const key of typeof keys === 'string' ? [keys] : keys) next.delete(key);
          await commit(call.extensionId, next,generation);
          return null;
        }),
    }),
    defineApiMethod({
      name: 'storage.'+area+'.clear',
      callers: both,
      requires: STORAGE,
      args: z.tuple([]),
      handle: (call) =>
        exclusive(call.extensionId, async (generation) => {
          await commit(call.extensionId, new Map(),generation);
          return null;
        }),
    }),
    defineApiMethod({
      name: 'storage.'+area+'.getBytesInUse',
      callers: both,
      requires: STORAGE,
      args: z.union([z.tuple([]), z.tuple([z.union([z.null(), keysSchema])])]),
      handle: (call, args) =>
        exclusive(call.extensionId, async (generation) => {
          const items = await load(call.extensionId);
          const request = (args as readonly unknown[])[0];
          const keys: readonly string[] =
            request === undefined || request === null
              ? [...items.keys()]
              : typeof request === 'string'
                ? [request]
                : (request as readonly string[]);
          let total = 0;
          for (const key of keys) {
            if (items.has(key)) total += itemSize(key, items.get(key));
          }
          return total;
        }),
    }),
  ];

    return { methods,reset,dispose:()=>{cache.clear();generations.clear();queues.clear();} };
};
