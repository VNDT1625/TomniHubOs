import React, { useId, useState } from 'react';
import { evaluateNumeric, type InteractiveSpec, type NumericControl } from './interactiveSpec';
import { useTranslation } from 'react-i18next';
const initialValues = (spec: InteractiveSpec) => Object.fromEntries(spec.controls.map(c => [c.id,c.initial]));
const colors = {neutral:'#64748b',info:'#3b82f6',success:'#16a34a',warning:'#d97706'};
const format = (value: number) => new Intl.NumberFormat(undefined,{maximumFractionDigits:4}).format(value);
const InteractiveBlock: React.FC<{spec: InteractiveSpec}> = ({spec}) => {
  const {t} = useTranslation();
  const prefix = useId();
  const [values,setValues] = useState(() => initialValues(spec));
  const change = (c: NumericControl, value: number) => {
    if (!Number.isFinite(value) || value < c.min || value > c.max) return;
    if (c.options && !c.options.some(x => x.value === value)) return;
    const snapped = (c.kind === 'select' || c.kind === 'segmented') ? value : Math.min(c.max,Math.max(c.min,c.min+Math.round((value-c.min)/c.step)*c.step));
    setValues(prev => ({...prev,[c.id]:snapped}));
  };
  const results = spec.outputs.map(o => ({...o,value:evaluateNumeric(o.expr,values)}));
  const canBar = spec.bar && results.every(x=>x.value !== null && x.value >= 0);
  const total = results.reduce((sum,x)=>sum+(x.value??0),0);
  return <section className="tomni-interactive" data-testid="rich-ui-interactive">
    {spec.controls.map(c => <div key={c.id} className="tomni-interactive-control">
      <label id={prefix+c.id+'-label'} htmlFor={c.kind === 'segmented' ? undefined : prefix+c.id}>{c.label}</label>
      {c.kind === 'slider' ? <><output>{format(values[c.id])}</output><input id={prefix+c.id} type="range" min={c.min} max={c.max} step={c.step} value={values[c.id]} onChange={e=>change(c,e.currentTarget.valueAsNumber)} /></> :
            c.kind === 'segmented' ? <div className='tomni-interactive-segments' role='group' aria-labelledby={prefix+c.id+'-label'}>{c.options?.map(o=><button type='button' key={o.value} aria-pressed={values[c.id]===o.value} onClick={()=>change(c,o.value)}>{o.label}</button>)}</div> :
      c.kind === 'select' ? <select id={prefix+c.id} value={values[c.id]} onChange={e=>change(c,Number(e.currentTarget.value))}>{c.options?.map(o=><option value={o.value} key={o.value}>{o.label}</option>)}</select> :
      c.kind === 'switch' ? <input id={prefix+c.id} type="checkbox" role="switch" checked={values[c.id]===1} onChange={e=>change(c,e.currentTarget.checked?1:0)}/> :
      <input id={prefix+c.id} type="number" min={c.min} max={c.max} step={c.step} value={values[c.id]} onChange={e=>change(c,e.currentTarget.valueAsNumber)}/>}
    </div>)}
    {canBar && total > 0 && <div className="tomni-interactive-bar" aria-hidden="true">{results.map((x,i)=><div key={i} style={{backgroundColor:colors[x.tone],width:((x.value??0)/total*100)+'%'}} />)}</div>}
    <dl className="tomni-interactive-results" aria-live="polite">{results.map((x,i)=><div key={i}><dt><span aria-hidden="true" style={{backgroundColor:colors[x.tone]}}/>{x.label}</dt><dd>{x.value===null?t('messages.interactiveUndefined',{defaultValue:'Không xác định'}):format(x.value)+' '+x.unit}</dd></div>)}</dl>
    {spec.bar && !canBar && <p role="status" className="tomni-rich-ui-muted">{t('messages.interactiveBarUnavailable',{defaultValue:'Không thể biểu diễn tỷ lệ khi có giá trị âm hoặc không xác định.'})}</p>}
    <button type="button" onClick={()=>setValues(initialValues(spec))}>{t('messages.interactiveReset',{defaultValue:'Đặt lại'})}</button>
  </section>;
};
export default InteractiveBlock;
