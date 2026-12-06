import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {ApiError,defineApiMethod,type ApiGroup,type GroupContext,type CallContext} from '@process/integrations/browserExtensions/api/types';

const idSchema=z.string().min(1).max(80);
const titleSchema=z.string().max(512);
const urlSchema=z.string().max(4096).refine(raw=>{try{const url=new URL(raw);return ['http:','https:'].includes(url.protocol)&&!url.username&&!url.password;}catch{return false;}});
const rowSchema=z.object({id:idSchema,parentId:idSchema,title:titleSchema,url:urlSchema.optional(),dateAdded:z.number().finite().nonnegative()}).strict();
export const bookmarkRowsSchema=z.array(rowSchema).max(2000);
export type BookmarkRow=z.output<typeof rowSchema>;
export type BookmarkPort=Readonly<{read:()=>Promise<BookmarkRow[]>;write:(rows:BookmarkRow[])=>Promise<void>}>;
const callers=['service-worker','frame'] as const;
const roots:BookmarkRow[]=[{id:'1',parentId:'0',title:'Bookmarks bar',dateAdded:0},{id:'2',parentId:'0',title:'Other bookmarks',dateAdded:0}];
const create=z.object({parentId:idSchema.optional(),index:z.number().int().nonnegative().max(2000).optional(),title:titleSchema.optional(),url:urlSchema.optional()}).strict();
const update=z.object({title:titleSchema.optional(),url:urlSchema.optional()}).strict();
const search=z.union([titleSchema,z.object({query:titleSchema.optional(),title:titleSchema.optional(),url:urlSchema.optional()}).strict()]);
/** Shared Browser profile data; only extensions approved for bookmarks may use it. */
export const createBookmarksApi=(context:GroupContext,port?:BookmarkPort):ApiGroup=>{
  let queue:Promise<unknown>=Promise.resolve();
  const use=(call:CallContext,task:(rows:BookmarkRow[],save:(next:BookmarkRow[])=>Promise<void>)=>unknown):Promise<unknown>=>{
    if(!port)throw new ApiError('UNSUPPORTED','Bookmark storage is not wired.');
    const current=()=>context.grants.get(call.extensionId)===call.grants&&call.grants.hasPermission('bookmarks');
    const next=queue.then(async()=>{
      if(!current())throw new ApiError('PERMISSION_DENIED','Bookmark permission changed.');
      const rows=bookmarkRowsSchema.parse(await port.read());
      if(!current())throw new ApiError('PERMISSION_DENIED','Bookmark permission changed.');
      const result=await task(rows,async updated=>{if(!current())throw new ApiError('PERMISSION_DENIED','Bookmark permission changed.');await port.write(bookmarkRowsSchema.parse(updated));});
      if(!current())throw new ApiError('PERMISSION_DENIED','Bookmark permission changed.');
      return result;
    });
    queue=next.catch(():undefined=>undefined);return next;
  };
  const all=(rows:BookmarkRow[])=>[...roots,...rows];
  const children=(rows:BookmarkRow[],id:string)=>all(rows).filter(row=>row.parentId===id);
  const node=(rows:BookmarkRow[],row:BookmarkRow)=>({...row,index:children(rows,row.parentId).findIndex(item=>item.id===row.id)});
  const tree=(rows:BookmarkRow[],id:string,depth=0):unknown=>{
    if(depth>16)throw new ApiError('FAILED','Bookmark nesting exceeds limit.');
    if(id==='0')return {id:'0',title:'',children:children(rows,'0').map(row=>tree(rows,row.id,depth+1))};
    const row=all(rows).find(item=>item.id===id);if(!row)throw new ApiError('REJECTED','Bookmark not found.');
    return {...node(rows,row),...(row.url===undefined?{children:children(rows,id).map(child=>tree(rows,child.id,depth+1))}:{})};
  };
  const emit=(name:string,args:unknown[]):void=>{for(const id of context.grants.ids())if(context.grants.get(id)?.hasPermission('bookmarks'))context.events.emit({extensionId:id,name,payload:args[0],args});};
  const method=<S extends z.ZodTypeAny>(name:string,args:S,handle:(call:CallContext,args:z.output<S>)=>unknown)=>defineApiMethod({name:'bookmarks.'+name,callers,requires:['bookmarks'],audit:true,args,handle});
  return {methods:[
    method('getTree',z.tuple([]),call=>use(call,rows=>[tree(rows,'0')])),
    method('get',z.tuple([z.union([idSchema,z.array(idSchema).min(1).max(100)])]),(call,[ids])=>use(call,rows=>(typeof ids==='string'?[ids]:ids).map(id=>{const row=all(rows).find(item=>item.id===id);if(!row){if(id==='0')return {id:'0',title:''};throw new ApiError('REJECTED','Bookmark not found.');}return node(rows,row);}))),
    method('getChildren',z.tuple([idSchema]),(call,[id])=>use(call,rows=>children(rows,id).map(row=>node(rows,row)))),
    method('search',z.tuple([search]),(call,[q])=>use(call,rows=>rows.filter(row=>{const text=(typeof q==='string'?q:q.query??'').toLowerCase();return (row.title.toLowerCase().includes(text)||row.url?.toLowerCase().includes(text))&&(typeof q==='string'||((q.title===undefined||row.title===q.title)&&(q.url===undefined||row.url===q.url)));}).map(row=>node(rows,row)))),
    method('create',z.tuple([create]),(call,[details])=>use(call,async(rows,save)=>{
      const parentId=details.parentId??'2';const parent=all(rows).find(row=>row.id===parentId&&!row.url);
      if(!parent||rows.length>=2000)throw new ApiError('REJECTED','Invalid parent or bookmark capacity reached.');
      let depth=0;let at:BookmarkRow|undefined=parent;while(at&&at.parentId!=='0'){if(++depth>=15)throw new ApiError('REJECTED','Bookmark nesting exceeds limit.');const next=at.parentId;at=rows.find(row=>row.id===next);}
      const row:BookmarkRow={id:randomUUID(),parentId,title:details.title??'',dateAdded:Date.now(),...(details.url===undefined?{}:{url:details.url})};
      const siblings=children(rows,parentId);const target=siblings[details.index??siblings.length];
      const index=target?rows.findIndex(item=>item.id===target.id):rows.length;const next=[...rows];next.splice(index,0,row);await save(next);
      const result=node(next,row);emit('bookmarks.onCreated',[row.id,result]);return result;
    })),
    method('update',z.tuple([idSchema,update]),(call,[id,details])=>use(call,async(rows,save)=>{
      const row=rows.find(item=>item.id===id);if(!row||(!row.url&&details.url!==undefined))throw new ApiError('REJECTED','Invalid bookmark update.');
      const updated={...row,...details};const next=rows.map(item=>item.id===id?updated:item);await save(next);emit('bookmarks.onChanged',[id,details]);return node(next,updated);
    })),
    method('remove',z.tuple([idSchema]),(call,[id])=>use(call,async(rows,save)=>{
      const row=rows.find(item=>item.id===id);if(!row||children(rows,id).length)throw new ApiError('REJECTED','Cannot remove root or non-empty folder.');
      const index=node(rows,row).index;await save(rows.filter(item=>item.id!==id));emit('bookmarks.onRemoved',[id,{parentId:row.parentId,index,node:row}]);return null;
    })),
  ]};
};
