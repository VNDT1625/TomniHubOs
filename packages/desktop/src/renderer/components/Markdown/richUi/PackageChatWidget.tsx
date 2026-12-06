import React, {useEffect,useState} from 'react';
import {useTranslation} from 'react-i18next';
import {resolveChatWidget,bindChatWidgetPanels,type ChatWidget} from './packageChatWidgets';
import {projectToolResult} from './toolResultPresentation';
import {ToolResultView} from './ToolResultView';

export const PackageChatWidget:React.FC<{widgetKey:string;data:string;fallbackText:string}> = ({widgetKey,data,fallbackText})=>{
  const {t}=useTranslation();
  const [widget,setWidget]=useState<ChatWidget|null>(null);
  useEffect(()=>{
    let active=true, generation=0;
    let dispose:(()=>void)|undefined;
    void import('@/renderer/pages/hub/packageClient').then(({packageClient})=>{
      if(!active)return;
      const refresh=()=>{
        const revision=++generation;
        setWidget(null);
        void packageClient.list({installedOnly:true}).then(listings=>{
          if(active&&revision===generation)setWidget(resolveChatWidget(listings,widgetKey));
        }).catch(()=>{if(active&&revision===generation)setWidget(null);});
      };
      const unsubscribe=packageClient.onContributionsChanged(refresh);
      window.addEventListener('tomni-packages-changed',refresh);
      dispose=()=>{unsubscribe();window.removeEventListener('tomni-packages-changed',refresh);};
      refresh();
    }).catch(()=>{if(active)setWidget(null);});
    return ()=>{active=false;generation++;dispose?.();};
  },[widgetKey]);
  const current=widget?.key===widgetKey?widget:null;
    const panels=current?.mode==='custom'?bindChatWidgetPanels(current,data):null;
  const available=current&&(current.mode==='custom'?panels:projectToolResult(data,current.mode));
  if(!available||!current)return <p data-testid='package-chat-widget-fallback'>{fallbackText}</p>;
  return <section className='tomni-rich-ui-layout' data-testid='package-chat-widget'>
    <strong>{current.title}</strong>
    <span className='tomni-rich-ui-muted'>{current.key} · {t('messages.packageChatWidgetModelData',{defaultValue:'Dữ liệu do AI cung cấp'})}</span>
        {current.mode==='custom'?<div className='tomni-rich-ui-layout-content' style={{gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,220px),1fr))'}}>{panels?.map((panel,i)=><section key={i} className='tomni-tool-result'><strong>{panel.title}</strong><dl className='tomni-tool-result-metrics'>{panel.fields.map((field,j)=><div key={j}><dt>{field.label}</dt><dd>{field.value}</dd></div>)}</dl></section>)}</div>:<ToolResultView source={data} mode={current.mode}/>}

    <details><summary>{t('messages.richUiTextVersion',{defaultValue:'Xem bản văn bản'})}</summary><p>{fallbackText}</p></details>
  </section>;
};
