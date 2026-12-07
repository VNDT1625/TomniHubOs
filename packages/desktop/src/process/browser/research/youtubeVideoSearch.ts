import {systemEgressAuthority} from '@process/services/security/systemEgressAuthority';
import type {YoutubeVideoPreview} from '@/common/adapter/ipcBridge';

const ID=/^[A-Za-z0-9_-]{11}$/u;
const MAX_HTML=4*1024*1024;
const MAX_IMAGE=96*1024;
const MAX_RESULTS=6;
const asRecord=(value:unknown):Record<string,unknown>=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};
const readText=(value:unknown,max:number):string=>{
  const object=asRecord(value);
  const text=typeof object.simpleText==='string'?object.simpleText:Array.isArray(object.runs)?object.runs.slice(0,40).map(run=>asRecord(run).text).filter((part):part is string=>typeof part==='string').join(''):'';
  return text.trim().slice(0,max);
};
/** Read public initial search data as JSON, never execute page scripts. */
export const parseYoutubeSearch=(html:string):YoutubeVideoPreview[]=>{
  if(html.length>MAX_HTML)return [];
  const match=/(?:var\s+ytInitialData\s*=|window\["ytInitialData"\]\s*=)\s*\{/u.exec(html);
  if(!match)return [];
  const start=match.index+match[0].length-1;
  let depth=0,quoted=false,escaped=false,end=-1;
  for(let i=start;i<html.length;i++){
    const char=html[i];
    if(quoted){if(escaped)escaped=false;else if(char==='\\')escaped=true;else if(char==='"')quoted=false;continue;}
    if(char==='"'){quoted=true;continue;}
    if(char==='{')depth++;
    if(char==='}'&&--depth===0){end=i+1;break;}
  }
  if(end<0)return [];
  let initial:unknown;
  try{initial=JSON.parse(html.slice(start,end));}catch{return [];}
  const root=asRecord(initial).contents;
  const queue:unknown[]=[root];
  const videos:YoutubeVideoPreview[]=[];
  const seen=new Set<string>();
  for(let i=0;i<queue.length&&i<20000&&videos.length<MAX_RESULTS;i++){
    const value=queue[i];
    if(Array.isArray(value)){for(const item of value.slice(0,1000))if(queue.length<20000)queue.push(item);continue;}
    const record=asRecord(value);
    const video=asRecord(record.videoRenderer);
    const id=video.videoId;
    if(typeof id==='string'&&ID.test(id)&&!seen.has(id)){
      const title=readText(video.title,200);
      if(title){
        seen.add(id);
        const duration=readText(video.lengthText,20);
        videos.push({id,title,channel:readText(video.ownerText,100)||readText(video.longBylineText,100),...( /^\d{1,3}:\d{2}(?::\d{2})?$/u.test(duration)?{duration}:{})});
      }
    }
    for(const child of Object.values(record))if(child&&typeof child==='object'&&queue.length<20000)queue.push(child);
  }
  return videos;
};
const bytes=async(response:Response,limit:number):Promise<Buffer>=>{
  if(!response.ok||!response.body)throw new Error('YOUTUBE_PREVIEW_UNAVAILABLE');
  const length=Number(response.headers.get('content-length'));
  if(length>limit){await response.body.cancel();throw new Error('YOUTUBE_PREVIEW_LIMIT');}
  const reader=response.body.getReader();
  let total=0;const chunks:Uint8Array[]=[];
  try{
    for(;;){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>limit)throw new Error('YOUTUBE_PREVIEW_LIMIT');chunks.push(value);}
    return Buffer.concat(chunks,total);
  }finally{await reader.cancel().catch(():undefined=>undefined);reader.releaseLock();}
};
type Fetcher=typeof fetch;
export const createYoutubeVideoSearch=(fetcher:Fetcher=fetch)=>{
  let current:AbortController|undefined;
  return async(raw:unknown):Promise<YoutubeVideoPreview[]>=>{
    if(typeof raw!=='string'||raw.trim().length<2||raw.length>160)return [];
    current?.abort();
    const controller=new AbortController();current=controller;
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(7500)]);
    const get=async(url:string):Promise<Response>=>{
      if(systemEgressAuthority.authorize({egressClass:'youtube-public-preview',destination:url}).decision!=='allow')throw new Error('YOUTUBE_PREVIEW_DESTINATION_DENIED');
      return fetcher(url,{signal,redirect:'error',credentials:'omit',headers:{'Accept-Language':'vi,en;q=0.8'}});
    };
    try{
      const url=new URL('https://www.youtube.com/results');url.searchParams.set('search_query',raw.trim());
      const response=await get(url.href);
      const videos=parseYoutubeSearch((await bytes(response,MAX_HTML)).toString('utf8'));
      return await Promise.all(videos.map(async video=>{
        try{
          const image=await get('https://i.ytimg.com/vi/'+video.id+'/mqdefault.jpg');
          if(image.headers.get('content-type')?.split(';')[0]!=='image/jpeg'){await image.body?.cancel();return video;}
          const data=await bytes(image,MAX_IMAGE);
          if(data[0]!==255||data[1]!==216||data[2]!==255)return video;
          return {...video,thumbnail:'data:image/jpeg;base64,'+data.toString('base64')};
        }catch{return video;}
      }));
    }catch{return [];}
    finally{if(current===controller)current=undefined;}
  };
};
export const searchYoutubeVideos=createYoutubeVideoSearch();
