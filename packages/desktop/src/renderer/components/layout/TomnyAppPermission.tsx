import React,{useEffect,useState,useRef} from 'react';
import type {AppPermissionRequest} from '@/common/security/appPermissionContract';

export default function TomnyAppPermission(){
 const [request,setRequest]=useState<AppPermissionRequest|null>(null);
 const [busy,setBusy]=useState(false);
 const lock=useRef(false);
 useEffect(()=>{
   const api=window.electronAPI?.appPermission;
   if(!api)return;
   let active=true,reading=false;
   const refresh=async()=>{
     if(reading)return;
     reading=true;
     try{const value=await api.pending();if(active)setRequest(value);}
     catch{if(active)setRequest(null);}
     finally{reading=false;}
   };
   void refresh();const timer=window.setInterval(():void=>{void refresh();},500);
   return()=>{active=false;clearInterval(timer);};
 },[]);
 if(!request)return null;
 const decide=async(e:React.MouseEvent,response:number)=>{
   if(!e.nativeEvent.isTrusted||lock.current||Date.now()>=request.expiresAt)return;
   lock.current=true;setBusy(true);
      try{if(await window.electronAPI?.appPermission?.decide({id:request.id,response}))setRequest(null);}
   catch{ /* Main remains authoritative; refresh the pending request. */ }
   finally{lock.current=false;setBusy(false);}
 };
 return <div className='fixed inset-0 flex items-center justify-center bg-black/50' style={{zIndex:2147483646}}>
  <section role='dialog' aria-modal='true' aria-label={request.title} className='w-480px max-w-90vw rounded-12px bg-[var(--color-bg-2)] text-t-primary p-20px shadow-xl'>
   <h2 className='text-18px font-semibold'>{request.title}</h2>
   <p className='mt-12px'>{request.message}</p>
   <p className='mt-10px whitespace-pre-wrap break-words text-t-secondary max-h-50vh overflow-auto'>{request.detail}</p>
   <div className='mt-18px flex flex-wrap gap-8px justify-end'>
    {request.buttons.map((label,i)=><button key={i} type='button' disabled={busy} className='rounded-6px border border-solid border-[var(--color-border-2)] px-12px py-8px' onClick={e=>void decide(e,i)}>{label}</button>)}
   </div>
  </section>
 </div>;
}
