import React,{useEffect,useRef,useState} from 'react';
import {useTranslation} from 'react-i18next';
import {ipcBridge} from '@/common';
import {isElectronDesktop} from '@/renderer/utils/platform';
import type {SystemSnapshot} from '@process/system/systemInfoTypes';

export type DisplaySystemMetrics={sampledAt:number;cpu:number;memoryPercent:number;totalMB:number;usedMB:number};
export function projectSystemMetrics(snapshot:SystemSnapshot|null):DisplaySystemMetrics|null {
  if(!snapshot?.live)return null;
  const {sampledAt,cpu,memory}=snapshot.live;
  if(!cpu||!memory||!Number.isFinite(sampledAt)||sampledAt<=0||sampledAt>8.64e15||![cpu.overallPercent,memory.usedPercent].every(v=>Number.isFinite(v)&&v>=0&&v<=100)||!Number.isFinite(memory.totalMB)||memory.totalMB<=0||!Number.isFinite(memory.usedMB)||memory.usedMB<0||memory.usedMB>memory.totalMB)return null;
  return {sampledAt,cpu:cpu.overallPercent,memoryPercent:memory.usedPercent,totalMB:memory.totalMB,usedMB:memory.usedMB};
}
/** Only the existing read-only host snapshot route; no model arguments, no automatic calls. */
export const SystemSnapshotBlock:React.FC=()=>{
  const {t}=useTranslation();
  const [state,setState]=useState<'idle'|'loading'|'error'|'ready'>('idle');
  const [metrics,setMetrics]=useState<DisplaySystemMetrics|null>(null);
  const active=useRef(true);
  const pending=useRef(false);
  useEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);
  const available=isElectronDesktop();
  const read=async():Promise<void>=>{
    if(!available||pending.current)return;
    pending.current=true;setMetrics(null);setState('loading');
    try {
      const next=projectSystemMetrics(await ipcBridge.systemInfo.getSnapshot.invoke());
      if(active.current){setMetrics(next);setState(next?'ready':'error');}
    }catch{if(active.current)setState('error');}
    finally{pending.current=false;}
  };
  return <section className='tomni-interactive' data-testid='rich-ui-system-snapshot'>
    <p>{t('messages.systemWidgetLocal',{defaultValue:'CPU và RAM trên máy này. Chỉ đọc khi bạn bấm nút; kết quả không được gửi cho AI.'})}</p>
    <button type='button' disabled={!available||state==='loading'} onClick={()=>void read()}>{state==='loading'?t('messages.systemWidgetLoading',{defaultValue:'Đang đọc…'}):t('messages.systemWidgetRead',{defaultValue:'Đọc thông số máy'})}</button>
    {!available&&<p>{t('messages.systemWidgetDesktop',{defaultValue:'Chỉ khả dụng trên ứng dụng desktop.'})}</p>}
    {state==='error'&&<p role='status'>{t('messages.systemWidgetUnavailable',{defaultValue:'Chưa đọc được thông số máy.'})}</p>}
    {state==='ready'&&metrics&&<div aria-live='polite'>
      <small>{t('messages.systemWidgetSample',{defaultValue:'Thời điểm lấy mẫu'})}: {new Date(metrics.sampledAt).toLocaleString()}</small>
      <dl className='tomni-interactive-results'>
        <div><dt>CPU</dt><dd>{metrics.cpu.toFixed(1)}%</dd></div>
        <div><dt>RAM</dt><dd>{metrics.memoryPercent.toFixed(1)}%</dd></div>
        <div><dt>{t('messages.systemWidgetMemory',{defaultValue:'RAM đã dùng / tổng'})}</dt><dd>{(metrics.usedMB/1024).toFixed(2)} / {(metrics.totalMB/1024).toFixed(2)} GiB</dd></div>
      </dl>
    </div>}
  </section>;
};
