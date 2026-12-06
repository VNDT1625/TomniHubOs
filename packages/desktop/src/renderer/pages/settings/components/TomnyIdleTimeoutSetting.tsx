import React,{useEffect,useRef,useState} from 'react';
import {useTranslation} from 'react-i18next';
import {configService} from '@/common/config/configService';
import {TOMNY_IDLE_TIMEOUT_KEY as KEY,isTomnyIdleSeconds,DEFAULT_TOMNY_IDLE_SECONDS} from '@/common/config/tomnyIdleTimeout';

export default function TomnyIdleTimeoutSetting(){
 const {i18n}=useTranslation();
 const vi=i18n?.language?.startsWith('vi');
 const tr=(en:string,vn:string)=>vi?vn:en;
 const [value,setValue]=useState(String(DEFAULT_TOMNY_IDLE_SECONDS));
 const [confirmed,setConfirmed]=useState<number>();
 const [error,setError]=useState(false);
 const [busy,setBusy]=useState(true);
 const lock=useRef(false);
 const mounted=useRef(false);
 const read=async()=>{
  const saved=await configService.refresh(KEY);
  const actual=isTomnyIdleSeconds(saved)?saved:DEFAULT_TOMNY_IDLE_SECONDS;
  if(mounted.current){setConfirmed(actual);setValue(String(actual));}
  return actual;
 };
 const reload=async()=>{
  if(lock.current)return;
  lock.current=true;setBusy(true);setError(false);
  try{await configService.whenReady();await read();}
  catch{if(mounted.current){setConfirmed(undefined);setError(true);}}
  finally{lock.current=false;if(mounted.current)setBusy(false);}
 };
 useEffect(()=>{mounted.current=true;void reload();return()=>{mounted.current=false;};},[]);
 const save=async()=>{
  const next=Number(value);
  if(lock.current||confirmed===undefined||!isTomnyIdleSeconds(next))return;
  lock.current=true;setBusy(true);setError(false);
  try{
    await configService.set(KEY,next);
    if(await read()!==next)throw Error('IDLE_TIMEOUT_READBACK_MISMATCH');
  }catch{
    try{await read();}catch{configService.setLocal(KEY,confirmed);if(mounted.current)setConfirmed(undefined);}
    if(mounted.current)setError(true);
  }finally{lock.current=false;if(mounted.current)setBusy(false);}
 };
 return <section className='settings-preference-row' data-testid='tomny-idle-timeout'>
  <div>
   <label htmlFor='tomny-idle-seconds' className='text-13px text-t-primary'>{tr('Tomny Agent inactivity timeout','Thời gian chờ hoạt động của Tomny Agent')}</label>
   <p className='text-12px text-t-tertiary'>{tr('Stops a Tomny CLI turn after this many seconds without activity. Applies to future turns only; other agents are unchanged. Default: 90 seconds.','Dừng lượt Tomny CLI khi không có hoạt động trong số giây này. Chỉ áp dụng lượt mới, không thay đổi agent khác. Mặc định 90 giây.')}</p>
   {error&&<p role='alert'>{tr('Could not verify setting. Refresh and try again.','Không xác minh được cài đặt. Làm mới và thử lại.')}</p>}
  </div>
  <div className='flex items-center gap-6px'>
   <input id='tomny-idle-seconds' type='number' min={30} max={600} step={1} value={value} disabled={busy||confirmed===undefined} onChange={e=>setValue(e.target.value)} className='w-88px rounded border border-solid border-[var(--color-border-2)] bg-[var(--color-bg-2)] p-6px'/>
   <span>s</span>
   <button type='button' disabled={busy||confirmed===undefined||!isTomnyIdleSeconds(Number(value))||Number(value)===confirmed} onClick={()=>void save()}>{tr('Save','Lưu')}</button>
   <button type='button' disabled={busy} onClick={()=>void reload()}>{tr('Refresh','Làm mới')}</button>
  </div>
 </section>;
}
