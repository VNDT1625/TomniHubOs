import {useState} from 'react';
import {View,TextInput,Button,Alert} from 'react-native';
import {ThemedText} from './ui/ThemedText';
import {canEditPending,type PendingAction,type OfflineAction} from '../services/hubOutbox';

export function OfflineQueueCard({pending,busy,offline,onUpdate,onCancel,onRetry}:{pending:PendingAction;busy:boolean;offline:boolean;onUpdate:(a:OfflineAction)=>void;onCancel:()=>void;onRetry:()=>void}){
  const [editing,setEditing]=useState(false);
  const [draft,setDraft]=useState(pending.action);
  const editable=canEditPending(pending);
  const value=editing?draft:pending.action;
  const field=(label:string,text:string,update:(v:string)=>void,max=4000)=><View key={label} style={{gap:4}}><ThemedText type="caption">{label}</ThemedText>{editing?<TextInput accessibilityLabel={label} value={text} onChangeText={update} maxLength={max} multiline style={{borderWidth:1,borderColor:'#888',borderRadius:8,padding:8,color:'#777'}}/>:<ThemedText selectable>{text}</ThemedText>}</View>;
  return <View style={{gap:8,padding:12,borderWidth:1,borderColor:'#888',borderRadius:10}}>
    <ThemedText type="subtitle">Offline queue · {pending.action.kind}</ThemedText>
    <ThemedText type="caption">{editable?'Not sent — may edit or cancel.':'Delivery uncertain — retry the original request only. Review Cloud history to cancel a task that may already exist.'}</ThemedText>
        {pending.retry?.review&&<ThemedText accessibilityRole="alert">Cloud rejected this request. Review Cloud history before resolving it; repeated sending is blocked.</ThemedText>}
    {!!pending.retry&&!pending.retry.review&&<ThemedText type="caption">Temporary failure. Retry after {new Date(pending.retry.notBefore).toLocaleTimeString()} using the original request.</ThemedText>}
    {value.kind==='text'||value.kind==='reminder'||value.kind==='headless'?field('Prompt',value.prompt,v=>setDraft({...value,prompt:v})):null}
    {value.kind==='text'&&<ThemedText type="caption">{value.context.length} linked records (unchanged)</ThemedText>}
    {value.kind==='reminder'&&field('Due time (ISO 8601)',value.dueAt,v=>setDraft({...value,dueAt:v}),40)}
    {value.kind==='workflow'&&<>{field('Title',value.title,v=>setDraft({...value,title:v}),120)}{value.prompts.map((p,i)=>field('Step '+(i+1),p,v=>{const prompts=[...value.prompts] as [string,string,string];prompts[i]=v;setDraft({...value,prompts});},1800))}</>}
    {value.kind==='assignment'&&<>{field('Title',value.title,v=>setDraft({...value,title:v}),200)}<ThemedText type="caption">Desktop: {value.deviceId}</ThemedText></>}
    {value.kind==='schedule'&&<>{field('Message',value.message,v=>setDraft({...value,message:v}))}{field('First reminder (ISO 8601)',value.nextAt,v=>setDraft({...value,nextAt:v}),40)}<ThemedText type="caption">Repeat every {value.intervalMinutes} minutes</ThemedText></>}
    {editable&&!editing&&<Button title="Edit queued action" disabled={busy} onPress={()=>{setDraft(pending.action);setEditing(true);}}/>}
    {editable&&editing&&<><Button title="Save changes" disabled={busy} onPress={()=>{onUpdate(draft);setEditing(false);}}/><Button title="Discard changes" disabled={busy} onPress={()=>setEditing(false)}/></>}
    {editable&&<Button title="Cancel unsent action" disabled={busy} onPress={()=>Alert.alert('Cancel unsent action?','Remove this local action. Nothing has been sent.',[{text:'Keep',style:'cancel'},{text:'Cancel action',style:'destructive',onPress:onCancel}])}/>}
    <Button title={editable?'Send queued action':'Retry original action'} disabled={busy||offline||editing||pending.retry?.review===true} onPress={()=>Alert.alert('Send saved action?','Send the exact saved payload using its original request ID.',[{text:'Cancel',style:'cancel'},{text:'Send',onPress:onRetry}])}/>
  </View>;
}
