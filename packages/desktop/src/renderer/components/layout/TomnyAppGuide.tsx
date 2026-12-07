import React, { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ipcBridge } from '@/common';
import { isElectronDesktop } from '@/renderer/utils/platform';
import { type AppGuide, type GuideReport, type GuideReportState } from '@/common/config/settingsGuideRegistry';

const flows = {
  close_to_tray:[{target:'settings.close_to_tray',text:'Bật chế độ đóng cửa sổ thì thu xuống khay.',automatic:true}],
  sign_out:[{target:'account.sign_out',text:'Bạn tự chọn Đăng xuất. Đây là thao tác nhạy cảm.',automatic:false}],
  sign_in:[{target:'account.sign_in_identity',text:'Tự nhập thông tin tài khoản trong app.',automatic:false},{target:'account.sign_in_submit',text:'Tự nhập mật khẩu và bấm Đăng nhập. Không gửi mật khẩu hoặc OTP cho Agent.',automatic:false}],
} as const;
type Step={target:string;text:string;automatic:boolean;fallback?:string};
const routeFor=(guide:AppGuide)=>guide.route??(guide.flow==='close_to_tray'?'/settings/system':guide.flow==='sign_out'?'/account':'/login');
const stepsFor=(guide:AppGuide):readonly Step[]=>guide.flow==='settings_target'||guide.flow==='settings_action'
  ? [{target:guide.targetId??'',fallback:guide.fallbackTarget,text:guide.instruction??'Đây là mục cài đặt được yêu cầu. Bạn tự thao tác trong ứng dụng.',automatic:false}]
  : guide.flow==='settings_validate'?[]:flows[guide.flow];
/** Compare values, never build a CSS selector from a caller-supplied string or read DOM input values. */
export const guideMatches=(id:string,root:ParentNode=document):Element[]=>
  Array.from(root.querySelectorAll('[data-tomny-guide]')).filter(node=>node.getAttribute('data-tomny-guide')===id);
export const inspectGuideTargets=(guide:AppGuide,pathname:string,root:ParentNode=document)=>({
  routeMatches:pathname===routeFor(guide),
  targets:(guide.targetIds??[]).map(({targetId,fallbackTarget})=>({
    targetId,count:guideMatches(targetId,root).length,fallbackCount:guideMatches(fallbackTarget,root).length
  })),
});

