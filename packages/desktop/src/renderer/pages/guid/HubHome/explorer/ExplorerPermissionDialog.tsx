import { Button, Modal } from '@arco-design/web-react';
import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ExplorerPermissions, ExplorerResult } from '@/common/types/platform/explorer';

export function ExplorerPermissionDialog({ visible, onClose, onChanged }: {
  visible: boolean; onClose: () => void; onChanged: (revoked: boolean) => void;
}) {
  const { t } = useTranslation();
  const key = (name: string) => t('guid.hubHome.explorer.' + name);
  const [data, setData] = useState<ExplorerPermissions>({ grants: [], blocked: [] });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const reload = useCallback(async () => {
    const result = await window.electronAPI?.explorer?.permissions?.();
        if (!result) throw new Error('UNAVAILABLE');
    if (result.ok === false) throw new Error(result.code);
    setData(result.data);
  }, []);
  useEffect(() => {
    if (!visible) return;
    setError('');
    setBusy(true);
    void reload().catch(error => setError(String(error.message))).finally(() => setBusy(false));
  }, [visible, reload]);
  const change = async (run: () => Promise<ExplorerResult<null>> | undefined, revoked: boolean) => {
    setBusy(true);
    setError('');
    try {
      const result = await run();
            if (!result) throw new Error('UNAVAILABLE');
      if (result.ok === false) {
        if (result.code === 'CANCELLED') return;
        throw new Error(result.code);
      }
      onChanged(revoked);
      await reload();
    } catch (error) { setError(error instanceof Error ? error.message : 'IO_ERROR'); }
    finally { setBusy(false); }
  };
  return <Modal visible={visible} title={key('permissionsTitle')} onCancel={onClose} footer={null}
    maskClosable={!busy} closable={!busy} style={{ width: 620, maxWidth: '95vw' }}>
    <div className='flex flex-col gap-12px' style={{ maxHeight: '65vh', overflowY: 'auto' }}>
      <p>{key('permissionsDescription')}</p>
      <div className='text-xs'>{key('permissionsRevokeHint')}</div>
      {error && <div role='alert'>{key('permissionFailed')}: {error}</div>}
      {busy && <div role='status'>{key('loading')}</div>}
            <strong>{key('grantedFolders')}</strong>
      {data.grants.map(root => <div key={root} className='flex items-center gap-8px border-b pb-8px'>
        <span style={{ flex: 1, overflowWrap: 'anywhere' }}>{root}</span>
        <Button status='danger' disabled={busy} onClick={() => void change(
          () => window.electronAPI?.explorer?.revokePermission?.({ root }), true)}>
          {key('revokePermission')}
        </Button>
      </div>)}
      {!data.grants.length && !busy && <div>{key('noPermissions')}</div>}
      <strong>{key('blockedPaths')}</strong>
      {data.blocked.map(root => <div key={root} className='flex items-center gap-8px'>
        <span style={{ flex: 1, overflowWrap: 'anywhere' }}>{root}</span>
        <Button disabled={busy} onClick={() => void change(() => window.electronAPI?.explorer?.unblockPath?.({ root }), false)}>
          {key('unblock')}
        </Button>
      </div>)}
      {!data.blocked.length && !busy && <div>{key('noBlockedPaths')}</div>}
    </div>
  </Modal>;
}
