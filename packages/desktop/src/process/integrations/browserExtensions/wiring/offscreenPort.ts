import type { BrowserWindow,Session } from 'electron';
import type {OffscreenPort} from '@process/integrations/browserExtensions/api/groups/ui/offscreen';
export const createOffscreenPort=(profile:Session,Window:typeof BrowserWindow):OffscreenPort&{dispose:()=>void}=>{
  const windows=new Map<string,{window:BrowserWindow;timer:ReturnType<typeof setTimeout>}>();
  const close=(id:string):void=>{
    const entry=windows.get(id);if(!entry)return;
    windows.delete(id);clearTimeout(entry.timer);
    if(!entry.window.isDestroyed())entry.window.destroy();
  };
  return {
    exists:id=>{const entry=windows.get(id);return !!entry&&!entry.window.isDestroyed();},
    close,
    open:async(id,url)=>{
      if(windows.has(id)||windows.size>=16)throw new Error('Offscreen document capacity exceeded.');
      const own=new URL(url);
      if(own.protocol!=='chrome-extension:'||own.hostname!==id)throw new Error('Invalid offscreen origin.');
      const window=new Window({show:false,skipTaskbar:true,focusable:false,width:640,height:480,
        webPreferences:{session:profile,contextIsolation:true,nodeIntegration:false,sandbox:true,webviewTag:false,backgroundThrottling:false}});
      const entry={window,timer:setTimeout(()=>close(id),5*60_000)};
      windows.set(id,entry);
      window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
      window.webContents.on('will-navigate',(event)=>event.preventDefault());
      window.webContents.on('will-redirect',(event)=>event.preventDefault());
      window.webContents.on('will-attach-webview',event=>event.preventDefault());
      window.once('closed',()=>{if(windows.get(id)===entry){windows.delete(id);clearTimeout(entry.timer);}});
      const timeout=setTimeout(()=>{if(windows.get(id)===entry)close(id);},10_000);
      try{
        await window.loadURL(url);
        if(windows.get(id)!==entry||window.isDestroyed()||window.webContents.getURL()!==url)throw new Error('Offscreen load interrupted.');
      }catch(error){if(windows.get(id)===entry)close(id);throw error;}
      finally{clearTimeout(timeout);}
    },
    dispose:()=>{for(const id of windows.keys())close(id);},
  };
};