export default function TomnyAppGuide(){
  const navigate=useNavigate();
  const {pathname}=useLocation();
  const [guide,setGuide]=useState<AppGuide|null>(null);
  const [index,setIndex]=useState(0);
  const [paused,setPaused]=useState(false);
  const [rect,setRect]=useState<{left:number;top:number;width:number;height:number}|null>(null);
  const [error,setError]=useState('');
  const [working,setWorking]=useState(false);
  const [fallback,setFallback]=useState(false);
  const panel=useRef<HTMLDivElement>(null);
  const guideRef=useRef<AppGuide|null>(null);
  const report=(g:AppGuide,state:GuideReportState,validation?:GuideReport['validation'])=>{
    void ipcBridge.systemSettings.appGuideReport.invoke({id:g.id,state,...(validation?{validation}:{})}).catch(()=>{});
  };
  useEffect(()=>{
    if(!isElectronDesktop())return;
    return ipcBridge.systemSettings.appGuideChanged.on(g=>{
      guideRef.current=g;
      setGuide(g);setIndex(0);setPaused(false);setRect(null);setError('');setFallback(false);
      if(g)void navigate(routeFor(g));
    });
  },[navigate]);
  const steps=guide?stepsFor(guide):[];
  // Keep a stable step for a guide across animation frames.
  const step=React.useMemo(()=>guide?stepsFor(guide)[index]:undefined,[guide,index]);
  useEffect(()=>{
    if(!guide||guide.flow!=='settings_validate')return;
    const started=Date.now();
    const inspect=()=>{
      const snapshot=inspectGuideTargets(guide,pathname);
      const tabFound=snapshot.targets.some(t=>t.targetId.endsWith('.tab')&&t.count>0);
      if((snapshot.routeMatches&&tabFound&&Date.now()-started>=800)||Date.now()-started>=3500){
        report(guide,'validated',snapshot);guideRef.current=null;setGuide(null);
      }
    };
    const timer=window.setInterval(inspect,150);
    return()=>clearInterval(timer);
  },[guide,pathname]);
  useEffect(()=>{
    if(!guide||!step||paused)return;
    let shown=false,reportedMissing=false;
    let lastElement:Element|null=null;
    const started=Date.now();
    const update=()=>{
      if(Date.now()>=guide.expiresAt){setGuide(null);return;}
      const correctRoute=pathname===routeFor(guide);
      const matches=correctRoute?guideMatches(step.target):[];
      // Never choose among duplicates. Only use a known tab anchor as a navigation fallback,
      // explicitly report target_missing instead of claiming the exact control was found.
      const fallbackMatches=correctRoute&&step.fallback&&matches.length===0&&Date.now()-started>1600?guideMatches(step.fallback):[];
      const usingFallback=matches.length===0&&fallbackMatches.length===1;
      const node=matches.length===1?matches[0]:usingFallback?fallbackMatches[0]:null;
      setFallback(usingFallback);
      if(node&&node!==lastElement){lastElement=node;node.scrollIntoView?.({block:'nearest',inline:'nearest'});}
      const b=node?.getBoundingClientRect();
      if(!b||b.width<=0||b.height<=0||b.bottom<0||b.top>innerHeight){
        setRect(null);
        if(Date.now()-started>3500&&!reportedMissing){reportedMissing=true;report(guide,'target_missing');}
        return;
      }
      setRect({left:b.left,top:b.top,width:b.width,height:b.height});
      if(usingFallback){if(!reportedMissing){reportedMissing=true;report(guide,'target_missing');}}
      else if(!shown){shown=true;report(guide,'displayed');}
    };
    update();
    const timer=window.setInterval(update,200);
    const onPointer=(e:PointerEvent)=>{
      if(!e.isTrusted||panel.current?.contains(e.target as Node))return;
      setPaused(true);setRect(null);report(guide,'paused');
    };
    window.addEventListener('pointermove',onPointer,true);
    window.addEventListener('pointerdown',onPointer,true);
    return()=>{clearInterval(timer);window.removeEventListener('pointermove',onPointer,true);window.removeEventListener('pointerdown',onPointer,true);};
  },[guide,step,paused,pathname]);
  useEffect(()=>{
    if(!guide)return;
    const timeout=window.setTimeout(()=>setGuide(null),Math.max(0,guide.expiresAt-Date.now()));
    return()=>clearTimeout(timeout);
  },[guide]);
  if(!guide||!step)return null;
  const dismiss=(state:'skipped'|'completed')=>{report(guide,state);guideRef.current=null;setGuide(null);};
  const manual=()=>{
    report(guide,'manual');
    if(index+1<steps.length){setIndex(i=>i+1);setPaused(false);}else{setPaused(true);setRect(null);}
  };
  const apply=async()=>{
    if(!step.automatic||working||fallback||guideRef.current?.id!==guide.id)return;
    setWorking(true);setError('');
    try{
      await ipcBridge.systemSettings.setCloseToTray.invoke({enabled:true});
      if(!(await ipcBridge.systemSettings.getCloseToTray.invoke()))throw Error('readback');
      dismiss('completed');
    }catch{setError('Không lưu được cài đặt. Hãy thử lại trong Settings.');}
    finally{setWorking(false);}
  };
  const left=rect?Math.min(Math.max(12,rect.left),Math.max(12,innerWidth-320)):Math.max(12,innerWidth-320);
  const top=rect?Math.min(rect.top+rect.height+14,Math.max(12,innerHeight-190)):80;
  return <>
    {!paused&&rect&&<div aria-hidden='true' style={{position:'fixed',left:rect.left-5,top:rect.top-5,width:rect.width+10,height:rect.height+10,border:'2px solid #38bdf8',borderRadius:12,boxShadow:'0 0 0 5px #38bdf844,0 0 20px #38bdf8',pointerEvents:'none',zIndex:2147483000}}/>}
    {!paused&&rect&&<div aria-hidden='true' style={{position:'fixed',left:rect.left+rect.width/2,top:rect.top+rect.height/2,zIndex:2147483001,pointerEvents:'none',color:'#38bdf8',fontSize:25,transition:'left .24s ease, top .24s ease'}}>➤</div>}
    <div ref={panel} role='dialog' aria-label='Tomny Guide' style={{position:'fixed',left,top,width:300,maxWidth:'calc(100vw - 24px)',zIndex:2147483002,padding:14,border:'1px solid #38bdf8',borderRadius:12,background:'#0b1425',color:'#f8fafc',boxShadow:'0 8px 24px #0006',fontSize:13}}>
      <strong>Tomny Guide · Bước {index+1}/{steps.length}</strong>
      <p>{paused?'Đã tạm dừng — bạn đang điều khiển.':fallback?'Chưa tìm thấy đúng nút. Hãy tìm trong tab này. '+step.text:!rect?'Đang tìm phần tử giao diện… '+step.text:step.text}</p>
      {error&&<p role='alert'>{error}</p>}
      <div style={{display:'flex',gap:6,flexWrap:'wrap'}}>
        {paused?<button onClick={()=>setPaused(false)}>Tiếp tục Guide</button>:<>
          <button disabled={!step.automatic||!rect||working||fallback} onClick={()=>void apply()}>Làm giúp tôi</button>
          <button onClick={manual}>Tôi tự làm</button>
        </>}
        {!step.automatic&&<button onClick={()=>dismiss('completed')}>Đóng hướng dẫn</button>}
        <button onClick={()=>dismiss('skipped')}>Bỏ qua</button>
      </div>
    </div>
  </>;
}
