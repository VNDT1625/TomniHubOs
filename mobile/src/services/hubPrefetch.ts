import * as hub from './hubCloud';
import {saveOfflineSection,type OfflineSection} from './hubOfflineCache';

export type PrefetchTask={section:OfflineSection;load:()=>Promise<unknown>};
export async function prefetchOffline(scope:string,tasks:PrefetchTask[],options:{active:()=>boolean;save?:typeof saveOfflineSection;onSection?:(section:OfflineSection,value:unknown)=>void;concurrency?:number}){
  const save=options.save??saveOfflineSection;
  let index=0;const completed:OfflineSection[]=[],failed:OfflineSection[]=[];
  async function worker(){
    while(options.active()&&index<tasks.length){
      const task=tasks[index++];
      try{
        const value=await task.load();
        if(!options.active())return;
        await save(scope,task.section,value);
        if(!options.active())return;
        completed.push(task.section);options.onSection?.(task.section,value);
      }catch{if(options.active())failed.push(task.section);}
    }
  }
  await Promise.all(Array.from({length:Math.min(3,Math.max(1,options.concurrency??2))},worker));
  return {completed,failed};
}
export function hubPrefetchTasks(access:string):PrefetchTask[]{
    // Explicit projection: no account tokens, device endpoints, connector credentials or settings.
  let workflows:ReturnType<typeof hub.hubWorkflows>|undefined;
  const loadWorkflows=()=>workflows??(workflows=hub.hubWorkflows(access));
  return [
    {section:'jobs',load:async()=> (await hub.hubCloudJobs(access)).map(({id,kind,prompt,state,dueAt,result})=>({id,kind,prompt,state,dueAt,result}))},
    {section:'notices',load:async()=> (await hub.hubNotices(access)).map(({id,message,created_at,read_at})=>({id,message,created_at,read_at}))},
    {section:'models',load:async()=> (await hub.hubCloudModels(access)).map(({id})=>({id}))},
    {section:'headless',load:()=>hub.hubHeadlessStatus(access)},
    {section:'workflows',load:async()=> (await loadWorkflows()).items.map(({id,title,state,model})=>({id,title,state,model}))},
    {section:'workflowEnabled',load:async()=> (await loadWorkflows()).enabled===true},
    {section:'schedules',load:async()=> (await hub.hubSchedules(access)).map(({id,message,interval_minutes,next_at,enabled})=>({id,message,interval_minutes,next_at,enabled}))},
    {section:'assignments',load:async()=> (await hub.hubAssignments(access)).map(({id,title,device_id,state,result})=>({id,title,device_id,state,result}))},
    {section:'objects',load:async()=> (await hub.hubObjects(access)).map(({id,name,size,state,sha256})=>({id,name,size,state,sha256}))},
    {section:'notes',load:async()=> (await hub.hubRecords(access,'note')).map(({id,kind,revision,content})=>({id,kind,revision,content}))},
    {section:'memory',load:async()=> (await hub.hubRecords(access,'memory')).map(({id,kind,revision,content})=>({id,kind,revision,content}))},
    {section:'knowledge',load:async()=> (await hub.hubRecords(access,'knowledge')).map(({id,kind,revision,content})=>({id,kind,revision,content}))},
    {section:'catalog',load:async()=> (await hub.hubStoreCatalog(access)).map(({package_id,version,artifact_digest})=>({package_id,version,artifact_digest}))},
    {section:'releases',load:async()=> (await hub.hubReleaseCatalog()).map(({id,name,version,channel,platform,url})=>({id,name,version,channel,platform,url}))},
  ];
}
