import React,{useState,useEffect,useRef} from 'react';
import {Alert,Button,Modal} from '@arco-design/web-react';
import {useTranslation} from 'react-i18next';
import type {BrokerConnectorId,BrokerConnectorRequest,BrokerConnectorStatus} from '@/common/types/platform/electron';
const providers=[['asana','Asana MCP'],['asana-api','Asana API'],['slack','Slack'],['hubspot-mcp','HubSpot MCP']] as const;
export function BrokerConnectorPanel({onChanged}:{onChanged?:()=>void}){
 const {i18n}=useTranslation(),vi=i18n?.language?.startsWith('vi'),l=(en:string,vn:string)=>vi?vn:en;
 const api=window.electronAPI?.accountSession?.brokerConnectors;
 const [rows,setRows]=useState<BrokerConnectorStatus[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState(''),[pending,setPending]=useState<BrokerConnectorId>(),[confirm,setConfirm]=useState<{id:BrokerConnectorId;action:'start'|'disconnect'}>();
 const locked=useRef(false),mounted=useRef(true);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 const run=async(input:BrokerConnectorRequest)=>{
  if(!api||locked.current)return;
  locked.current=true;setBusy(true);setError('');
  try{
   const result=await api(input);if(!mounted.current)return;
   if(result.items.length)setRows(result.items);
   if(result.error){setError(result.error);return;}
   if(input.action==='start')setPending(input.id);
   if(input.action==='verify'||input.action==='disconnect'){setPending(undefined);onChanged?.();}
  }catch{if(mounted.current)setError('BROKER_UNAVAILABLE');}
  finally{locked.current=false;if(mounted.current)setBusy(false);}
 };
 if(!api)return null;
 return <section className='flex flex-col gap-8px' data-testid='broker-connector-panel'>
  <div className='flex items-center justify-between'><strong>{l('Broker connections (read-only)','Kết nối qua broker (chỉ đọc)')}</strong><Button size='small' disabled={busy} onClick={()=>void run({action:'status'})}>{l('Refresh status','Làm mới trạng thái')}</Button></div>
  <p className='text-12px text-t-secondary'>{l('Sign in with your provider, choose an account or workspace in the browser, then verify the connection here.','Đăng nhập nhà cung cấp, chọn tài khoản hoặc workspace trong trình duyệt, sau đó kiểm tra kết nối tại đây.')}</p>
  {error&&<Alert type='error' content={l('Connection unavailable','Kết nối chưa khả dụng')+' ('+error+')'}/>}
  {rows.some(row=>row.callbackReady===false)&&<Alert type='warning' content={l('Public OAuth callback is not routed to this Dev broker. Authorization is disabled until the callback is verified.','Callback OAuth công khai chưa được xác minh trỏ về broker Dev. Tạm khóa kết nối cho tới khi xác minh.')}/>}
  {pending&&<Alert type='info' content={l('Complete authorization in the browser, then select Verify connection.','Hoàn tất cấp quyền trong trình duyệt, sau đó chọn Kiểm tra kết nối.')}/>}
  {providers.map(([id,name])=>{
   const row=rows.find(r=>r.id===id);
   return <div key={id} data-testid={'broker-'+id} className='plugin-hub-row flex items-center justify-between gap-8px'>
    <div><strong>{name}</strong><div className='text-12px text-t-secondary'>{row?.ready?l('Ready in Agent','Sẵn sàng trong Agent'):row?.connected?l('Authorized; verify tools','Đã cấp quyền; cần kiểm tra tool'):pending===id?l('Awaiting authorization','Đang chờ cấp quyền'):row&&!row.configured?l('Not configured','Chưa cấu hình'):l('Not connected','Chưa kết nối')}</div></div>
    <div className='flex gap-8px'>
     {!row?.connected&&<Button size='small' type='primary' disabled={busy||!!pending&&pending!==id||row?.configured===false||row?.callbackReady===false} onClick={()=>setConfirm({id,action:'start'})}>{l('Connect','Kết nối')}</Button>}
     {(pending===id||row?.connected)&&<Button size='small' disabled={busy} onClick={()=>void run({action:'verify',id})}>{l('Verify connection','Kiểm tra kết nối')}</Button>}
     {(row?.connected||pending===id)&&<Button size='small' disabled={busy} onClick={()=>setConfirm({id,action:'disconnect'})}>{pending===id&&!row?.connected?l('Cancel authorization','Hủy cấp quyền'):l('Disconnect','Ngắt kết nối')}</Button>}
    </div>
   </div>;
  })}
  {confirm&&<Modal visible title={confirm.action==='start'?l('Authorize read access','Cấp quyền chỉ đọc'):l('Disconnect broker connection','Ngắt kết nối broker')} okText={confirm.action==='start'?l('Open browser','Mở trình duyệt'):l('Disconnect','Ngắt kết nối')} onCancel={()=>setConfirm(undefined)} onOk={()=>{const action=confirm;setConfirm(undefined);void run(action);}}>
   {confirm.action==='start'?l('Choose the intended account or workspace and review the requested permissions on the provider page.','Chọn đúng tài khoản hoặc workspace và xem quyền được yêu cầu tại trang nhà cung cấp.'):l('Remove the broker grant and disable the Agent connection. Provider-side revocation may require its account settings.','Xóa phiên cấp quyền khỏi broker và tắt kết nối Agent. Có thể cần thu hồi quyền tại cài đặt nhà cung cấp.')}
  </Modal>}
 </section>;
}
