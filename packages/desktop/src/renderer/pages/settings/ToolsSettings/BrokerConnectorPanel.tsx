import React,{useState,useEffect,useRef} from 'react';
import {Alert,Button,Modal} from '@arco-design/web-react';
import {useTranslation} from 'react-i18next';
import type {BrokerConnectorId,BrokerConnectorRequest,BrokerConnectorStatus} from '@/common/types/platform/electron';
const providers=[['asana','Asana MCP'],['asana-api','Asana API'],['slack','Slack'],['hubspot-mcp','HubSpot MCP'],['discord','Discord'],['trello','Trello'],['telegram','Telegram'],['outlook','Outlook'],['onedrive','OneDrive'],['dropbox','Dropbox'],['notion','Notion'],['zoom','Zoom'],['figma','Figma'],['canva','Canva'],['shopify','Shopify']] as const;
export function BrokerConnectorPanel({onChanged}:{onChanged?:()=>void}){
 const {i18n}=useTranslation(),vi=i18n?.language?.startsWith('vi'),l=(en:string,vn:string)=>vi?vn:en;
 const api=window.electronAPI?.accountSession?.brokerConnectors;
 const [rows,setRows]=useState<BrokerConnectorStatus[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState(''),[pending,setPending]=useState<BrokerConnectorId>(),[confirm,setConfirm]=useState<{id:BrokerConnectorId;action:'start'|'disconnect'}>();
 const locked=useRef(false),mounted=useRef(true);
 const [checked,setChecked]=useState(false);
 const errors:Record<string,string>={
  BROKER_NOT_CONFIGURED:l('Local broker is not configured in this build.','Bản này chưa cấu hình broker.'),
  BROKER_PUBLIC_CALLBACK_PENDING:l('Public callback has not been verified.','Callback công khai chưa được xác minh.'),
  BROKER_BROWSER_OPEN_FAILED:l('Could not open the browser. Check the default browser and retry.','Không mở được trình duyệt. Kiểm tra trình duyệt mặc định rồi thử lại.'),
  BROKER_AUTHORIZATION_PENDING:l('Authorization is not complete. Finish in the browser or cancel and retry.','Chưa cấp quyền xong. Hoàn tất trong trình duyệt hoặc hủy và thử lại.'),
  BROKER_ALREADY_CONNECTED:l('Already authorized. Refresh and verify instead.','Đã cấp quyền. Làm mới và kiểm tra kết nối.'),
  BROKER_REGISTRY_CONFLICT:l('A conflicting saved connector exists. Review it before connecting.','Có kết nối đã lưu bị xung đột. Kiểm tra trước khi kết nối.'),
  BROKER_TOOL_DISCOVERY_FAILED:l('Authorized, but tools could not be verified. Retry verification or reconnect.','Đã cấp quyền nhưng chưa kiểm tra được công cụ. Kiểm tra lại hoặc kết nối lại.'),
    BROKER_ASANA_SCOPE_ACK_REQUIRED:l('Review the Asana MCP permission notice before continuing.','Cần xem thông báo phạm vi quyền Asana MCP trước khi tiếp tục.'),
  BROKER_VERIFY_FAILED:l('Telegram bot token could not be verified. Check the stored bot token and retry.','Không kiểm tra được bot token Telegram. Kiểm tra bot token đã lưu rồi thử lại.'),
   BROKER_ACCOUNT_CHANGED:l('Tomny account changed. Refresh before continuing.','Tài khoản Tomny đã đổi. Làm mới trước khi tiếp tục.'),
 };
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 const run=async(input:BrokerConnectorRequest)=>{
  if(!api||locked.current)return;
  locked.current=true;setBusy(true);setError('');
  try{
   const result=await api(input);if(!mounted.current)return;
   if(result.items.length)setRows(result.items);
   if(result.error){if(input.action==='status'||result.error==='BROKER_ACCOUNT_CHANGED')setChecked(false);setError(result.error);return;}
    if(input.action==='status')setChecked(true);
   if(input.action==='start')setPending(input.id);
   if(input.action==='verify'||input.action==='disconnect'){setPending(undefined);onChanged?.();}
  }catch{if(mounted.current){setChecked(false);setError('BROKER_UNAVAILABLE');}}
  finally{locked.current=false;if(mounted.current)setBusy(false);}
 };
 if(!api)return null;
 return <section className='flex flex-col gap-8px' data-testid='broker-connector-panel'>
  <div className='flex items-center justify-between'><strong>{l('Broker connections (Agent read tools only)','Kết nối qua broker (Agent chỉ dùng công cụ đọc)')}</strong><Button size='small' disabled={busy} onClick={()=>void run({action:'status'})}>{l('Refresh status','Làm mới trạng thái')}</Button></div>
     <p className='text-12px text-t-secondary'>{l('Sign in with your provider, choose an account or workspace in the browser, then verify the connection here.','Đăng nhập nhà cung cấp, chọn tài khoản hoặc workspace trong trình duyệt, sau đó kiểm tra kết nối tại đây.')}</p>
   <Alert type='info' content={l('For Telegram notifications, reuse your paired bot in Telegram channel settings. The desktop Agent can use telegram_notify after approval; no extra bot or broker token is needed. The Telegram broker row below is optional and read-only.','Để nhận thông báo Telegram, dùng bot đã ghép nối trong cài đặt kênh Telegram. Agent Desktop dùng telegram_notify sau khi bạn duyệt; không cần tạo bot hoặc lưu thêm token broker. Dòng Telegram qua broker bên dưới chỉ là tùy chọn đọc thông tin.')}/>
  {!checked&&!error&&<Alert type='info' content={l('Refresh status before connecting.','Làm mới trạng thái trước khi kết nối.')}/>}
   {error&&<Alert type='error' content={(errors[error]??l('Connection unavailable','Kết nối chưa khả dụng'))+' ('+error+')'}/>}
  {rows.some(row=>row.callbackReady===false)&&<Alert type='warning' content={l('Public OAuth callback is not routed to this Dev broker. Authorization is disabled until the callback is verified.','Callback OAuth công khai chưa được xác minh trỏ về broker Dev. Tạm khóa kết nối cho tới khi xác minh.')}/>}
  {pending&&<Alert type='info' content={pending==='telegram'?l('Bot token verified. Select Verify connection to finish.','Bot token đã kiểm tra xong. Chọn Kiểm tra kết nối để hoàn tất.'):l('Complete authorization in the browser within 10 minutes, then select Verify connection. If expired, cancel and connect again.','Hoàn tất cấp quyền trong trình duyệt trong 10 phút, sau đó chọn Kiểm tra kết nối. Nếu hết hạn, hủy và kết nối lại.')}/> }
  {providers.map(([id,name])=>{
   const row=rows.find(r=>r.id===id);
   return <div key={id} data-testid={'broker-'+id} className='plugin-hub-row flex items-center justify-between gap-8px'>
    <div><strong>{name}</strong><div className='text-12px text-t-secondary'>{row?.ready?l('Ready in Agent','Sẵn sàng trong Agent'):row?.connected?l('Authorized; verify tools','Đã cấp quyền; cần kiểm tra tool'):pending===id?l('Awaiting authorization','Đang chờ cấp quyền'):row&&!row.configured?l('Not configured','Chưa cấu hình'):l('Not connected','Chưa kết nối')}</div></div>
    <div className='flex gap-8px'>
     {!row?.connected&&<Button size='small' type='primary' disabled={busy||!checked||!!pending||row?.configured!==true||(id!=='telegram'&&row?.callbackReady===false)} onClick={()=>setConfirm({id,action:'start'})}>{l('Connect','Kết nối')}</Button>}
     {(pending===id||row?.connected)&&<Button size='small' disabled={busy} onClick={()=>void run({action:'verify',id})}>{l('Verify connection','Kiểm tra kết nối')}</Button>}
     {(row?.connected||pending===id)&&<Button size='small' disabled={busy} onClick={()=>setConfirm({id,action:'disconnect'})}>{pending===id&&!row?.connected?l('Cancel authorization','Hủy cấp quyền'):l('Disconnect','Ngắt kết nối')}</Button>}
    </div>
   </div>;
  })}
  {confirm&&<Modal visible title={(confirm.action==='start'?(confirm.id==='asana'?l('Review Asana MCP access','Xem phạm vi quyền Asana MCP'):confirm.id==='telegram'?l('Verify Telegram bot token','Kiểm tra bot token Telegram'):confirm.id==='shopify'?l('Authorize Shopify store','Cấp quyền cửa hàng Shopify'):confirm.id==='onedrive'?l('Authorize OneDrive (personal account)','Cấp quyền OneDrive (tài khoản cá nhân)'):confirm.id==='slack'?l('Authorize Slack (user token)','Cấp quyền Slack (user token)'):l('Authorize access','Cấp quyền kết nối')):l('Disconnect broker connection','Ngắt kết nối broker'))+' — '+providers.find(([id])=>id===confirm.id)?.[1]} okText={confirm.action==='start'?(confirm.id==='telegram'?l('Verify bot token','Kiểm tra bot token'):l('Open browser','Mở trình duyệt')):l('Disconnect','Ngắt kết nối')} onCancel={()=>setConfirm(undefined)} onOk={()=>{const action=confirm;setConfirm(undefined);void run(action.action==='start'&&action.id==='asana'?{...action,acknowledgeAsanaMcpScope:true}:action);}}>
   {confirm.action==='start'&&confirm.id==='asana'&&<Alert type='warning' content={l('Asana MCP grants access to available read and write tools according to your account permissions. Tomny currently exposes only approved read tools through its broker; the provider token itself is not read-only. Choose Asana API for explicit read-only OAuth scopes.','Asana MCP cấp quyền đọc và ghi theo quyền tài khoản. Broker Tomny hiện chỉ cho phép các công cụ đọc đã duyệt; token của Asana không phải token chỉ đọc. Chọn Asana API nếu cần OAuth chỉ đọc ở phía nhà cung cấp.')}/>}
    {confirm.action==='start'?(confirm.id==='telegram'?l('Create a bot with BotFather (/newbot) and store its token in the local DPAPI vault with the local vault tooling — never paste the token in chat. Add the bot to your group or channel; public chats are read by @username, private groups by numeric chat id. A bot token can write at Telegram, but Tomny exposes read-only tools only. Revoke anytime with BotFather /revoke, then disconnect here.','Tạo bot bằng BotFather (/newbot) và lưu token vào kho DPAPI cục bộ bằng công cụ vault trên máy — không dán token vào chat. Thêm bot vào nhóm hoặc kênh; chat công khai đọc bằng @username, nhóm riêng bằng chat id dạng số. Bot token có thể ghi trên Telegram, nhưng Tomny chỉ cho phép công cụ đọc. Thu hồi bất cứ lúc nào bằng BotFather /revoke, rồi ngắt kết nối tại đây.'):confirm.id==='shopify'?l('Shopify opens your store install page (the shop is fixed in the local broker vault). Tomny requests read-only product access (read_products); orders and customer data are never requested. Approve the install, then verify the connection here.','Shopify mở trang cài đặt của cửa hàng (cửa hàng cố định trong kho broker cục bộ). Tomny chỉ xin quyền đọc sản phẩm (read_products); không bao giờ xin đơn hàng hay dữ liệu khách hàng. Duyệt cài đặt rồi kiểm tra kết nối tại đây.'):confirm.id==='onedrive'?l('Personal Microsoft accounts only. Tomny requests read-only file metadata (Files.Read); file contents and download links are never read. On personal accounts Microsoft also lets Files.Read see files shared with you. Review the permissions on the Microsoft page, then verify the connection here.','Chỉ tài khoản Microsoft cá nhân. Tomny chỉ xin quyền đọc siêu dữ liệu tệp (Files.Read); không bao giờ đọc nội dung tệp hay liên kết tải xuống. Với tài khoản cá nhân, Microsoft cũng cho Files.Read thấy các tệp được chia sẻ với bạn. Xem quyền tại trang Microsoft rồi kiểm tra kết nối tại đây.'):confirm.id==='slack'?l('Tomny connects with a Slack user token, never a bot token. In your Slack app (api.slack.com/apps, OAuth & Permissions) set User Token Scopes to exactly channels:read and channels:history, reinstall the app to the workspace after any scope change, then approve here. If Slack returns only a bot token, Tomny rejects it; the broker diagnostic records bot_token_only.','Tomny kết nối bằng user token của Slack, không dùng bot token. Trong ứng dụng Slack của bạn (api.slack.com/apps, OAuth & Permissions) đặt User Token Scopes đúng hai quyền channels:read và channels:history, cài lại ứng dụng vào workspace sau mỗi lần đổi quyền, rồi duyệt tại đây. Nếu Slack chỉ trả bot token, Tomny sẽ từ chối; nhật ký chẩn đoán của broker ghi bot_token_only.'):l('Choose the intended account or workspace and review the requested permissions on the provider page.','Chọn đúng tài khoản hoặc workspace và xem quyền được yêu cầu tại trang nhà cung cấp.')):l('Remove the broker grant and disable the Agent connection. Provider-side revocation may require its account settings.','Xóa phiên cấp quyền khỏi broker và tắt kết nối Agent. Có thể cần thu hồi quyền tại cài đặt nhà cung cấp.')}
  </Modal>}
 </section>;
}
