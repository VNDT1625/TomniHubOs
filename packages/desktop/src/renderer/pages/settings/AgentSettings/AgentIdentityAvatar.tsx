import React, { useState } from 'react';
import { Robot } from '@icon-park/react';
import { resolveBackendAssetUrl } from '@/renderer/utils/platform';
import tomnyAgenticIcon from '@/renderer/assets/tomny-agentic-icon.svg';

// Emoji choices are text, not image URLs. Reject arbitrary local files.
export const agentAvatarKind = (value?: string | null): 'emoji' | 'image' | 'fallback' => {
  const v=value?.trim();
    if(!v)return 'fallback';
  if(v===tomnyAgenticIcon)return 'image';
  if (/^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Emoji_Modifier}|\u200d|\ufe0f|\u20e3)+$/u.test(v)) return 'emoji';
  if (/^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(v) && v.length<=1_400_000) return 'image';
  if (/^\/(?!\/)(?:api\/assets\/|assets\/)/.test(v) && !v.includes('..') && !v.includes('\\')) return 'image';
  try {
    const url=new URL(v);
    if(url.protocol==='https:' && !url.username && !url.password) return 'image';
    if(url.protocol==='http:' && ['127.0.0.1','localhost','[::1]'].includes(url.hostname) && !url.username && !url.password && url.pathname.startsWith('/api/assets/')) return 'image';
  } catch { /* fallback */ }
  return 'fallback';
};
export default function AgentIdentityAvatar({value,name,size=24}:{value?:string|null;name:string;size?:number}){
  const [failed,setFailed]=useState<string|null>(null);
  const kind=agentAvatarKind(value);
  if(kind==='emoji')return <span aria-label={name} role='img'>{value}</span>;
  if(kind==='image' && value && failed!==value)return <img src={value===tomnyAgenticIcon?value:(resolveBackendAssetUrl(value)??value)} alt={name} className='h-full w-full object-contain' referrerPolicy='no-referrer' onError={()=>setFailed(value)}/>;
  return <span aria-label={name} role='img' data-testid='agent-avatar-fallback'><Robot theme='outline' size={size}/></span>;
}
