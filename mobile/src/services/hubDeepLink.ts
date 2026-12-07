// Only internal, allowlisted sections. A notification is a navigation hint, never authority.
export const HUB_SECTIONS=['inbox','jobs','workflows','reminders','assignments','files','queue'] as const;
export type HubSection=typeof HUB_SECTIONS[number];
export function parseHubSection(value:unknown):HubSection{
  return typeof value==='string'&&(HUB_SECTIONS as readonly string[]).includes(value)?value as HubSection:'inbox';
}
export function notificationHubSection(data:unknown):HubSection{
  if(!data||typeof data!=='object'||Array.isArray(data))return 'inbox';
  return parseHubSection((data as {section?:unknown}).section);
}
export function hubNoticeRoute(id:string,section:unknown){
  return {pathname:'/hub-cloud' as const,params:{inbox:id,section:parseHubSection(section)}};
}
// Cached local data does not authorize a notification-triggered Cloud read.
export function canOpenHubNotice(session:string,localScope:string,offline:boolean,busy:boolean,hasDestination:boolean){
  return !!session&&!!localScope&&!offline&&!busy&&hasDestination;
}
export const HUB_ANDROID_CHANNEL='tomny-cloud';
type ChannelPort={AndroidImportance:{DEFAULT:number};setNotificationChannelAsync:(id:string,channel:{name:string;importance:number;showBadge:boolean})=>Promise<unknown>};
export async function ensureHubNotificationChannel(platform:string,port:ChannelPort){
  if(platform==='android')await port.setNotificationChannelAsync(HUB_ANDROID_CHANNEL,{name:'Tomny Cloud',importance:port.AndroidImportance.DEFAULT,showBadge:false});
}
