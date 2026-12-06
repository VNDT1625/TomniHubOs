export type SceneVideoHeight=720|1080|1440;
export type SceneVideoFps=30|60;
export type SceneVideoSettings={height:SceneVideoHeight;fps:SceneVideoFps;durationSec:number};
export function parseSceneVideoSettings(value:unknown){
 if(!value||typeof value!=='object')return null;
 const {height,fps,durationSec}=value as Partial<SceneVideoSettings>;
 if(!(height===720||height===1080||height===1440)||!(fps===30||fps===60)||typeof durationSec!=='number'||!Number.isFinite(durationSec)||durationSec<1||durationSec>60)return null;
 return {width:height*16/9,height,fps,durationSec,frameCount:Math.ceil(durationSec*fps)};
}
export type SceneVideoPlan=NonNullable<ReturnType<typeof parseSceneVideoSettings>>;
export function sceneVideoFrameTime(index:number,settings:SceneVideoPlan){return Math.min(settings.durationSec,index/settings.fps);}
