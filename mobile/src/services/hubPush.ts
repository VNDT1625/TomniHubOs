import {hubEnablePush,hubPushStatus} from './hubCloud';
import {notificationHubSection,hubNoticeRoute,type HubSection} from './hubDeepLink';

type PushPort = Pick<typeof import('expo-notifications'),'requestPermissionsAsync'|'getExpoPushTokenAsync'|'IosAuthorizationStatus'>;

// Keep the native permission and token boundary injectable for unit tests.
export function isExpoPushToken(value:unknown):value is string{
  return typeof value==='string'&&/^(?:ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,200}\]$/.test(value);
}
// Server sends a generic notification, never a URL, account or job payload.
type TapResponse={actionIdentifier:string;notification:{request:{identifier:string;content:{title?:string|null;body?:string|null;data?:unknown}}}};
export function hubPushTap(response:TapResponse|null|undefined,defaultAction:string):string|null{
  if(!response||response.actionIdentifier!==defaultAction)return null;
    const request=response.notification?.request;
  if(!request||typeof request.identifier!=='string'||!request.identifier||!isHubNotice(request.content))return null;
  return request.identifier;
}
export function isHubNotice(content:{title?:string|null;body?:string|null}|null|undefined){
  return content?.title==='Tomny Cloud'&&content.body==='You have a new Cloud notification.';
}
export function createHubTapQueue(){
  const seen=new Set<string>();
    const pending:string[]=[];
  const sections=new Map<string,HubSection>();
  return {
    receive(response:TapResponse|null|undefined,defaultAction:string){
      const id=hubPushTap(response,defaultAction);
      if(!id||seen.has(id))return false;
            seen.add(id);pending.push(id);sections.set(id,notificationHubSection(response?.notification.request.content.data));
      // Bound completed IDs without dropping queued events.
      if(seen.size>128){for(const old of seen){if(!pending.includes(old)){seen.delete(old);break;}}}
      return true;
    },
        peek:()=>pending[0]??null,
    section:(id:string)=>sections.get(id)??'inbox',
    acknowledge(id:string){if(pending[0]===id){pending.shift();sections.delete(id);}return pending[0]??null;}
  };
}
// The real router and the device rehearsal share this readiness/acknowledgement boundary.
export function routeQueuedHubTap(queue:ReturnType<typeof createHubTapQueue>,pending:string|null,ready:boolean,navigate:(route:ReturnType<typeof hubNoticeRoute>)=>void){
  if(!ready||!pending||queue.peek()!==pending)return {routed:false,next:queue.peek()};
  navigate(hubNoticeRoute(pending,queue.section(pending)));
  return {routed:true,next:queue.acknowledge(pending)};
}
export async function clearRoutedHubResponse(id:string,port:{
  DEFAULT_ACTION_IDENTIFIER:string;
  getLastNotificationResponseAsync:()=>Promise<TapResponse|null>;
  clearLastNotificationResponseAsync:()=>Promise<void>;
}){
  const latest=await port.getLastNotificationResponseAsync();
  if(hubPushTap(latest,port.DEFAULT_ACTION_IDENTIFIER)!==id)return false;
  await port.clearLastNotificationResponseAsync();
  return true;
}
export async function registerIosPush(session:string,deviceId:string,projectId:unknown,port?:PushPort,renew=false){
  if(typeof projectId!=='string'||!projectId.trim())throw Error('EAS project not configured');
  const status=await hubPushStatus(session,deviceId);
  if(!status.available)throw Error('Cloud push unavailable');
    if(status.enabled&&!renew)return status;
  if(renew&&!status.enabled)return status;
  const notifications=port??await import('expo-notifications');
  const permission=await notifications.requestPermissionsAsync();
  if(!permission.granted&&permission.ios?.status!==notifications.IosAuthorizationStatus.PROVISIONAL)throw Error('Notification permission denied');
  const result=await notifications.getExpoPushTokenAsync({projectId});
    if(!isExpoPushToken(result.data))throw Error('Invalid push token');
  await hubEnablePush(session,deviceId,result.data);
  const confirmed=await hubPushStatus(session,deviceId);
  if(!confirmed.available||!confirmed.enabled)throw Error('Push registration not confirmed');
  return confirmed;
}
