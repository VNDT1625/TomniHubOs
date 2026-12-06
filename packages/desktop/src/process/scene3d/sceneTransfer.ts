/** Each caller has its own cancellation signal. A shared transfer is aborted
 * only when the last consumer leaves. Wait for the aborted last transfer's
 * cleanup before dropping its cache reference, preventing late disk writes. */
export type SceneTransfer<T>={controller:AbortController;consumers:number;promise:Promise<T>};
export const sceneAbortError=()=>new DOMException('Scene resource released','AbortError');
export function joinSceneTransfer<T>(state:SceneTransfer<T>,signal?:AbortSignal):Promise<T>{
 state.consumers++;
 return new Promise<T>((resolve,reject)=>{
  let done=false;
  const detach=()=>{if(done)return false;done=true;signal?.removeEventListener('abort',cancel);state.consumers--;return true;};
  const cancel=()=>{
   if(!detach())return;
   if(state.consumers===0){
    state.controller.abort();
    void state.promise.then(()=>reject(sceneAbortError()),()=>reject(sceneAbortError()));
   }else reject(sceneAbortError());
  };
  state.promise.then(value=>{if(detach())resolve(value);},error=>{if(detach())reject(error);});
  signal?.addEventListener('abort',cancel,{once:true});
  if(signal?.aborted)cancel();
 });
}
