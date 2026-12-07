import React, {useEffect,useRef,useState} from 'react';
import {Button} from '@arco-design/web-react';
import {useTranslation} from 'react-i18next';
import {ipcBridge} from '@/common';
import type {DecisionModelStatus} from '@/common/config/decisionModel';
import type {LocalModelLibraryAction} from '@/common/config/localModelLibrary';

export default function DecisionModelSettings(): React.JSX.Element {
  const {i18n} = useTranslation();
  const vi = i18n?.language?.startsWith('vi');
  const t = (en:string,vn:string) => vi ? vn : en;
  const [status,setStatus] = useState<DecisionModelStatus>();
  const [busy,setBusy] = useState(false);
  const lock = useRef(false);
  const [error,setError] = useState(false);
  async function run(action:LocalModelLibraryAction) {
    if (lock.current) return;
    lock.current=true;setBusy(true);setError(false);
    try {
      const result = await ipcBridge.systemSettings.localModelLibrary.invoke(action);
      if (!result.decision) throw Error('DECISION_MODEL_STATUS_MISSING');
      setStatus(result.decision);
    } catch { setError(true); }
    finally {lock.current=false;setBusy(false);}
  }
  useEffect(()=>{void run({action:'get'});},[]);
  useEffect(()=>{
    if (!status?.installing) return;
    const timer=setInterval(()=>{void run({action:'get'});},3000);
    return ()=>clearInterval(timer);
  },[status?.installing]);
  return <section className='flex flex-col gap-8px' aria-label={t('Decision model','Mô hình quyết định')}>
    <label className='flex flex-col gap-6px text-13px text-t-primary'>
      {t('Decision model','Mô hình quyết định')}
      <select className='w-full rounded border border-solid border-[var(--color-border-2)] px-8px py-6px text-13px' style={{backgroundColor:'var(--color-bg-2)',color:'var(--color-text-1)'}}
        value={status?.selected ?? 'none'} disabled={!status || busy} onChange={e=>void run({action:'decisionSelect',model:e.target.value==='laya'?'laya':'none'})}>
        <option value='none'>{t('None — no automatic decision model','Không dùng model quyết định tự động')}</option>
        {status?.installed && <option value='laya'>Laya (Local)</option>}
      </select>
    </label>
    <p className='m-0 text-12px text-t-secondary'>{t('Used for optional planning and capability suggestions, not security permissions. Local inference may use additional RAM.','Dùng để gợi ý kế hoạch và năng lực tự động, không thay đổi quyền bảo mật. Chạy model cục bộ có thể tốn thêm RAM.')}</p>
    {status?.installing && <span role='status'>{t('Installing Laya…','Đang cài Laya…')}</span>}
    {status?.installFailed && <span role='alert'>{t('Laya installation failed.','Cài Laya thất bại.')}</span>}
    {status?.installed && <span className='text-12px text-t-secondary'>{status.running?t('Laya ready','Laya sẵn sàng'):t('Laya installed; starts on use','Đã cài Laya; khởi chạy khi dùng')}</span>}
    {error && <p role='alert'>{t('Cannot verify decision model.','Không xác minh được model quyết định.')}</p>}
    <div className='flex gap-8px flex-wrap'>
      {status && !status.installed && <Button disabled={busy || status.installing} onClick={()=>void run({action:'decisionInstall'})}>{t('Install Laya','Tải và cài Laya')}</Button>}
      <Button disabled={busy} onClick={()=>void run({action:'get'})}>{t('Refresh','Làm mới')}</Button>
    </div>
  </section>;
}
