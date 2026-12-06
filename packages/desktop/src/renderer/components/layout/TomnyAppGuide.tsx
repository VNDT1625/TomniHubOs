import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ipcBridge } from '@/common';
import { isElectronDesktop } from '@/renderer/utils/platform';

type Guide={id:string;flow:'close_to_tray'|'sign_out'|'sign_in';expiresAt:number};
const flows = {
  close_to_tray:[{target:'settings.close_to_tray',text:'Bật chế độ đóng cửa sổ thì thu xuống khay.',automatic:true}],
  sign_out:[{target:'account.sign_out',text:'Bạn tự chọn Đăng xuất. Đây là thao tác nhạy cảm.',automatic:false}],
  sign_in:[{target:'account.sign_in_identity',text:'Tự nhập thông tin tài khoản trong app.',automatic:false},{target:'account.sign_in_submit',text:'Tự nhập mật khẩu và bấm Đăng nhập. Không gửi mật khẩu hoặc OTP cho Agent.',automatic:false}],
} as const;

export default function TomnyAppGuide(){
  const navigate=useNavigate();
  const [guide,setGuide]=useState<Guide|null>(null);
  const [index,setIndex]=useState(0);
  const [paused,setPaused]=useState(false);
  const [rect,setRect]=useState<{left:number;top:number;width:number;height:number}|null>(null);
  const [error,setError]=useState('');
  const [working,setWorking]=useState(false);
  const panel=useRef<HTMLDivElement>(null);
  const guideRef=useRef<Guide|null>(null);
  const report=(g:Guide,state:'displayed'|'paused'|'manual'|'skipped'|'completed'|'target_missing')=>{
    void ipcBridge.systemSettings.appGuideReport.invoke({id:g.id,state}).catch(()=>{});
  };
  useEffect(()=>{
    if(!isElectronDesktop())return;
    return ipcBridge.systemSettings.appGuideChanged.on(g=>{
      guideRef.current=g;
      setGuide(g);setIndex(0);setPaused(false);setRect(null);setError('');
      if(g)void navigate(g.flow==='close_to_tray'?'/settings/system':g.flow==='sign_out'?'/account':'/login');
    });
  },[navigate]);
  const step=guide?flows[guide.flow][index]:undefined;
  useEffect(()=>{
    if(!guide||!step||paused)return;
    let shown=false;
    let lastElement:Element|null=null;
    const update=()=>{
      if(Date.now()>=guide.expiresAt){setGuide(null);return;}
      const matches=document.querySelectorAll('[data-tomny-guide="'+step.target+'"]');
      const node=matches.length===1?matches[0]:null;
      if(node&&node!==lastElement){lastElement=node;node.scrollIntoView({block:'nearest',inline:'nearest'});}
      const b=node?.getBoundingClientRect();
      if(!b||b.width<=0||b.height<=0||b.bottom<0||b.top>innerHeight){setRect(null);return;}
      setRect({left:b.left,top:b.top,width:b.width,height:b.height});
      if(!shown){shown=true;report(guide,'displayed');}
    };
    update();
    const timer=window.setInterval(update,200);
    const onPointer=(e:PointerEvent)=>{
      if(!e.isTrusted||panel.current?.contains(e.target as Node))return;
      setPaused(true);setRect(null);report(guide,'paused');
    };
    // Virtual pointer is CSS only. Real user pointer always takes precedence.
    window.addEventListener('pointermove',onPointer,true);
    window.addEventListener('pointerdown',onPointer,true);
    return()=>{clearInterval(timer);window.removeEventListener('pointermove',onPointer,true);window.removeEventListener('pointerdown',onPointer,true);};
  },[guide,step,paused]);
  useEffect(()=>{
    if(!guide)return;
    const timeout=window.setTimeout(()=>setGuide(null),Math.max(0,guide.expiresAt-Date.now()));
    return()=>clearTimeout(timeout);
  },[guide]);
  if(!guide||!step)return null;
  const dismiss=(state:'skipped'|'completed')=>{report(guide,state);guideRef.current=null;setGuide(null);};
  const manual=()=>{
    report(guide,'manual');
    if(index+1<flows[guide.flow].length){setIndex(i=>i+1);setPaused(false);}else{setPaused(true);setRect(null);}
  };
  const apply=async()=>{
    if(!step.automatic||working||guideRef.current?.id!==guide.id)return;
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
      <strong>Tomny Guide · Bước {index+1}/{flows[guide.flow].length}</strong>
      <p>{paused?'Đã tạm dừng — bạn đang điều khiển.':!rect?'Đang tìm phần tử giao diện…':step.text}</p>
      {error&&<p role='alert'>{error}</p>}
      <div style={{display:'flex',gap:6,flexWrap:'wrap'}}>
        {paused?<button onClick={()=>setPaused(false)}>Tiếp tục Guide</button>:<>
          <button disabled={!step.automatic||!rect||working} onClick={()=>void apply()}>Làm giúp tôi</button>
          <button onClick={manual}>Tôi tự làm</button>
        </>}
        <button onClick={()=>dismiss('skipped')}>Bỏ qua</button>
      </div>
    </div>
  </>;
}
