import React,{useEffect,useRef,useState} from 'react';
import {useTranslation} from 'react-i18next';
import {configService} from '@/common/config/configService';
import {DEFAULT_LOCAL_INFERENCE,LOCAL_INFERENCE_KEY,parseLocalInference,type LocalInference} from '@/common/config/localInference';
const toDraft=(v:LocalInference)=>({temperature:v.temperature?.toString()??'',topP:v.topP?.toString()??'',maxInputBytes:v.maxInputBytes?.toString()??'',maxContextTokens:v.maxContextTokens?.toString()??'',fallbackModel:v.fallbackModel??''});
const toNumber=(s:string)=>s.trim()===''?null:Number(s);
export default function LocalInferenceSettings(){
 const {i18n}=useTranslation();
 const vi=i18n?.language?.startsWith('vi');
 const tr=(en:string,vn:string)=>vi?vn:en;
 const [draft,setDraft]=useState(toDraft(DEFAULT_LOCAL_INFERENCE));
 const [confirmed,setConfirmed]=useState<LocalInference|null>(null);
 const [busy,setBusy]=useState(true);
 const [error,setError]=useState(false);
 const lock=useRef(false);
 const mounted=useRef(false);
 const read=async()=>{
  const raw=await configService.refresh(LOCAL_INFERENCE_KEY);
  const value=raw===undefined?DEFAULT_LOCAL_INFERENCE:parseLocalInference(raw);
  if(!value)throw Error('LOCAL_INFERENCE_CONFIG_INVALID');
  if(mounted.current){setConfirmed(value);setDraft(toDraft(value));}
  return value;
 };
 const load=async()=>{
  if(lock.current)return;
  lock.current=true;setBusy(true);setError(false);
  try{await configService.whenReady();await read();}
  catch{if(mounted.current){setConfirmed(null);setError(true);}}
  finally{lock.current=false;if(mounted.current)setBusy(false);}
 };
 useEffect(()=>{mounted.current=true;void load();return()=>{mounted.current=false;};},[]);
 const next=parseLocalInference({temperature:toNumber(draft.temperature),topP:toNumber(draft.topP),maxInputBytes:toNumber(draft.maxInputBytes),maxContextTokens:toNumber(draft.maxContextTokens),fallbackModel:draft.fallbackModel.trim()||null});
 const save=async()=>{
  if(lock.current||!next||!confirmed)return;
  lock.current=true;setBusy(true);setError(false);
  try{
   await configService.set(LOCAL_INFERENCE_KEY,next);
   if(JSON.stringify(await read())!==JSON.stringify(next))throw Error('LOCAL_INFERENCE_READBACK_MISMATCH');
  }catch{
   try{await read();}catch{configService.setLocal(LOCAL_INFERENCE_KEY,confirmed);if(mounted.current)setConfirmed(null);}
   if(mounted.current)setError(true);
  }finally{lock.current=false;if(mounted.current)setBusy(false);}
 };
 const fields=[
  {key:'temperature' as const,label:'Temperature',min:0,max:2,step:.05,description:tr('Randomness; blank uses engine default.','Độ ngẫu nhiên; để trống dùng mặc định engine.')},
  {key:'topP' as const,label:'Top-P',min:0,max:1,step:.05,description:tr('Sampling threshold; blank uses engine default.','Ngưỡng lấy mẫu; để trống dùng mặc định engine.')},
  {key:'maxInputBytes' as const,label:tr('Input size limit (bytes)','Giới hạn đầu vào (byte)'),min:1024,max:512000,step:1024,description:tr('Rejects oversized input before sending; does not alter the model token context.','Từ chối đầu vào quá lớn trước khi gửi; không thay đổi context token của model.')},
     {key:'maxContextTokens' as const,label:tr('Context input limit (tokens)','Giới hạn context đầu vào (token)'),min:128,max:262144,step:128,description:tr('Requires a compatible local engine tokenizer. Omits optional conversation context first; never truncates the current request.','Cần bộ đếm token của engine cục bộ tương thích. Bỏ ngữ cảnh tùy chọn trước, không cắt yêu cầu hiện tại.')},
   {key:'fallbackModel' as const,label:tr('Fallback local model ID','ID model dự phòng cục bộ'),description:tr('Only if the requested model is absent from the same local engine. No network or cloud fallback.','Chỉ dùng nếu model yêu cầu không có trong cùng engine cục bộ. Không chuyển cloud hoặc khi mất kết nối engine.')},
 ];
 return <div className='flex flex-col gap-12px' data-testid='local-inference-settings'>
  <p className='text-12px text-t-secondary'>{tr('Direct local OpenAI-compatible engine only. CLI and remote agents use their own settings.','Chỉ áp dụng engine cục bộ tương thích OpenAI chạy trực tiếp. Agent CLI và từ xa dùng cấu hình riêng.')}</p>
  {fields.map(f=><div key={f.key} className='settings-preference-row'>
   <div><label htmlFor={'local-inference-'+f.key} className='text-13px text-t-primary'>{f.label}</label><p className='text-12px text-t-tertiary'>{f.description}</p></div>
   <input id={'local-inference-'+f.key} type={f.key==='fallbackModel'?'text':'number'} min={f.min} max={f.max} step={f.step} maxLength={160}
    className='w-180px max-w-full rounded border border-solid border-[var(--color-border-2)] bg-[var(--color-bg-2)] p-6px'
    disabled={busy||!confirmed} value={draft[f.key]} placeholder={tr('Engine default','Mặc định')}
    onChange={e=>setDraft(old=>({...old,[f.key]:e.target.value}))}/>
  </div>)}
  {error&&<p role='alert'>{tr('Could not verify configuration. Refresh and try again.','Không xác minh được cấu hình. Làm mới và thử lại.')}</p>}
  <div className='flex gap-8px justify-end'>
   <button type='button' disabled={busy||!confirmed||!next||JSON.stringify(next)===JSON.stringify(confirmed)} onClick={()=>void save()}>{tr('Save local inference','Lưu cấu hình cục bộ')}</button>
   <button type='button' disabled={busy} onClick={()=>void load()}>{tr('Refresh local inference','Làm mới cấu hình cục bộ')}</button>
  </div>
 </div>;
}
