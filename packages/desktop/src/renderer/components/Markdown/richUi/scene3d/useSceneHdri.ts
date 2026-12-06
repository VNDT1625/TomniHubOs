import {useEffect,useState} from 'react';
import {ipcBridge} from '@/common';
import {getHdriFile,type HdriProfile,type HdriResolution,type HdriResult,type HdriStatus} from '@/common/scene3d/hdriCatalog';

export type HdriViewState={key:string;phase:'off'|'loading'|'ready'|'error';loaded:number;total:number;result:HdriResult};
const off:HdriViewState={key:'',phase:'off',loaded:0,total:0,result:null};
export function useSceneHdri(profile:HdriProfile|null,resolution:HdriResolution,enabled:boolean,retry:number):HdriViewState{
 const file=enabled&&profile?getHdriFile(profile,resolution):null;
 const key=file?file.id+':'+retry:'';
 const [state,setState]=useState<HdriViewState>(off);
 useEffect(()=>{
  if(!file){setState(off);return;}
  if(!ipcBridge.sceneAsset?.hdriResolve||!ipcBridge.sceneAsset.hdriProgress||!ipcBridge.sceneAsset.hdriRelease){setState({...off,key,phase:'error',total:file.bytes});return;}
  let live=true,busy=false;
  const requestId=crypto.randomUUID();
  const channel=ipcBridge.sceneAsset;
  setState({key,phase:'loading',loaded:0,total:file.bytes,result:null});
  const timer=setInterval(()=>{
   if(!live||busy)return;busy=true;
   void channel.hdriProgress.invoke({requestId}).then((progress:HdriStatus|null)=>{
    if(live&&progress)setState(prev=>prev.key===key&&prev.phase==='loading'?{...prev,loaded:progress.loaded}:prev);
   }).catch(()=>{}).finally(()=>{busy=false;});
  },200);
  void channel.hdriResolve.invoke({requestId,profile:file.profile,resolution:file.resolution}).then(result=>{
   if(live)setState({key,phase:result?'ready':'error',loaded:result?file.bytes:0,total:file.bytes,result});
  }).catch(()=>{if(live)setState({key,phase:'error',loaded:0,total:file.bytes,result:null});}).finally(()=>clearInterval(timer));
  return ()=>{live=false;clearInterval(timer);void channel.hdriRelease.invoke({requestId}).catch(()=>{});};
 },[key]);
 return state.key===key?state:key?{key,phase:'loading',loaded:0,total:file!.bytes,result:null}:off;
}
