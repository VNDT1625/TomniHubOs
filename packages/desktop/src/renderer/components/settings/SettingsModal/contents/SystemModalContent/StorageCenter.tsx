import { ipcBridge } from '@/common';
import type {
  StorageCenterCategoryId,
  StorageCenterCleanupPreview,
  StorageCenterPolicy,
    StorageCenterSummary,
  StorageAnalysisReport,
    StorageNativePage,
  StorageDiskReport,
  StorageAppMeasurement,
  StorageActionResult,
} from '@/common/types/platform/storageCenter';
import SectionCard from '@/renderer/pages/settings/ResourceSettings/components/SectionCard';
import { Alert, Button, Divider, Message, Modal, Spin, Switch } from '@arco-design/web-react';
import { Data, Delete, Refresh } from '@icon-park/react';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

const bytes = (value: number): string => {
  if (value < 1024) return `${value} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  const index = Math.min(Math.floor(Math.log(value) / Math.log(1024)) - 1, units.length - 1);
  return `${(value / 1024 ** (index + 1)).toFixed(value >= 1024 ** (index + 2) ? 1 : 0)} ${units[index]}`;
};

const categoryLabel = (category: StorageCenterCategoryId, t: (key: string) => string): string =>
  t(`storage.category.${category}`);

type StorageCenterProps = { isDesktop: boolean };

const StorageCenter: React.FC<StorageCenterProps> = ({ isDesktop }) => {
  const { t, i18n } = useTranslation();
  const [summary, setSummary] = useState<StorageCenterSummary>();
  const [policy, setPolicy] = useState<StorageCenterPolicy>();
  const [preview, setPreview] = useState<StorageCenterCleanupPreview>();
  const [loading, setLoading] = useState(false);
  const [cleaning, setCleaning] = useState(false);
    const [error, setError] = useState<string>();
  const [appQuery, setAppQuery] = useState('');
  const [appPage, setAppPage] = useState(0);
    const [appsExpanded, setAppsExpanded] = useState(false);
  const [report, setReport] = useState<StorageAnalysisReport | null>(null);
    const [analyzing, setAnalyzing] = useState(false);
  const [nativeBusy, setNativeBusy] = useState(false);
  const [diskReport, setDiskReport] = useState<StorageDiskReport | null>(null);
  const [measurements, setMeasurements] = useState<Record<string, StorageAppMeasurement>>({});
  const [actionResult, setActionResult] = useState<StorageActionResult | null>(null);
  const [analysisView, setAnalysisView] = useState<'categories' | 'folders' | 'large' | 'duplicates'>('categories');
  const vi = i18n?.language?.toLowerCase().startsWith('vi') ?? false;
  const label = (key: string, en: string, vn: string) => t('storage.' + key, { defaultValue: vi ? vn : en });
  const matchedApps = useMemo(() => summary?.host?.apps?.filter(item =>
    (item.name + ' ' + item.publisher).toLowerCase().includes(appQuery.toLowerCase())) ?? [], [summary, appQuery]);
    const [modal, modalContextHolder] = Modal.useModal();
  const analyze = async () => {
    setAnalyzing(true);
    try {
      const result = await ipcBridge.storageCenter.analyzeFolder.invoke();
      if (result) setReport(result);
    } catch { Message.error(label('analysisError', 'Analysis failed', 'Không thể phân tích')); }
    finally { setAnalyzing(false); }
  };
  const nativePage = async (page: StorageNativePage) => {
    try {
      if (!(await ipcBridge.storageCenter.openNativePage.invoke({ page }))) Message.error(label('nativeUnavailable', 'Windows settings unavailable', 'Không thể mở cài đặt Windows'));
    } catch { Message.error(label('nativeUnavailable', 'Windows settings unavailable', 'Không thể mở cài đặt Windows')); }
  };
  const analysisTabs = [
    ['categories', label('analysisCategories','Categories','Loại dữ liệu')],
    ['folders', label('analysisFolders','Folders','Thư mục')],
    ['large', label('analysisLarge','Largest files','Tệp lớn')],
    ['duplicates', label('analysisDuplicates','Duplicates','Trùng lặp')],
  ] as const;
  const typeLabels: Record<string,string> = vi
    ? {documents:'Tài liệu',images:'Hình ảnh',video:'Video',audio:'Âm thanh',archives:'Tệp nén',development:'Lập trình & AI',applications:'Ứng dụng',system:'Hệ thống',temporary:'Tệp tạm',other:'Khác'}
    : {documents:'Documents',images:'Images',video:'Video',audio:'Audio',archives:'Archives',development:'Development & AI',applications:'Applications',system:'System',temporary:'Temporary files',other:'Other'};

  const load = useCallback(async () => {
    if (!isDesktop) return;
    setLoading(true);
    setError(undefined);
    try {
      const [nextSummary, nextPolicy, nextPreview] = await Promise.all([
        ipcBridge.storageCenter.getSummary.invoke(),
        ipcBridge.storageCenter.getPolicy.invoke(),
        ipcBridge.storageCenter.previewCleanup.invoke(),
      ]);
      setSummary(nextSummary);
      setPolicy(nextPolicy);
      setPreview(nextPreview);
    } catch {
      setError(t('storage.errorLoad'));
    } finally {
      setLoading(false);
    }
  }, [isDesktop, t]);

  useEffect(() => {
    void load();
  }, [load]);

    const nativeAction = async (run:()=>Promise<StorageActionResult>) => {
    setNativeBusy(true); setActionResult(null);
    try { const result=await run(); setActionResult(result); await load(); }
    catch { setActionResult({state:'failed'}); }
    finally { setNativeBusy(false); }
  };
  const scanDisk = async (mount:string) => {
    setNativeBusy(true); setDiskReport(null);
    try { setDiskReport(await ipcBridge.storageCenter.analyzeDisk.invoke({mount})); }
    catch { Message.error(label('analysisError','Analysis failed','Không thể phân tích')); }
    finally { setNativeBusy(false); }
  };
  const measureApp = async (id:string) => {
    setNativeBusy(true);
    try {
      const measured=await ipcBridge.storageCenter.measureApp.invoke({id});
      if(measured) setMeasurements(previous=>({...previous,[id]:measured}));
      else Message.info(label('measureUnavailable','Measurement cancelled or unavailable','Đã hủy hoặc không đo được'));
    } catch { Message.error(label('analysisError','Analysis failed','Không thể phân tích')); }
    finally { setNativeBusy(false); }
  };
  const updateAutomaticCleanup = useCallback(
    async (automaticCleanup: boolean) => {
      if (!policy) return;
      const nextPolicy = { ...policy, automaticCleanup };
      setPolicy(nextPolicy);
      try {
        setPolicy(await ipcBridge.storageCenter.updatePolicy.invoke({ policy: nextPolicy }));
      } catch {
        setPolicy(policy);
        Message.error(t('storage.errorPolicy'));
      }
    },
    [policy, t]
  );

  const reviewCleanup = useCallback(() => {
    if (!preview || preview.reclaimableBytes === 0) return;
    modal.confirm({
      title: t('storage.cleanupConfirmTitle'),
      content: t('storage.cleanupConfirmDescription', {
        bytes: bytes(preview.reclaimableBytes),
        count: preview.candidates.length,
      }),
      okText: t('storage.cleanupAction'),
      onOk: async () => {
        setCleaning(true);
        try {
          const result = await ipcBridge.storageCenter.runCleanup.invoke({ planId: preview.planId });
          Message.success(
            t('storage.cleanupSuccess', { bytes: bytes(result.reclaimedBytes), count: result.removedFiles })
          );
          await load();
        } catch {
          Message.error(t('storage.cleanupError'));
        } finally {
          setCleaning(false);
        }
      },
    });
  }, [load, modal, preview, t]);

  const categoryRows = useMemo(
    () =>
      summary?.categories.map((category) => ({
        ...category,
        label: categoryLabel(category.category, t),
      })) ?? [],
    [summary, t]
  );

  if (!isDesktop) return null;

  return (
    <SectionCard
      icon={<Data theme='outline' size={18} />}
      title={t('storage.title')}
      subtitle={t('storage.description')}
      extra={
        <Button
          type='text'
          size='mini'
          icon={<Refresh theme='outline' size={15} />}
          loading={loading}
          onClick={() => void load()}
        >
          {t('storage.refresh')}
        </Button>
      }
    >
      {modalContextHolder}
      {error && <Alert type='error' content={error} className='mb-12px' />}
      {loading && !summary ? (
        <div className='py-20px flex-center'>
          <Spin />
        </div>
      ) : (
        <div className='flex flex-col gap-12px'>
          <div className='flex items-center justify-between gap-12px'>
            <div>
              <div className='text-22px font-600 text-t-primary'>{bytes(summary?.totalBytes ?? 0)}</div>
              <div className='text-12px text-t-tertiary'>{t('storage.managedUsage')}</div>
            </div>
            <div className='flex items-center gap-8px'>
              <span className='text-12px text-t-secondary'>{t('storage.autoCleanup')}</span>
              <Switch
                checked={policy?.automaticCleanup ?? false}
                disabled={!policy}
                onChange={updateAutomaticCleanup}
              />
            </div>
          </div>

                    {summary?.host && (
            <div className='flex flex-col gap-12px'>
              <Divider className='my-2px' />
              <div className='text-14px font-600'>{label('hostDisks', 'Windows storage', 'Dung lượng Windows')}</div>
              {summary.host.disks === null ? <div className='text-12px text-t-tertiary'>{label('hostUnavailable', 'Unavailable', 'Không khả dụng')}</div> :
                summary.host.disks.map(disk => (
                  <div key={disk.mount} className='flex flex-col gap-4px'>
                    <div className='flex justify-between gap-8px text-13px'>
                      <span>{disk.mount}</span><span>{bytes(disk.totalBytes - disk.freeBytes)} / {bytes(disk.totalBytes)}</span>
                    </div>
                    <div role='progressbar' aria-label={disk.mount} aria-valuemin={0} aria-valuemax={100}
                      aria-valuenow={Math.round(100 * (disk.totalBytes - disk.freeBytes) / disk.totalBytes)}
                      style={{ height: 6, background: 'var(--color-fill-2)', borderRadius: 4, overflow: 'hidden' }}>
                      <div style={{ width: (100 * (disk.totalBytes - disk.freeBytes) / disk.totalBytes) + '%', height: '100%', background: 'rgb(var(--primary-6))' }} />
                    </div>
                                        <span className='text-12px text-t-tertiary'>{label('hostFree', 'Free', 'Còn trống')}: {bytes(disk.freeBytes)}</span>
                    <div className='flex flex-wrap gap-6px'>
                      <Button size='mini' disabled={nativeBusy || analyzing} onClick={()=>void scanDisk(disk.mount)}>{label('scanDisk','Analyze disk','Phân tích ổ đĩa')}</Button>
                      <Button size='mini' status='danger' disabled={nativeBusy || analyzing} onClick={()=>void nativeAction(()=>ipcBridge.storageCenter.emptyRecycleBin.invoke({mount:disk.mount}))}>{label('emptyRecycle','Empty Recycle Bin','Dọn sạch thùng rác')}</Button>
                    </div>
                    {diskReport?.mount===disk.mount && <div className='flex flex-col gap-4px text-12px'>
                      <div>{label('scannedBytes','Scanned logical file size','Kích thước tệp đã quét')}: {bytes(diskReport.scannedBytes)} · {diskReport.partial?label('analysisPartial','Partial scan','Quét chưa đầy đủ'):label('analysisDone','Scan complete','Đã quét xong')}</div>
                      <div>{label('diskGap','Difference from reported used space (not a measured category)','Chênh lệch so với dung lượng đã dùng (không phải loại dữ liệu đã đo)')}: {diskReport.unclassifiedBytes===null?'—':bytes(diskReport.unclassifiedBytes)}</div>
                      {diskReport.categories.map(c=><div key={c.category} className='flex justify-between'><span>{typeLabels[c.category]}</span><span>{bytes(c.bytes)}</span></div>)}
                    </div>}
                  </div>
                ))}
                            <div className='flex flex-wrap gap-8px'>
                <Button size='small' onClick={() => void nativePage('apps')}>{label('manageApps','Manage/uninstall apps in Windows','Quản lý/gỡ ứng dụng trong Windows')}</Button>
                <Button size='small' onClick={() => void nativePage('storage')}>{label('nativeStorage','Windows Storage / Storage Sense','Dung lượng / Storage Sense Windows')}</Button>
                                <Button size='small' onClick={() => void nativePage('temporary')}>{label('nativeTemporary','Windows cleanup recommendations','Đề xuất dọn dẹp Windows')}</Button>
                <Button size='small' onClick={() => void nativePage('recycle')}>{label('nativeRecycle','Storage Sense / Recycle Bin policy','Storage Sense / Chính sách thùng rác')}</Button>
              </div>
                                          <Button size='small' disabled={nativeBusy || analyzing} onClick={()=>void nativeAction(()=>ipcBridge.storageCenter.cleanTemp.invoke())}>{label('cleanUserTemp','Move old user .tmp files to Recycle Bin','Chuyển tệp .tmp cũ của người dùng vào thùng rác')}</Button>
              {actionResult && <div role='status' className='text-12px'>
                {label('actionState.'+actionResult.state,actionResult.state,({completed:'Đã xử lý',cancelled:'Đã hủy',unsupported:'Không hỗ trợ',changed:'Dữ liệu đã thay đổi',failed:'Không thành công'})[actionResult.state])}
                {actionResult.affected!==undefined?' · '+actionResult.affected:''}{actionResult.bytes!==undefined?' · '+bytes(actionResult.bytes):''}
              </div>}
              {summary.host.recycleBin !== undefined && <div className='flex justify-between text-13px gap-8px'>
                <span>{label('recycleBin','Recycle Bin','Thùng rác')}</span>
                <span>{summary.host.recycleBin ? summary.host.recycleBin.items + ' · ' + (summary.host.recycleBin.bytes === null ? label('hostUnavailable','Unavailable','Không khả dụng') : bytes(summary.host.recycleBin.bytes)) : label('hostUnavailable','Unavailable','Không khả dụng')}</span>
              </div>}
              {Boolean(summary.history?.length) && (
                <details>
                  <summary className='cursor-pointer text-13px'>{label('storageHistory','Disk usage history','Lịch sử dung lượng')}</summary>
                  <div className='text-11px text-t-tertiary'>{label('historyNote','Samples when storage is viewed, at most hourly.','Lấy mẫu khi xem dung lượng, tối đa một lần mỗi giờ.')}</div>
                  {summary.history?.slice(-7).reverse().map(point => <div key={point.sampledAt} className='text-12px py-4px'>
                    {new Date(point.sampledAt).toLocaleString()} · {point.disks.map(d => d.mount + ' ' + bytes(d.freeBytes) + ' ' + label('hostFree','free','trống')).join(' · ')}
                  </div>)}
                </details>
              )}
              <Divider className='my-2px' />
              <div className='flex justify-between items-center gap-8px'>
                <div className='text-14px font-600'>{label('analysisTitle','Folder analysis','Phân tích thư mục')}</div>
                <Button size='small' loading={analyzing} onClick={() => void analyze()}>{label('chooseFolder','Choose folder','Chọn thư mục')}</Button>
              </div>
              <div className='text-12px text-t-tertiary'>{label('analysisNotice','On-demand scan of a selected folder only. Sizes are logical file bytes, not allocated disk blocks. No files are removed.','Chỉ quét thư mục được chọn. Dung lượng là kích thước tệp, không phải khối đĩa thực tế. Không xóa tệp.')}</div>
              {report && <div className='flex flex-col gap-8px'>
                <div className='text-13px'>{bytes(report.bytes)} · {report.files} {label('analysisFiles','files','tệp')} · {report.partial ? label('analysisPartial','Partial scan','Quét chưa đầy đủ') : label('analysisDone','Scan complete','Đã quét xong')}</div>
                <div className='flex flex-wrap gap-6px'>{analysisTabs.map(([key,title]) => <Button key={key} size='mini' type={analysisView===key?'primary':'secondary'} onClick={() => setAnalysisView(key)}>{title}</Button>)}</div>
                {analysisView === 'categories' && report.categories.map(row => <div key={row.category} className='flex justify-between text-13px'><span>{typeLabels[row.category]}</span><span>{bytes(row.bytes)}</span></div>)}
                {(analysisView === 'folders' || analysisView === 'large') && (analysisView === 'folders' ? report.folders : report.largeFiles).map(row => <div key={row.name} className='flex justify-between gap-8px text-12px'><span className='truncate' title={row.name}>{row.name}</span><span className='whitespace-nowrap'>{bytes(row.bytes)}</span></div>)}
                {analysisView === 'duplicates' && <>
                  <div className='text-12px'>{label('duplicatePotential','Potential duplicate bytes','Dung lượng trùng lặp tiềm năng')}: {bytes(report.duplicatePotentialBytes)}{report.duplicatePartial ? ' · ' + label('analysisPartial','Partial scan','Quét chưa đầy đủ') : ''}</div>
                  {report.duplicateGroups.map((group,index) => <details key={index}><summary>{bytes(group.bytesEach)} × {group.files.length}</summary>{group.files.map(name => <div key={name} className='text-12px truncate' title={name}>{name}</div>)}</details>)}
                  <div className='text-11px text-t-tertiary'>{label('duplicateWarning','Review before removing duplicates; identical content may be needed by different apps.','Kiểm tra trước khi xóa; các ứng dụng khác nhau có thể cần bản sao giống nhau.')}</div>
                </>}
              </div>}
              <Divider className='my-2px' />
              <div className='flex justify-between items-center gap-8px'>
                <div className='text-14px font-600'>{label('hostApps', 'Installed apps', 'Ứng dụng đã cài')} ({summary.host.apps?.length ?? '—'})</div>
                <Button size='small' onClick={() => setAppsExpanded(value => !value)}>{appsExpanded ? label('hostCollapse', 'Collapse', 'Thu gọn') : label('hostExpand', 'View details', 'Xem chi tiết')}</Button>
              </div>
              <div className='text-12px text-t-tertiary'>{label('hostEstimate', 'Sizes are installer-reported estimates; some apps may be missing. Unknown is not zero.', 'Dung lượng do trình cài đặt ước tính; có thể thiếu ứng dụng. Không rõ không có nghĩa là 0.')}</div>
              {appsExpanded && (summary.host.apps === null ? <div>{label('hostUnavailable', 'Unavailable', 'Không khả dụng')}</div> : (
                <>
                  <input className='w-full' style={{ padding: 6, border: '1px solid var(--color-border)', borderRadius: 4, background: 'transparent' }}
                    aria-label={label('hostSearch', 'Search apps', 'Tìm ứng dụng')} placeholder={label('hostSearch', 'Search apps', 'Tìm ứng dụng')} value={appQuery}
                    onChange={event => { setAppQuery(event.target.value); setAppPage(0); }} />
                  {matchedApps.slice(appPage * 20, appPage * 20 + 20).map((item, index) => (
                    <div key={item.name + item.version + index} className='flex justify-between gap-12px'>
                      <div className='min-w-0'>
                        <div className='text-13px truncate' title={item.name}>{item.name}</div>
                                                <div className='text-11px text-t-tertiary truncate'>{item.kind === 'store' ? 'Microsoft Store / MSIX · ' : ''}{item.publisher} {item.version}</div>
                        {item.id && <div className='flex flex-wrap gap-4px mt-4px'>
                          {item.canMeasure && <Button size='mini' disabled={nativeBusy || analyzing} onClick={()=>void measureApp(item.id!)}>{label('measureApp','Measure install folder','Đo thư mục cài đặt')}</Button>}
                          {item.canUninstall && <Button size='mini' status='danger' disabled={nativeBusy || analyzing} onClick={()=>void nativeAction(()=>ipcBridge.storageCenter.uninstallApp.invoke({id:item.id!}))}>{label('uninstallApp','Uninstall','Gỡ cài đặt')}</Button>}
                          {!item.canUninstall && <Button size='mini' onClick={()=>void nativePage('apps')}>{label('manageInWindows','Manage in Windows','Quản lý trong Windows')}</Button>}
                        </div>}
                        {item.id && measurements[item.id] && <div className='text-11px'>{label('measuredInstall','Measured install folder','Thư mục cài đặt đã đo')}: {bytes(measurements[item.id].measuredBytes)}{measurements[item.id].partial?' · '+label('analysisPartial','Partial scan','Quét chưa đầy đủ'):''}
                          {measurements[item.id].userDataBytes !== undefined && <div>{label('measuredData','Package user data (includes cache)','Dữ liệu gói ứng dụng (gồm cache)')}: {measurements[item.id].userDataBytes===null?'—':bytes(measurements[item.id].userDataBytes!)}{measurements[item.id].userDataPartial?' · '+label('analysisPartial','Partial scan','Quét chưa đầy đủ'):''}</div>}
                        </div>}
                      </div>
                      <span className='text-13px whitespace-nowrap'>{item.estimatedBytes === null ? '—' : bytes(item.estimatedBytes)}</span>
                    </div>
                  ))}
                  <div className='flex items-center justify-between'>
                    <Button size='mini' disabled={appPage === 0} onClick={() => setAppPage(page => page - 1)}>{label('hostPrevious', 'Previous', 'Trước')}</Button>
                    <span>{Math.min(appPage + 1, Math.max(1, Math.ceil(matchedApps.length / 20)))} / {Math.max(1, Math.ceil(matchedApps.length / 20))}</span>
                    <Button size='mini' disabled={(appPage + 1) * 20 >= matchedApps.length} onClick={() => setAppPage(page => page + 1)}>{label('hostNext', 'Next', 'Sau')}</Button>
                  </div>
                </>
              ))}
              <Divider className='my-2px' />
            </div>
          )}
          <div className='flex flex-col divide-y divide-border-2'>
            {categoryRows.map((category) => (
              <div key={category.category} className='py-8px flex items-center justify-between gap-12px'>
                <div className='min-w-0'>
                  <div className='text-13px text-t-primary'>{category.label}</div>
                  <div className='text-11px text-t-tertiary'>
                    {category.files} · {t(`storage.state.${category.state}`)}
                  </div>
                </div>
                <span className='text-13px font-500 text-t-primary'>{bytes(category.bytes)}</span>
              </div>
            ))}
          </div>

          <Divider className='my-2px' />
          <div className='flex items-center justify-between gap-12px'>
            <div className='min-w-0'>
              <div className='text-13px text-t-primary'>{t('storage.previewTitle')}</div>
              <div className='text-12px text-t-tertiary'>
                {t('storage.previewDescription', {
                  bytes: bytes(preview?.reclaimableBytes ?? 0),
                  count: preview?.candidates.length ?? 0,
                })}
              </div>
            </div>
            <Button
              size='small'
              icon={<Delete theme='outline' size={15} />}
              loading={cleaning}
              disabled={!preview || preview.reclaimableBytes === 0}
              onClick={reviewCleanup}
            >
              {t('storage.reviewCleanup')}
            </Button>
          </div>
          <div className='text-11px text-t-tertiary'>{t('storage.protectionNotice')}</div>
        </div>
      )}
    </SectionCard>
  );
};

export default StorageCenter;
