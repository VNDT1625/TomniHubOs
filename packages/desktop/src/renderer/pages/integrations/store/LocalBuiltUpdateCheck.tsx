/** Store S1: a read-only "check new version from GitHub" for a package made on this machine. Never installs. */
import { Button } from '@arco-design/web-react';
import React, { useEffect,useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { RepoStoreCheckResult } from '@/common/types/platform/repoStore';

const K = 'guid.hubHome.storeImport.';

export type LocalBuiltUpdateCheckProps = Readonly<{ packageId: string;autoCheck?:boolean;onUpdated?:()=>void }>;
let automaticChecks:Promise<void>=Promise.resolve();

export const LocalBuiltUpdateCheck: React.FC<LocalBuiltUpdateCheckProps> = ({ packageId,autoCheck=false,onUpdated }) => {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<RepoStoreCheckResult>();

  const check = async (): Promise<void> => {
    const api = window.electronAPI?.repoStore;
    if (!api) {
      setResult({ ok: false, error: 'FAILED' });
      return;
    }
    setBusy(true);
    try {
      setResult(await api.checkUpdate({ packageId }));
    } catch {
      setResult({ ok: false, error: 'FAILED' });
    } finally {
      setBusy(false);
    }
  };

    useEffect(()=>{
    if(!autoCheck)return;
    let live=true;
    setResult(undefined);
    automaticChecks=automaticChecks.catch(():void=>undefined).then(async():Promise<void>=>{
      if(!live)return;
      const api=window.electronAPI?.repoStore;
      if(!api)return;
      try{const value=await api.checkUpdate({packageId});if(live)setResult(value);}
      catch{if(live)setResult({ok:false,error:'FAILED'});}
    });
    return ()=>{live=false;};
  },[autoCheck,packageId]);

  const chromeId=/^com\.community\.chrome\.([a-p]{32})$/u.exec(packageId)?.[1];
  const installUpdate=async()=>{
    const api=window.electronAPI?.repoStore;
    if(!api||!chromeId||busy)return;
    setBusy(true);
    try{
      const installed=await api.import({requestId:crypto.randomUUID(),kind:'chrome-web-store',url:chromeId});
      if(installed.ok){setResult(undefined);onUpdated?.();}
      else setResult({ok:false,error:'FAILED'});
    }catch{setResult({ok:false,error:'FAILED'});}
    finally{setBusy(false);}
  };

  const message = (value: RepoStoreCheckResult): string => {
    if (value.ok === false) return t(K + 'checkUpdateFailed', { code: value.error });
    if (value.status === 'update-available') return t(K + 'checkUpdateAvailable');
    if (value.status === 'up-to-date') return t(K + 'checkUpdateCurrent');
    return t(K + 'checkUpdateUnknown');
  };

  return (
    <div className='hub-store-check' data-testid={`store-check-update-${packageId}`}>
      <Button
        size='small'
        loading={busy}
        onClick={(event) => {
          event.stopPropagation();
          void check();
        }}
      >
        {t(K + 'checkUpdate')}
      </Button>
            {chromeId&&result?.ok&&result.status==='update-available'&&<Button size='small' type='primary' loading={busy} onClick={event=>{event.stopPropagation();void installUpdate();}}>{t('guid.extensionCompatibility.updateNow')}</Button>}
      {result && (
        <span className='hub-store-check-result' role='status'>
          {message(result)}{result.ok&&result.latestVersion&&` (${result.installedVersion??''} → ${result.latestVersion})`}
        </span>
      )}
    </div>
  );
};
