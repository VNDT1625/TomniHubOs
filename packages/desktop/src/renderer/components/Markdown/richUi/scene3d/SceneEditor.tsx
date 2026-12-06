import React,{useState,useEffect,useRef} from 'react';
import {DEV_SCENE_CATALOG,findSceneAsset,type SceneVec3} from '@/common/scene3d/catalog';
import type {Scene3DSpec,Scene3DAssetInstance,Scene3DCameraShot,Scene3DBody} from '@/common/scene3d/sceneSpec';
import SceneStage3D from './SceneStage3D';
import {evaluateKeyframeTransform} from './sceneRuntime';
import {applySceneControl,controlValue,ENVIRONMENT_PRESETS} from '@/common/scene3d/sceneInteraction';
import {editScene,serializeEditedScene,importEditedScene,type SceneEdit} from './sceneEditorModel';

const catalog=DEV_SCENE_CATALOG;
type History={past:Scene3DSpec[];current:Scene3DSpec;future:Scene3DSpec[]};
const historyOf=(current:Scene3DSpec):History=>({past:[],current,future:[]});
const Numeric:React.FC<{label:string;value:number;min:number;max:number;onCommit:(value:number)=>void}>=({label,value,min,max,onCommit})=>{
 const [draft,setDraft]=useState(String(value));
 useEffect(()=>setDraft(String(value)),[value]);
 return <label className='tomni-scene-editor-field'><span>{label}</span><input aria-label={label} type='number' min={min} max={max} step='any' value={draft}
 onChange={e=>setDraft(e.target.value)}
 onBlur={()=>{const n=Number(draft);if(draft.trim()&&Number.isFinite(n)&&n>=min&&n<=max){if(n!==value)onCommit(n);}else setDraft(String(value));}}
 onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur();if(e.key==='Escape'){setDraft(String(value));}}}/></label>;
};
const VectorFields:React.FC<{label:string;value:SceneVec3;min:number;max:number;onCommit:(value:SceneVec3)=>void}>=({label,value,min,max,onCommit})=><fieldset className='tomni-scene-editor-vector'><legend>{label}</legend>{(['X','Y','Z'] as const).map((axis,i)=><Numeric key={axis} label={label+' '+axis} value={value[i]} min={min} max={max} onCommit={n=>{const v=[...value] as [number,number,number];v[i]=n;onCommit(v);}}/>)}</fieldset>;
const download=(spec:Scene3DSpec)=>{
 const url=URL.createObjectURL(new Blob([serializeEditedScene(spec)],{type:'application/json'}));
 const anchor=document.createElement('a');anchor.href=url;anchor.download='tomny-scene.json';anchor.click();
 window.setTimeout(()=>URL.revokeObjectURL(url),1000);
};
const SceneEditor:React.FC<{spec:Scene3DSpec}>=({spec})=>{
 const [history,setHistory]=useState(()=>historyOf(spec));
 const [open,setOpen]=useState(false);
 const [selectedId,setSelectedId]=useState(spec.assets[0]?.id??'');
 const [newAsset,setNewAsset]=useState('space.saturnv');
 const [time,setTime]=useState(0);
 const [mode,setMode]=useState<'object'|'keyframe'|'camera'|'world'>('object');
 const [notice,setNotice]=useState('');
 const [transformMode,setTransformMode]=useState<'translate'|'rotate'|'scale'|null>(null);
 const importRef=useRef<HTMLInputElement>(null);
 const current=history.current;
 const selected=current.assets.find(asset=>asset.id===selectedId)??current.assets[0];
 const entry=findSceneAsset(catalog,selected.asset);
 const body=current.physics?.bodies.find(b=>b.target===selected.id);
 const velocity=current.physics?.initial.find(v=>v.target===selected.id)?.velocity??[0,0,0];
 const activeFrame=current.keyframes?.find(frame=>frame.target===selected.id&&frame.at===time);
 const pose=evaluateKeyframeTransform(current.keyframes,selected.id,time,selected)??{position:selected.at,rotationDeg:selected.rotation,scale:selected.scale};
 const shot=current.camera.find(c=>c.at===time)??[...current.camera].reverse().find(c=>c.at<=time)??current.camera[0];
 const apply=(next:Scene3DSpec)=>{
  setHistory(old=>({past:[...old.past.slice(-39),old.current],current:next,future:[]}));
  setNotice('');setTime(old=>Math.min(old,next.durationSec));
 };
 const edit=(change:SceneEdit)=>{
  const next=editScene(current,change,catalog);
  if(!next){setNotice('Thay đổi không hợp lệ hoặc vượt giới hạn của cảnh.');return;}
  apply(next);
 };
 const assetPatch=(patch:Partial<Pick<Scene3DAssetInstance,'at'|'rotation'|'scale'|'label'|'color'>>)=>edit({kind:'asset-update',id:selected.id,patch});
 const setBody=(bodyType:Scene3DBody['type']=body?.type??'fixed',restitution=body?.material?.restitution??0.3,friction=body?.material?.friction??0.7,nextVelocity:SceneVec3=velocity)=>edit({kind:'body',id:selected.id,bodyType,restitution,friction,velocity:nextVelocity});
 const setFrame=(patch:Partial<{position:SceneVec3;rotation:SceneVec3;scale:SceneVec3}>={})=>edit({kind:'keyframe-set',frame:{target:selected.id,at:time,position:pose.position,rotation:pose.rotationDeg,scale:pose.scale,...patch}});
 const setShot=(patch:Partial<Scene3DCameraShot>={})=>edit({kind:'camera-set',shot:{...shot,at:time,...patch}});
 useEffect(()=>{setHistory(historyOf(spec));setSelectedId(spec.assets[0]?.id??'');setTime(0);setNotice('');},[spec]);
  const [quickValues,setQuickValues]=useState<Record<string,number>>({});
 useEffect(()=>setQuickValues({}),[spec]);
 const quickScene=React.useMemo(()=>Object.entries(quickValues).reduce((scene,[id,value])=>{const control=scene.controls?.find(c=>c.id===id);return control?applySceneControl(scene,control,value):scene;},current),[current,quickValues]);
 return <div className='tomni-scene-editor'>
  <div className='tomni-rich-ui-motion-controls' data-export-ignore='true'>
   <button type='button' aria-expanded={open} onClick={()=>{setOpen(!open);setTransformMode(null);}}>{open?'Đóng chỉnh sửa':'Chỉnh sửa 3D'}</button>
   {open&&<>
    <button type='button' disabled={!history.past.length} onClick={()=>setHistory(h=>({past:h.past.slice(0,-1),current:h.past[h.past.length-1],future:[h.current,...h.future]}))}>Hoàn tác</button>
    <button type='button' disabled={!history.future.length} onClick={()=>setHistory(h=>({past:[...h.past,h.current],current:h.future[0],future:h.future.slice(1)}))}>Làm lại</button>
    <button type='button' onClick={()=>download(current)}>Lưu JSON</button>
    <button type='button' onClick={()=>importRef.current?.click()}>Mở JSON</button>
    <input ref={importRef} type='file' accept='.json,application/json' hidden onChange={async e=>{const file=e.currentTarget.files?.[0];e.currentTarget.value='';if(!file)return;if(file.size>180000){setNotice('Tệp vượt giới hạn.');return;}try{const next=importEditedScene(await file.text(),catalog);if(next)apply(next);else setNotice('Tệp cảnh không hợp lệ.');}catch{setNotice('Không đọc được tệp.');}}}/>
    <button type='button' onClick={async()=>{try{await navigator.clipboard.writeText(serializeEditedScene(current));setNotice('Đã sao chép cảnh. Có thể gửi JSON cho AI để tiếp tục chỉnh sửa.');}catch{setNotice('Không sao chép được. Hãy lưu JSON.');}}}>Sao chép cảnh</button>
    <button type='button' onClick={()=>{apply(spec);setTransformMode(null);}}>Khôi phục gốc</button>
   </>}
  </div>
  <div className={open?'tomni-scene-editor-grid':''}>
   {open&&<aside className='tomni-scene-editor-panel' data-export-ignore='true'>
    <strong>Đối tượng ({current.assets.length}/24)</strong>
    <div className='tomni-scene-editor-objects'>{current.assets.map(asset=><button key={asset.id} type='button' aria-pressed={asset.id===selected.id} onClick={()=>setSelectedId(asset.id)}>{asset.label??asset.id}<small>{findSceneAsset(catalog,asset.asset)?.reference?.title??asset.asset}</small></button>)}</div>
    <label className='tomni-scene-editor-field'>Mô hình<select aria-label='Mô hình mới' value={newAsset} onChange={e=>setNewAsset(e.target.value)}>{catalog.assets.map(asset=><option key={asset.id} value={asset.id}>{asset.reference?.title??asset.id}{asset.reference?' · tham chiếu thật':' · minh họa'}</option>)}</select></label>
    <button type='button' disabled={current.assets.length>=24} onClick={()=>{const next=editScene(current,{kind:'asset-add',asset:newAsset},catalog);if(next){apply(next);setSelectedId(next.assets.at(-1)!.id);}else setNotice('Không thêm được vật thể.');}}>Thêm vật thể</button>
    <button type='button' disabled={current.assets.length<=1} onClick={()=>edit({kind:'asset-remove',id:selected.id})}>Xóa vật thể</button>
   </aside>}
   <div className='tomni-scene-editor-preview'><SceneStage3D spec={open?current:quickScene} previewTime={open?(mode==='object'?0:time):undefined} editor={open&&mode==='object'&&transformMode?{selectedId:selected.id,mode:transformMode,onCommit:patch=>assetPatch(patch)}:undefined}/></div>
   {open&&<aside className='tomni-scene-editor-panel' data-export-ignore='true'>
    <div className='tomni-scene-editor-tabs'>{(['object','keyframe','camera','world'] as const).map(tab=><button key={tab} type='button' aria-pressed={mode===tab} onClick={()=>{setMode(tab);setTransformMode(null);}}>{{object:'Vật thể',keyframe:'Keyframe',camera:'Camera',world:'Cảnh'}[tab]}</button>)}</div>
    {mode==='object'&&<>
     <strong>{selected.label??selected.id}</strong>
     <div className='tomni-scene-editor-tabs'>{(['translate','rotate','scale'] as const).map(tool=><button key={tool} type='button' aria-pressed={transformMode===tool} onClick={()=>setTransformMode(transformMode===tool?null:tool)}>{{translate:'Di chuyển',rotate:'Xoay',scale:'Co giãn'}[tool]}</button>)}</div>
     <VectorFields label='Vị trí' value={selected.at} min={-50} max={50} onCommit={at=>assetPatch({at})}/>
     <VectorFields label='Góc xoay' value={selected.rotation} min={-360} max={360} onCommit={rotation=>assetPatch({rotation})}/>
     <VectorFields label='Kích thước' value={selected.scale} min={0.05} max={20} onCommit={scale=>assetPatch({scale})}/>
     <label className='tomni-scene-editor-field'>Màu vật thể<input aria-label='Màu vật thể' type='color' value={selected.color??'#ffffff'} onChange={e=>assetPatch({color:e.target.value})}/></label>
     <button type='button' onClick={()=>assetPatch({color:undefined})}>Màu gốc</button>
     {entry?.reference&&<small>{entry.reference.credit} · Mô hình tham chiếu chuẩn hóa</small>}
     <label className='tomni-scene-editor-field'>Vật lý<select aria-label='Loại vật lý' value={body?.type??'fixed'} onChange={e=>setBody(e.target.value as Scene3DBody['type'])}><option value='fixed'>Cố định</option><option value='kinematic'>Theo chuyển động</option><option value='dynamic' disabled={entry?.staticOnly||entry?.collider.shape==='none'}>Chịu lực</option></select></label>
     <Numeric label='Độ nảy' value={body?.material?.restitution??0.3} min={0} max={1} onCommit={n=>setBody(undefined,n)}/>
     <Numeric label='Ma sát' value={body?.material?.friction??0.7} min={0} max={2} onCommit={n=>setBody(undefined,undefined,n)}/>
     {body?.type==='dynamic'&&<VectorFields label='Vận tốc đầu' value={velocity} min={-100} max={100} onCommit={v=>setBody(undefined,undefined,undefined,v)}/>}
    </>}
    {mode==='keyframe'&&<>
      {body?.type==='dynamic'&&<small>Vật chịu lực ưu tiên vật lý sau khi được thả; dùng chế độ Theo chuyển động để điều khiển hoàn toàn bằng keyframe.</small>}
      <VectorFields label='Vị trí mốc' value={pose.position} min={-50} max={50} onCommit={position=>setFrame({position})}/>
      <VectorFields label='Góc xoay mốc' value={pose.rotationDeg} min={-10800} max={10800} onCommit={rotation=>setFrame({rotation})}/>
      <VectorFields label='Kích thước mốc' value={pose.scale} min={0.05} max={20} onCommit={scale=>setFrame({scale})}/>
      <button type='button' onClick={()=>setFrame()}>Lưu keyframe tại {time.toFixed(2)}s</button><button type='button' disabled={!activeFrame} onClick={()=>edit({kind:'keyframe-remove',id:selected.id,at:time})}>Xóa keyframe</button>
    </>}
    {mode==='camera'&&<>
     <Numeric label='Góc camera' value={shot.yawDeg} min={-360} max={360} onCommit={yawDeg=>setShot({yawDeg})}/>
     <Numeric label='Độ cao camera' value={shot.pitchDeg} min={-10} max={85} onCommit={pitchDeg=>setShot({pitchDeg})}/>
     <Numeric label='Khoảng cách' value={shot.distance} min={2} max={40} onCommit={distance=>setShot({distance})}/>
     <label className='tomni-scene-editor-field'>Theo dõi<select aria-label='Camera theo dõi' value={shot.target??''} onChange={e=>setShot({mode:e.target.value?'follow':'orbit',target:e.target.value||undefined})}><option value=''>Tâm cảnh</option>{current.assets.map(asset=><option value={asset.id} key={asset.id}>{asset.label??asset.id}</option>)}</select></label>
     <button type='button' onClick={()=>setShot()}>Lưu mốc camera</button><button type='button' disabled={current.camera.length<=1||!current.camera.some(c=>c.at===time)} onClick={()=>edit({kind:'camera-remove',at:time})}>Xóa mốc camera</button>
    </>}
    {mode==='world'&&<>
     <VectorFields label='Trọng lực' value={current.physics?.gravity??[0,-9.81,0]} min={-50} max={50} onCommit={gravity=>edit({kind:'gravity',gravity})}/>
     <label className='tomni-scene-editor-field'>Môi trường<select aria-label='Môi trường' value={current.environment.preset} onChange={e=>edit({kind:'environment',environment:{...current.environment,preset:e.target.value as Scene3DSpec['environment']['preset']}})}>{ENVIRONMENT_PRESETS.map(preset=><option key={preset} value={preset}>{{lab:'Phòng thí nghiệm',space:'Không gian',abstract:'Trừu tượng',outdoor:'Ngoài trời',launchpad:'Bệ phóng',ocean:'Đại dương',underwater:'Dưới nước',forest:'Rừng',workshop:'Xưởng',desert:'Sa mạc'}[preset]}</option>)}</select></label>
     {(['grid','axes'] as const).map(key=><label key={key}><input type='checkbox' checked={current.environment[key]} onChange={e=>edit({kind:'environment',environment:{...current.environment,[key]:e.target.checked}})}/>{key==='grid'?'Lưới':'Trục tọa độ'}</label>)}
    </>}
   </aside>}
  </div>
     {!open&&Boolean(current.controls?.length)&&<div className='tomni-scene-quick-controls' data-export-ignore='true'>
    <div className='tomni-rich-ui-motion-controls'><strong>Thông số mô phỏng</strong><button type='button' onClick={()=>setQuickValues({})}>Đặt lại thông số</button></div>
    {current.controls?.map(control=><label key={control.id} className='tomni-scene-quick-control'><span>{control.label}<strong>{Number(controlValue(quickScene,control).toFixed(3))} {control.unit??''}</strong></span><input aria-label={control.label} type='range' min={control.min} max={control.max} step={control.step} value={controlValue(quickScene,control)} onChange={e=>{const value=Number(e.target.value);if(Number.isFinite(value)&&value>=control.min&&value<=control.max)setQuickValues(old=>({...old,[control.id]:value}));}}/></label>)}
    <small>Thay đổi thông số sẽ chạy lại trạng thái vật lý từ đầu, không tải lại file 3D.</small>
   </div>}
   {open&&<div className='tomni-scene-editor-panel' data-export-ignore='true'><strong>Mốc chỉnh sửa · {time.toFixed(2)}s / {current.durationSec}s</strong>
   <input aria-label='Thời điểm chỉnh sửa' type='range' min={0} max={current.durationSec} step={0.01} value={time} onChange={e=>setTime(Number(e.target.value))}/>
   <div className='tomni-scene-editor-tabs'>{Array.from(new Set([0,current.durationSec,...(current.keyframes??[]).filter(k=>k.target===selected.id).map(k=>k.at),...current.camera.map(c=>c.at)])).sort((a,b)=>a-b).map(mark=><button type='button' key={mark} aria-pressed={time===mark} onClick={()=>setTime(mark)}>{Number(mark.toFixed(2))}s</button>)}</div>
   <small>Chỉnh sửa tạo bản sao trong khung chat; lưu JSON để dùng lại sau khi đóng cuộc trò chuyện.</small>{notice&&<p role='status'>{notice}</p>}
  </div>}
 </div>;
};
export default SceneEditor;
