/** Explicit user clicks are serialized, never automatically retried. */
export function createModelTestQueue(){
 let tail:Promise<unknown>=Promise.resolve();
 return {
  enqueue<T>(task:()=>Promise<T>):Promise<T>{
   const next=tail.then(task,task);
   tail=next.then(():undefined=>undefined,():undefined=>undefined);
   return next;
  }
 };
}
