/**
 * Read-only localhost web UI for Omni Monitor.
 * Opening the dashboard does not start/stop Desktop or the MCP Gateway.
 * All routes carry an ephemeral capability path and listen on IPv4 loopback only.
 */
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { spawn } from 'node:child_process';
import * as path from 'node:path';

export type OmniWebHandle = {
  url: string;
  close: () => Promise<void>;
};

type MonitorWebOptions = {
  rootPath: string;
  port?: number;
  openBrowser?: boolean;
  log?: (message: string) => void;
};

// Preserve JS regexp escapes in inline browser code; normal template strings turn /\\/$/ into a broken // comment.
const html = String.raw`<!doctype html>
<html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Omni Monitor · Tomny</title>
<style>
:root{color-scheme:dark;font-family:Inter,Segoe UI,Arial,sans-serif;background:#0b1018;color:#e5ebf6}
*{box-sizing:border-box}body{margin:0}button,input{font:inherit}
button{cursor:pointer}.header{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:19px 25px;background:#101721;border-bottom:1px solid #263140;flex-wrap:wrap}
.brand{display:flex;align-items:center;gap:13px}.logo{display:grid;place-items:center;background:#385fc1;border-radius:12px;width:42px;height:42px;font-size:20px;font-weight:800}
h1{font-size:20px;margin:0;font-weight:700;letter-spacing:-.5px}small,.muted{color:#9eabc1}.header .muted{font-size:12px}
.live{display:flex;align-items:center;gap:7px;color:#b8d5c1;font-size:13px}.dot{height:8px;width:8px;border-radius:50%;background:#38c983;box-shadow:0 0 0 4px #38c9831e}
.metrics{display:flex;gap:10px;padding:16px 25px;flex-wrap:wrap}
.metric{background:#151e2a;border:1px solid #263140;border-radius:12px;padding:12px 17px;min-width:144px;display:flex;justify-content:space-between;gap:18px;align-items:center}
.metric b{font-size:19px}.metric span{font-size:12px;color:#9eabc1}
.toolbar{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:0 25px 14px;flex-wrap:wrap}
.tabs{display:flex;gap:5px;background:#151e29;border-radius:12px;padding:4px}
.tab{border:0;background:transparent;color:#aab5c7;border-radius:9px;padding:9px 16px;font-size:13px;font-weight:600}
.tab.active{background:#304d85;color:white}
.search{background:#151e29;border:1px solid #314056;border-radius:9px;padding:10px 13px;color:#edf3ff;min-width:260px;outline:0}
.search:focus{border-color:#638ce8}.main{display:grid;grid-template-columns:minmax(215px,25%) minmax(290px,31%) minmax(320px,44%);gap:13px;padding:0 25px 22px;height:calc(100vh - 216px);min-height:480px}
.panel{display:flex;flex-direction:column;overflow:hidden;border:1px solid #273444;background:#131b26;border-radius:14px;min-height:160px}
.panel-head{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:14px 15px;border-bottom:1px solid #263344}
.panel-head h2{margin:0;font-size:13px;letter-spacing:.1px}.panel-head span{font-size:12px;color:#8a9cb4}
.items{overflow:auto;flex:1;padding:8px}.item{width:100%;border:1px solid transparent;border-radius:10px;padding:12px 10px;text-align:left;color:#dbe5f3;background:none;display:block;margin-bottom:3px}
.item:hover{background:#1d2a3c}.item.selected{background:#1e3554;border-color:#385783}
.row{display:flex;align-items:center;justify-content:space-between;gap:9px}.item-title{font-size:13px;font-weight:650;overflow-wrap:anywhere}.item-sub{font-size:11px;color:#92a4ba;margin-top:7px;overflow-wrap:anywhere}
.pill{font-size:10px;border-radius:6px;padding:3px 6px;color:#b8cbdf;background:#2b394c;white-space:nowrap;font-weight:700}
.pill.running{color:#84c4ff;background:#213f59}.pill.done{color:#82deae;background:#21443a}.pill.failed,.pill.suspect{color:#ffaeaa;background:#572c35}.pill.waiting{color:#f5da90;background:#554a2e}
.detail-scroll{overflow:auto;padding:17px;flex:1}.kv{display:flex;gap:15px;flex-wrap:wrap;margin:9px 0 20px;color:#a9b7cc;font-size:12px}
.blocktitle{display:flex;justify-content:space-between;align-items:center;margin:18px 0 8px;font-size:12px;font-weight:700;color:#adc5ef}
.copy{border:1px solid #435775;background:#1b2a3d;border-radius:7px;color:#cbdcf3;padding:5px 9px;font-size:11px}
pre{background:#0c131c;border:1px solid #26384e;border-radius:10px;color:#c6d9f2;padding:15px;font:12px/1.65 Consolas,Monaco,monospace;white-space:pre-wrap;overflow-wrap:anywhere;min-height:80px}
.empty{padding:35px 17px;color:#91a2ba;text-align:center;font-size:13px;line-height:1.8}
.notice{color:#92a4b9;font-size:11px;border-top:1px solid #263344;padding:10px 15px}
.footer{padding:0 25px 18px;font-size:11px;color:#8899b0}
.compat{margin:0 25px 13px;border:1px solid #6b5131;background:#302518;color:#f2d19e;padding:12px 15px;border-radius:10px;font-size:13px;line-height:1.5}
.compat[hidden]{display:none}
@media(max-width:1040px){.main{grid-template-columns:1fr 1fr;height:auto}.panel:last-child{grid-column:1/-1;min-height:320px}.items{max-height:390px}}
@media(max-width:620px){.main{display:flex;flex-direction:column;padding:0 10px 12px}.header,.toolbar,.metrics{padding-left:12px;padding-right:12px}.search{width:100%}.panel{min-height:220px}.items{max-height:240px}.detail-scroll{max-height:510px}}
</style></head>
<body>
<header class="header"><div class="brand"><div class="logo">T</div><div><h1>Omni Monitor</h1><div class="muted">Quan sát Session · Tool · Traffic</div></div></div><div class="live"><span class="dot"></span><span id="health">Đang kết nối dữ liệu...</span></div></header>
<div class="metrics"><div class="metric"><span>MCP Sessions</span><b id="countSessions">—</b></div><div class="metric"><span>Tool đang chạy</span><b id="countRunning">—</b></div><div class="metric"><span>Lỗi</span><b id="countErrors">—</b></div><div class="metric"><span>Nghi treo</span><b id="countSuspect">—</b></div></div>
<div id="compatNotice" class="compat" hidden role="status"></div>
<div class="toolbar"><nav class="tabs"><button class="tab active" data-view="sessions">Phiên & Tool</button><button class="tab" data-view="traffic">Traffic</button><button class="tab" data-view="desktop">Desktop</button></nav><input id="search" class="search" type="search" placeholder="Tìm session, tên tool, thao tác..." aria-label="Tìm kiếm"></div>
<main class="main"><section class="panel"><div class="panel-head"><h2 id="leftTitle">Sessions</h2><span id="leftCount"></span></div><div class="items" id="left"></div></section><section class="panel"><div class="panel-head"><h2 id="middleTitle">Lịch sử tool</h2><span id="middleCount"></span></div><div class="items" id="middle"></div></section><section class="panel"><div class="panel-head"><h2 id="rightTitle">Chi tiết Input / Output</h2><span id="rightStatus"></span></div><div class="detail-scroll" id="detail"></div><div class="notice">Chỉ xem dữ liệu nội bộ đã che bí mật. Không điều khiển Agent hoặc thực thi công cụ.</div></section></main>
<div class="footer">Làm mới tự động mỗi 1,5 giây · Kết nối chỉ ở 127.0.0.1 · Snapshot mới cần Gateway/Desktop đang chạy</div>
<script>
'use strict';
const state={view:'sessions',snapshot:{},selectedSession:null,selectedTool:null,selectedTraffic:null,query:''};
const $=id=>document.getElementById(id);
const el=(tag,cls,txt)=>{const node=document.createElement(tag);if(cls)node.className=cls;if(txt!==undefined)node.textContent=String(txt);return node;};
const clear=node=>node.replaceChildren();
const fmtTime=n=>n?new Date(n).toLocaleTimeString('vi-VN'):'—';
const fmtMs=n=>!Number.isFinite(n)?'—':n<1000?Math.max(0,Math.round(n))+'ms':Math.round(n/1000)+'s';
const status=(name,start,end)=>name==='running' && Date.now()-start>60000?'suspect':name||'waiting';
const shownStatus=x=>({running:'ĐANG CHẠY',done:'XONG',failed:'LỖI',waiting:'CHỜ',suspect:'NGHI TREO'}[x]||x.toUpperCase());
const short=(s,n=72)=>String(s||'').length>n?String(s).slice(0,n)+'…':String(s||'');
const matches=(...values)=>values.some(x=>String(x||'').toLocaleLowerCase().includes(state.query.toLocaleLowerCase()));
const legacyGateway=g=>!!g&&Array.isArray(g.sessions)&&g.sessions.some(s=>!Array.isArray(s.history));
const oldGatewayCount=g=>(g?.sessions||[]).reduce((sum,s)=>sum+(Number(s.completedCalls)||0),0);
function badge(label){return el('span','pill '+label,shownStatus(label));}
function item(title,subtitle,st,selected,onClick){
 const button=el('button','item'+(selected?' selected':''));button.type='button';
 const head=el('div','row');head.append(el('span','item-title',title));if(st)head.append(badge(st));
 button.append(head,el('div','item-sub',subtitle));button.addEventListener('click',onClick);return button;
}
function empty(node,label){node.append(el('div','empty',label));}
function renderDetail(title,statusText,input,output,extra,omitted){
 $('rightTitle').textContent=title;$('rightStatus').textContent=statusText;
 const body=$('detail');clear(body);
 const meta=el('div','kv',extra||'');body.append(meta);
 for(const entry of [['INPUT',input],['OUTPUT',output]]){
  const line=el('div','blocktitle'),label=el('span','',entry[0]),btn=el('button','copy','Sao chép');
  btn.addEventListener('click',()=>{navigator.clipboard?.writeText(String(entry[1])).then(()=>btn.textContent='Đã sao chép').catch(()=>btn.textContent='Không thể sao chép');});
  line.append(label,btn);body.append(line,el('pre','',entry[1]??'[Đang chờ]'));
 }
 if(omitted?.length)body.append(el('div','notice','Trường được ẩn: '+omitted.join(', ')));
}
function sessions(){
 $('leftTitle').textContent='MCP Sessions';$('middleTitle').textContent='Lịch sử tool';
 const all=state.snapshot.gateway?.sessions||[];
 const list=all.filter(s=>matches(s.chatName,s.clientName,s.sessionId,s.lastTool,(s.history||[]).map(t=>t.name).join(' '))).sort((a,b)=>b.lastSeenAt-a.lastSeenAt);
 $('leftCount').textContent=String(list.length);if(!list.some(s=>s.sessionId===state.selectedSession))state.selectedSession=list[0]?.sessionId||null;
 for(const sess of list){
  const st=status(sess.running?.length?'running':Date.now()-sess.lastSeenAt>300000?'away':'idle',sess.lastSeenAt);
  const count=Array.isArray(sess.history)?sess.history.length+' lượt lưu':String(sess.completedCalls||0)+' lượt đã gọi · thiếu lịch sử';
  $('left').append(item(sess.chatName||sess.clientName||'Không tên',short(sess.clientName||'MCP')+' · '+count,st,sess.sessionId===state.selectedSession,()=>{state.selectedSession=sess.sessionId;state.selectedTool=null;render();}));
 }
 if(!list.length)empty($('left'),'Chưa có session. Hãy bật Rescue Gateway và thử gọi tool mới.');
 const sel=all.find(x=>x.sessionId===state.selectedSession);
 const history=sel?.history||[];
 if(sel&&!Array.isArray(sel.history)){
  $('middleCount').textContent=(sel.completedCalls||0)+' lượt cũ';
  for(const tool of sel.running||[]){$('middle').append(item(tool.name,'Đang thực thi · '+fmtTime(tool.startedAt),'running',false,()=>{renderDetail(tool.name,'ĐANG CHẠY','[Gateway cũ chưa ghi input]','[Đang chờ — Gateway cũ chưa ghi output]','Bắt đầu '+fmtTime(tool.startedAt));}));}
  if(sel.lastTool){$('middle').append(item(sel.lastTool,'Tool cuối: '+fmtTime(sel.lastToolAt)+' · không có dữ liệu chi tiết',null,false,()=>{renderDetail(sel.lastTool,'CHỈ CÓ METADATA','[Gateway cũ chưa lưu input]','[Gateway cũ chưa lưu output]','Tên tool cuối cùng ghi nhận lúc '+fmtTime(sel.lastToolAt));}));}
  $('middle').append(el('div','empty','Gateway đang chạy phiên bản cũ: có '+(sel.completedCalls||0)+' lượt tool hoàn tất nhưng chưa ghi lịch sử input/output. Đợi các Agent đang chạy kết thúc rồi khởi động lại Gateway Rescue bằng code mới.'));
  if(!(sel.running||[]).length&&!sel.lastTool)empty($('detail'),'Gateway cũ chỉ có thống kê tổng số tool, không có lịch sử từng lệnh.');
  else empty($('detail'),'Chọn tên tool ở giữa để xem metadata còn có. Input/output cũ không thể khôi phục.');
  return;
 }
 $('middleCount').textContent=history.length+' lượt';
 const visible=history.filter(x=>matches(x.name,x.status,x.input?.preview,x.output?.preview));
 if(!visible.some(x=>x.id===state.selectedTool))state.selectedTool=visible[0]?.id??null;
 for(const t of visible){
  const st=status(t.status,t.startedAt,t.endedAt);
  $('middle').append(item(t.name,fmtTime(t.startedAt)+' · '+fmtMs((t.endedAt||Date.now())-t.startedAt),st,t.id===state.selectedTool,()=>{state.selectedTool=t.id;render();}));
 }
 if(!history.length)empty($('middle'),'Session chưa có tool được ghi sau khi khởi động Gateway mới. Hãy gọi một tool để kiểm tra.');
 else if(!visible.length)empty($('middle'),'Không tìm thấy tool phù hợp.');
 const call=history.find(x=>x.id===state.selectedTool);
 if(call)renderDetail(call.name,shownStatus(status(call.status,call.startedAt,call.endedAt)),call.input?.preview,call.output?.preview,'Bắt đầu '+fmtTime(call.startedAt)+'  ·  Thời lượng '+fmtMs((call.endedAt||Date.now())-call.startedAt)+'  ·  Call #'+call.id,call.input?.omitted);
 else empty($('detail'),'Click một tool để xem input/output đã được che dữ liệu nhạy cảm.');
}
function traffic(){
 $('leftTitle').textContent='Yêu cầu';$('middleTitle').textContent='Các bước xử lý';
 const rows=state.snapshot.traffic?.rows||[];
 const groups=new Map();for(const t of rows){if(!groups.has(t.requestId))groups.set(t.requestId,[]);groups.get(t.requestId).push(t);}
 const filtered=[...groups].filter(([id,items])=>matches(id,items.map(x=>x.operation).join(' '))).slice(0,100);
 $('leftCount').textContent=filtered.length+' yêu cầu';
 const keys=filtered.map(x=>x[0]);if(!keys.includes(state.selectedSession))state.selectedSession=keys[0]||null;
 for(const [id,items] of filtered)$('left').append(item(id,items.length+' sự kiện',status(items[0].status,items[0].startedAt),state.selectedSession===id,()=>{state.selectedSession=id;state.selectedTraffic=null;render();}));
 if(!filtered.length)empty($('left'),'Chưa có Traffic. Desktop phải đang chạy để ghi nhật ký Telegram.');
 const selectedRows=groups.get(state.selectedSession)||[];$('middleCount').textContent=selectedRows.length+' bước';
 if(!selectedRows.some(x=>x.id===state.selectedTraffic))state.selectedTraffic=selectedRows[0]?.id||null;
 for(const t of selectedRows)$('middle').append(item(t.operation,t.source+' · '+fmtMs(((t.status==='running'||t.status==='waiting')?Date.now():t.updatedAt)-t.startedAt),status(t.status,t.startedAt),state.selectedTraffic===t.id,()=>{state.selectedTraffic=t.id;render();}));
 const pick=selectedRows.find(x=>x.id===state.selectedTraffic);
 if(pick)renderDetail(pick.operation,shownStatus(status(pick.status,pick.startedAt)),JSON.stringify(pick.input||{},null,2),JSON.stringify(pick.output||{},null,2),'Request: '+pick.requestId+' · '+fmtTime(pick.startedAt));
 else empty($('detail'),'Chọn một bước xử lý để xem.');
}
function desktop(){
 $('leftTitle').textContent='Nguồn';$('middleTitle').textContent='Tác vụ Desktop';
 const rows=state.snapshot.active?.rows||[];
 const sources=[...new Set(rows.map(x=>x.source||'Khác'))].filter(x=>matches(x));
 $('leftCount').textContent=sources.length+' nguồn';
 if(!sources.includes(state.selectedSession))state.selectedSession=sources[0]||null;
 for(const source of sources)$('left').append(item(source,rows.filter(x=>x.source===source).length+' tác vụ',null,state.selectedSession===source,()=>{state.selectedSession=source;state.selectedTool=null;render();}));
 if(!sources.length)empty($('left'),'Desktop chưa chạy hoặc chưa gửi dữ liệu hoạt động.');
 const filtered=rows.filter(x=>x.source===state.selectedSession&&matches(x.name,x.step,x.status));$('middleCount').textContent=filtered.length+' mục';
 if(!filtered.some((_,i)=>String(i)===state.selectedTool))state.selectedTool=filtered.length?'0':null;
 filtered.forEach((x,i)=>$('middle').append(item(x.name,x.step||'Không có bước',status(x.status,x.updatedAt),state.selectedTool===String(i),()=>{state.selectedTool=String(i);render();})));
 const one=filtered[Number(state.selectedTool)];if(one)renderDetail(one.name,one.status,JSON.stringify({source:one.source,name:one.name},null,2),JSON.stringify({step:one.step,status:one.status,updatedAt:one.updatedAt},null,2),'Cập nhật '+fmtTime(one.updatedAt));
 else empty($('detail'),'Chọn một tác vụ Desktop.');
}
function render(){
 document.querySelectorAll('.tab').forEach(b=>b.classList.toggle('active',b.dataset.view===state.view));
 clear($('left'));clear($('middle'));clear($('detail'));$('rightStatus').textContent='';$('rightTitle').textContent='Chi tiết Input / Output';
 if(state.view==='sessions')sessions();else if(state.view==='traffic')traffic();else desktop();
 const gateway=state.snapshot.gateway,traffic=state.snapshot.traffic;
 const sessionsCount=gateway?.sessions?.length||0;
 $('countSessions').textContent=sessionsCount;
 $('countRunning').textContent=(gateway?.sessions||[]).reduce((sum,s)=>sum+(s.running?.length||0),0);
 $('countErrors').textContent=(gateway?.sessions||[]).reduce((sum,s)=>sum+(s.failedCalls||0),0);
 $('countSuspect').textContent=(gateway?.sessions||[]).reduce((sum,s)=>sum+(s.history||[]).filter(t=>t.status==='running'&&Date.now()-t.startedAt>60000).length,0)+(traffic?.rows||[]).filter(x=>x.status==='running'&&Date.now()-x.startedAt>60000).length;
 const legacy=legacyGateway(gateway);
 const notice=$('compatNotice');notice.hidden=!legacy;
 if(legacy)notice.textContent='⚠️ Gateway đang chạy chưa hỗ trợ lịch sử tool. Monitor thấy '+oldGatewayCount(gateway)+' lượt đã hoàn tất nhưng không có input/output. Khi các Agent đã hoàn tất, mở terminal tại thư mục dự án và chạy: node scripts/omni-mcp-sidecar.cjs stop; sau đó bun run omni:rescue. Không dừng Gateway khi đang có tool chạy. Chỉ các lượt tool mới sau restart mới có lịch sử chi tiết.';
 $('health').textContent=legacy?'Gateway cũ · Chưa có lịch sử tool':gateway&&Date.now()-gateway.updatedAt<15000?'Gateway đang cập nhật':gateway?'Gateway chưa có sự kiện mới':'Đang chờ Gateway';
}
let loading=false;
async function load(){
 if(loading)return;
 loading=true;
 try{
  const response=await fetch(location.pathname.replace(/\/$/,'')+'/api/state',{cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(5000)});
  if(!response.ok)throw new Error('API Monitor trả lỗi HTTP '+response.status);
  state.snapshot=await response.json();
  $('health').title='Cập nhật lúc '+fmtTime(Date.now());
  render();
 }catch(err){$('health').textContent='Lỗi tải dữ liệu Monitor: '+(err?.message||'Không có phản hồi');}
 finally{loading=false;}
}
document.querySelectorAll('.tab').forEach(button=>button.addEventListener('click',()=>{state.view=button.dataset.view;state.selectedSession=null;state.selectedTool=null;render();}));
$('search').addEventListener('input',e=>{state.query=e.target.value;render();});
load();setInterval(load,1500);
</script></body></html>`;

