import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { projectToolResult } from './toolResultPresentation';
import ChartBlock from '../ChartBlock';
import type { ToolPresentationMode } from './toolResultPresentation';
export const ToolResultView: React.FC<{source:string; mode?:ToolPresentationMode}> = ({source,mode='auto'}) => {
  const {t}=useTranslation();
    const [selected,setSelected]=useState<'table'|'bar'|'line'>('table');
  const chartAvailable=useMemo(()=>mode==='auto'&&projectToolResult(source,'bar')!==null,[source,mode]);
  const view=useMemo(()=>projectToolResult(source,chartAvailable?selected:mode),[source,mode,selected,chartAvailable]);
  const choices=chartAvailable&&<div className='tomni-interactive-segments' role='group' aria-label={t('messages.toolResultView',{defaultValue:'Cách hiển thị'})}>{(['table','bar','line'] as const).map(kind=><button key={kind} type='button' aria-pressed={selected===kind} onClick={()=>setSelected(kind)}>{t('messages.toolResultView.'+kind,{defaultValue:kind==='table'?'Bảng':kind==='bar'?'Cột':'Đường'})}</button>)}</div>;
    if (view?.type==='chart') return <section className='tomni-tool-result' data-testid='tool-result-visual'>{choices}<ChartBlock source={JSON.stringify(view.spec)}/></section>;
  if (!view || (view.type !== 'metrics' && view.type !== 'table')) return null;
  return <section className='tomni-tool-result' data-testid='tool-result-visual' aria-label={t('messages.toolResultVisual',{defaultValue:'Structured tool result'})}>
        {choices}
    {view.type==='metrics' ? <dl className='tomni-tool-result-metrics'>{view.items.map(item=><div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}</dl> :
      <div className='tomni-tool-result-table'><table><thead><tr>{view.columns.map(c=><th key={c} scope='col'>{c}</th>)}</tr></thead><tbody>{view.rows.map((row,i)=><tr key={i}>{row.map((cell,j)=><td key={j}>{cell}</td>)}</tr>)}</tbody></table></div>}
  </section>;
};
