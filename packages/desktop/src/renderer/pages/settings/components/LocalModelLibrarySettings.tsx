import React, {useEffect, useRef, useState} from 'react';
import {Button, Input, Switch} from '@arco-design/web-react';
import {useTranslation} from 'react-i18next';
import {ipcBridge} from '@/common';
import type {LocalModelLibrary, LocalModelLibraryAction} from '@/common/config/localModelLibrary';

export default function LocalModelLibrarySettings(): React.JSX.Element {
  const {i18n} = useTranslation();
  const vi = i18n?.language?.startsWith('vi');
  const t = (en:string,vn:string) => vi ? vn : en;
  const [library,setLibrary] = useState<LocalModelLibrary>();
  const [busy,setBusy] = useState(false);
  const lock = useRef(false);
  const [error,setError] = useState('');
  const [repo,setRepo] = useState('');
  const [revision,setRevision] = useState('');
  const [filename,setFilename] = useState('');
  const [sha256,setSha256] = useState('');
  const [bytes,setBytes] = useState('');
  const [names,setNames] = useState<Record<string,string>>({});
  async function run(action:LocalModelLibraryAction) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true); setError('');
    try { setLibrary(await ipcBridge.systemSettings.localModelLibrary.invoke(action)); }
    catch { setError(t('Operation failed. Check the model, storage or local engine and retry.', 'Thao tác thất bại. Kiểm tra model, ổ đĩa hoặc engine cục bộ rồi thử lại.')); }
    finally {lock.current = false; setBusy(false);}
  }
  useEffect(() => { void run({action:'get'}); }, []);
  return <section aria-label={t('Local AI model library','Thư viện mô hình Local AI')} className='flex flex-col gap-12px'>
    <div className='flex justify-between items-center gap-8px'>
      <span>{t('Enable optional Local AI library','Bật thư viện Local AI tùy chọn')}</span>
      <Switch aria-label={t('Enable Local AI','Bật Local AI')} checked={library?.enabled ?? false} disabled={!library || busy} onChange={enabled => void run({action:'enable',enabled})}/>
    </div>
    <p className='m-0 text-12px text-t-secondary'>{t('No downloads or new background engines when disabled. Initial format: GGUF. Register with your installed Ollama to expose a model to the local runtime.','Không tải model hoặc bật engine mới khi tắt. Định dạng ban đầu: GGUF. Đăng ký qua Ollama đã cài để model dùng được với runtime cục bộ.')}</p>
    {error && <p role='alert' className='text-t-primary'>{error}</p>}
    <div className='flex flex-wrap gap-8px'>
      <Button disabled={busy} onClick={()=>void run({action:'get'})}>{t('Refresh','Làm mới')}</Button>
      {busy && <Button onClick={()=>void ipcBridge.systemSettings.localModelLibrary.invoke({action:'cancel'}).catch((): undefined => undefined)}>{t('Cancel active operation','Hủy thao tác đang chạy')}</Button>}
    </div>
    {library?.enabled && <>
      <div className='flex flex-col gap-6px'>
        <span>{t('Download folder','Thư mục tải model')}</span>
        <span className='break-all text-12px text-t-secondary'>{library.folder || t('Not selected','Chưa chọn')}</span>
        <div className='flex flex-wrap gap-8px'>
          <Button disabled={busy} onClick={()=>void run({action:'chooseFolder'})}>{t('Choose folder','Chọn thư mục')}</Button>
          <Button disabled={busy} onClick={()=>void run({action:'import'})}>{t('Add GGUF file','Thêm file GGUF')}</Button>
        </div>
      </div>
            <label className='flex flex-col gap-6px text-13px text-t-primary'>
        {t('Default model for local text inference','Model mặc định khi chạy văn bản cục bộ')}
        <select className='w-full rounded border border-solid border-[var(--color-border-2)] px-8px py-6px' style={{backgroundColor:'var(--color-bg-2)',color:'var(--color-text-1)'}}
          value={library.defaultModel ?? ''} disabled={busy} onChange={e=>void run(e.target.value?{action:'selectLocal',modelId:e.target.value}:{action:'clearLocal'})}>
          <option value=''>{t('No preferred model (use local runtime selection)','Không đặt mặc định (chọn trong runtime cục bộ)')}</option>
          {library.defaultModel && !library.localSource?.models.some(model=>model.modelId===library.defaultModel) && <option value={library.defaultModel} disabled>{t('Saved model not connected','Model đã lưu chưa kết nối')} · {library.defaultModel}</option>}
          {library.localSource?.models.map(model=><option key={model.modelId} value={model.modelId}>{model.displayName}</option>)}
        </select>
      </label>
      <span className='text-12px text-t-secondary'>{t('Local engine status','Trạng thái engine cục bộ')}: {library.localSource?.status ?? 'not-ready'}</span>
      {library.models.map(model=><div key={model.id} className='flex flex-col gap-6px rounded border border-solid border-[var(--color-border-2)] p-8px'>
        <strong>{model.name}</strong>
        <span className='text-12px text-t-secondary break-all'>{model.file} · {(model.bytes/1048576).toFixed(1)} MiB</span>
        <span className='text-12px text-t-secondary'>{model.ollamaModel ? 'Ollama: '+model.ollamaModel : t('File registered; engine import required','Đã lưu file; cần nhập vào engine')}</span>
        <Input aria-label={t('New model name','Tên model mới')} value={names[model.id] ?? model.name} onChange={name=>setNames(old=>({...old,[model.id]:name}))} disabled={busy}/>
        <div className='flex flex-wrap gap-8px'>
          <Button disabled={busy || !(names[model.id]?.trim()) || names[model.id]===model.name} onClick={()=>void run({action:'rename',id:model.id,name:names[model.id]})}>{t('Rename','Đổi tên')}</Button>
          <Button disabled={busy} onClick={()=>void run({action:'publish',id:model.id})}>{t('Import into Ollama','Đưa vào Ollama')}</Button>
          <Button disabled={busy} onClick={()=>void run({action:'forget',id:model.id})}>{t('Forget (keep file)','Bỏ khỏi danh sách (giữ file)')}</Button>
        </div>
      </div>)}
      <strong>{t('Hugging Face verified download','Tải model Hugging Face có xác minh')}</strong>
      <p className='m-0 text-12px text-t-secondary'>{t('Public single-file GGUF only. Look up the repository or enter its immutable revision, exact size and SHA-256 manually. Review the license before downloading.','Hỗ trợ GGUF công khai một file. Tìm trong repo hoặc nhập thủ công commit, dung lượng chính xác và SHA-256. Xem giấy phép trước khi tải.')}</p>
            <label className='flex flex-col gap-6px'>Repo<Input value={repo} onChange={setRepo} placeholder='owner/model' disabled={busy}/></label>
      <Button disabled={busy || !repo.trim()} onClick={()=>void run({action:'lookup',repo:repo.trim()})}>{t('Find compatible files','Tìm file phù hợp')}</Button>
      {library.huggingFace?.repo === repo.trim() && <div className='flex flex-col gap-6px'>
        <span>{t('License','Giấy phép')}: {library.huggingFace.license ?? t('Unknown — check repository','Chưa rõ — xem repo')}</span>
        {library.huggingFace.files.length === 0 && <span>{t('No verified single-file GGUF found.','Không tìm thấy GGUF một file có mã xác minh.')}</span>}
        <label className='flex flex-col gap-6px'>{t('Choose a verified file','Chọn file đã xác minh')}
          <select aria-label={t('Verified Hugging Face file','File Hugging Face có xác minh')} className='w-full rounded border border-solid border-[var(--color-border-2)] px-8px py-6px' style={{backgroundColor:'var(--color-bg-2)',color:'var(--color-text-1)'}} value={filename} disabled={busy} onChange={e=>{
            const chosen=library.huggingFace?.files.find(file=>file.filename===e.target.value);
            if (!chosen) return;
            setRepo(chosen.repo);setRevision(chosen.revision);setFilename(chosen.filename);setSha256(chosen.sha256);setBytes(String(chosen.bytes));
          }}>
            <option value=''>{t('Select file','Chọn file')}</option>
            {library.huggingFace.files.map(file=><option key={file.filename} value={file.filename}>{file.filename} · {(file.bytes/1073741824).toFixed(2)} GiB</option>)}
          </select>
        </label>
      </div>}
      <label className='flex flex-col gap-6px'>Commit<Input value={revision} onChange={setRevision} placeholder='40 hex' disabled={busy}/></label>
      <label className='flex flex-col gap-6px'>{t('File name','Tên file')}<Input value={filename} onChange={setFilename} placeholder='model.gguf' disabled={busy}/></label>
      <label className='flex flex-col gap-6px'>SHA-256<Input value={sha256} onChange={setSha256} placeholder='64 hex' disabled={busy}/></label>
      <label className='flex flex-col gap-6px'>{t('File size (bytes)','Dung lượng (byte)')}<Input value={bytes} onChange={setBytes} disabled={busy}/></label>
      <Button type='primary' disabled={busy || !library.folder || !repo || !revision || !filename || !sha256 || !bytes} onClick={()=>void run({action:'download',request:{repo,revision,filename,sha256,bytes:Number(bytes)}})}>{t('Review and download','Xem lại và tải model')}</Button>
    </>}
  </section>;
}