const readSnapshot = async (filepath: string): Promise<unknown | null> => {
  try {
    const raw = await readFile(filepath, 'utf8');
    if (raw.length > 4_000_000) return null;
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object' || !('version' in value) || value.version !== 1) return null;
    return value;
  } catch {
    return null;
  }
};

const openLocalBrowser = (url: string): void => {
  const executable = process.platform === 'win32' ? 'cmd.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  const argv = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  const child = spawn(executable, argv, { detached: true, stdio: 'ignore', windowsHide: true });
  child.on('error', () => {
    /* Browser is optional; terminal prints URL. */
  });
  child.unref();
};

export const startOmniMonitorWeb = async ({
  rootPath,
  port = 0,
  openBrowser = true,
  log = console.log,
}: MonitorWebOptions): Promise<OmniWebHandle> => {
  const secret = randomBytes(24).toString('hex');
  const base = '/monitor/' + secret;
  const files = {
    gateway: path.join(rootPath, '.omni-sidecar', 'omni-gateway-activity.json'),
    traffic: path.join(rootPath, '.omni-sidecar', 'omni-traffic.json'),
    active: path.join(rootPath, '.omni-sidecar', 'omni-active-activity.json'),
  };
  let actualPort = 0;
  const server: Server = createServer(async (req, res) => {
    const commonHeaders = {
      'Cache-Control': 'no-store, max-age=0',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      'Cross-Origin-Resource-Policy': 'same-origin',
    };
    const host = req.headers.host;
    const origin = req.headers.origin;
    if (
      req.method !== 'GET' ||
      host !== '127.0.0.1:' + actualPort ||
      (origin && origin !== 'http://127.0.0.1:' + actualPort) ||
      req.headers['sec-fetch-site'] === 'cross-site'
    ) {
      res.writeHead(403, commonHeaders).end('Forbidden');
      return;
    }
    const pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname;
    if (pathname === base || pathname === base + '/') {
      res
        .writeHead(200, {
          ...commonHeaders,
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy':
            "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
        })
        .end(html);
      return;
    }
    if (pathname === base + '/api/state') {
      const [gateway, traffic, active] = await Promise.all([
        readSnapshot(files.gateway),
        readSnapshot(files.traffic),
        readSnapshot(files.active),
      ]);
      res
        .writeHead(200, { ...commonHeaders, 'Content-Type': 'application/json; charset=utf-8' })
        .end(JSON.stringify({ gateway, traffic, active }));
      return;
    }
    res.writeHead(404, commonHeaders).end('Not found');
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Monitor web server failed to bind');
  actualPort = address.port;
  const url = 'http://127.0.0.1:' + actualPort + base;
  log('[Omni Monitor] Mở dashboard: ' + url);
  log('[Omni Monitor] Chỉ truy cập từ máy này. Nhấn Ctrl+C trong terminal để đóng.');
  if (openBrowser) openLocalBrowser(url);
  return {
    url,
    close: () => new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))),
  };
};
