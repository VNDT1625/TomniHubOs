import React,{useId,useState} from 'react';
import {useTranslation} from 'react-i18next';
import {useConversationContextSafe} from '@/renderer/hooks/context/ConversationContext';
import {emitter} from '@/renderer/utils/emitter';
import {buildFormDraft,type FormSpec} from './formSpec';
const initial=(spec:FormSpec)=>Object.fromEntries(spec.fields.map(f=>[f.id,f.initial]));
export const FormBlock:React.FC<{spec:FormSpec}> = ({spec})=>{
 const {t}=useTranslation();
 const context=useConversationContextSafe();
 const prefix=useId();
 const [values,setValues]=useState(()=>initial(spec));
 const [notice,setNotice]=useState('');
 const change=(id:string,value:string|boolean)=>{setValues(prev=>({...prev,[id]:value}));setNotice('');};
 const draft=buildFormDraft(spec,values);
 return <section className='tomni-interactive' data-testid='rich-ui-form'>
  <p>{spec.prompt}</p>
  {spec.fields.map(f=><div className='tomni-interactive-control' key={f.id}>
   <label htmlFor={prefix+f.id}>{f.label}{f.required?' *':''}</label>
   {f.kind==='checkbox'?<input id={prefix+f.id} type='checkbox' checked={values[f.id]===true} onChange={e=>change(f.id,e.currentTarget.checked)}/>:
    f.kind==='select'?<select id={prefix+f.id} value={String(values[f.id])} onChange={e=>change(f.id,e.currentTarget.value)}><option value=''>{t('messages.formChoose',{defaultValue:'Chọn'})}</option>{f.options?.map(option=><option key={option} value={option}>{option}</option>)}</select>:
    <input id={prefix+f.id} type='text' maxLength={500} value={String(values[f.id])} onChange={e=>change(f.id,e.currentTarget.value)} />}
  </div>)}
  <details><summary>{t('messages.formReview',{defaultValue:'Xem yêu cầu trước khi gửi'})}</summary><pre>{draft??t('messages.formRequired',{defaultValue:'Điền các trường bắt buộc.'})}</pre></details>
  <button type='button' disabled={!draft||!context||context.hideSendBox} onClick={()=>{
   if(!draft||!context||context.hideSendBox)return;
      let delivered=false;
   emitter.emit('sendbox.appendReviewedDraft',context.conversation_id,draft,()=>{delivered=true;});
   setNotice(delivered?t('messages.formDraftReview',{defaultValue:'Kiểm tra nội dung trong ô chat trước khi gửi.'}):t('messages.formDraftUnavailable',{defaultValue:'Ô chat chưa khả dụng.'}));
  }}>{t('messages.formToComposer',{defaultValue:'Soạn yêu cầu'})}</button>
  {notice&&<p role='status'>{notice}</p>}
 </section>;
};
