/** Shared frame timing for the two scene renderers. Physics never advances beyond the timeline. */
export const SCENE_FIXED_STEP = 1 / 60;
export const SCENE_CAPTURE_LIMIT = 240;
export const SCENE_CAPTURE_FPS = 12;
export const sceneStepAt = (time:number):number => Math.max(0,Math.floor(Math.max(0,time)*60+1e-7));
export function advanceSceneSteps(current:number,time:number,step:(at:number)=>void,maxSteps=3600):number {
 const target=sceneStepAt(time);
 const end=Math.min(target,current+maxSteps);
 for(let i=current+1;i<=end;i++) step(i*SCENE_FIXED_STEP);
 return Math.max(current,end);
}
export type SceneCaptureSample={frameIndex:number;progress:number;time:number;durationSec:number};
/** Allocate a bounded capture budget across unequal frame durations. Total playback duration is preserved. */
export function planSceneCapture(durations:readonly number[],fps=SCENE_CAPTURE_FPS,limit=SCENE_CAPTURE_LIMIT):SceneCaptureSample[] {
 if(!durations.length||durations.some(d=>!Number.isFinite(d)||d<=0)||!Number.isFinite(fps)||fps<=0||!Number.isInteger(limit)||limit<durations.length||limit>SCENE_CAPTURE_LIMIT)return [];
 const total=durations.reduce((a,b)=>a+b,0);
 if(!Number.isFinite(total))return [];
 const count=Math.min(limit,Math.max(durations.length,Math.ceil(total*fps)));
 const remaining=count-durations.length;
 let offset=0, allocated=0;
 return durations.flatMap((duration,frameIndex)=>{
  const nextOffset=offset+duration;
  const nextAllocated=frameIndex===durations.length-1?remaining:Math.floor(nextOffset/total*remaining+1e-8);
  const n=1+nextAllocated-allocated;
  const samples=Array.from({length:n},(_,i)=>{
   const progress=n===1?1:i/(n-1);
   return {frameIndex,progress,time:offset+progress*duration,durationSec:duration/n};
  });
  offset=nextOffset;allocated=nextAllocated;
  return samples;
 });
}
