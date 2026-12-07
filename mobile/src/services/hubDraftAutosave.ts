// One writer per scope, retaining the newest pending value while a save is in flight.
export function createDraftAutosave(write:(scope:string,value:string)=>Promise<void>){
  const entries=new Map<string,{latest?:string;running?:Promise<void>}>();
  function save(scope:string,value:string):Promise<void>{
    if(!scope)return Promise.reject(Error('Sign in first'));
    let e=entries.get(scope);
    if(!e){e={};entries.set(scope,e);}
    e.latest=value;
    if(!e.running){
      const entry=e;
      entry.running=(async()=>{
        while(entry.latest!==undefined){
          const current=entry.latest;entry.latest=undefined;
          try{await write(scope,current);}
          catch(error){if(entry.latest===undefined)throw error;}
        }
      })().finally(()=>{entry.running=undefined;if(entry.latest===undefined)entries.delete(scope);});
    }
        return e.running!;
  }
  async function flush(scope:string){while(entries.get(scope)?.running)await entries.get(scope)!.running;}
  return {save,flush};
}
