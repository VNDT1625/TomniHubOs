import React, { useEffect, useState } from 'react';
import { Modal } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/renderer/hooks/context/AuthContext';
import { emitter } from '@/renderer/utils/emitter';
import { PluginBuilder } from './PluginBuilder';

export default function PluginBuilderHost() {
  const { t } = useTranslation();
  const { status } = useAuth();
  const [request,setRequest] = useState<{prompt:string}>();
  useEffect(()=>{
    if(status!=='authenticated'){setRequest(undefined);return;}
    const open=(value:{prompt:string})=>setRequest(current=>current??value);
    emitter.on('plugin.builder.open',open);
    return ()=>{emitter.off('plugin.builder.open',open);};
  },[status]);
  if(status!=='authenticated'||!request)return null;
  return <Modal title={t('settings.capabilitiesTab.newPlugin',{defaultValue:'New Plugin'})} visible footer={null} onCancel={()=>setRequest(undefined)} unmountOnExit>
    <PluginBuilder initialPrompt={request.prompt} openAI onInstalled={()=>{}}/>
  </Modal>;
}
