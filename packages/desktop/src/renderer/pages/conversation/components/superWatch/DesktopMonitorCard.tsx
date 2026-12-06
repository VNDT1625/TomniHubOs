/** Desktop chat preview, rendered only by the native desktop app. */
import React, { useEffect, useState } from 'react';
import { Button } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import type { DesktopMonitorFrame, DesktopMonitorSession } from '@/common/types/platform/desktopMonitor';

const DesktopMonitorCard: React.FC<{ conversationId: string }> = ({ conversationId }) => {
  const { i18n } = useTranslation();
  const vi = i18n.language?.startsWith('vi');
  const native = typeof window !== 'undefined' ? window.electronAPI?.desktopMonitor : undefined;
  const [sessions, setSessions] = useState<DesktopMonitorSession[]>([]);
  const [selected, setSelected] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [frame, setFrame] = useState<DesktopMonitorFrame>(null);
  const [stopping, setStopping] = useState(false);

  useEffect(() => {
    setSessions([]); setSelected(''); setFrame(null); setExpanded(false);
    if (!native) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        if (document.visibilityState === 'visible') {
          const next = await native.snapshot(conversationId);
          if (!cancelled) {
            setSessions(next);
            setSelected(current => next.some(s => s.sessionId === current) ? current : next[0]?.sessionId ?? '');
            if (!next.length) setFrame(null);
          }
        }
      } catch { if (!cancelled) { setSessions([]); setFrame(null); } }
      if (!cancelled) timer = setTimeout(() => void poll(), 1800);
    };
    void poll();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [conversationId, native]);

  const target = sessions.find(s => s.sessionId === selected);
  const windowId = target?.windowId;
  useEffect(() => {
    setFrame(null);
    if (!native || !expanded || !selected || !windowId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        if (document.visibilityState === 'visible') {
          const next = await native.frame({ conversationId, sessionId: selected });
          if (!cancelled) setFrame(next?.windowId === windowId ? next : null);
        } else if (!cancelled) setFrame(null);
      } catch { if (!cancelled) setFrame(null); }
      if (!cancelled) timer = setTimeout(() => void poll(), 1000);
    };
    void poll();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [native, expanded, selected, windowId, conversationId]);

  if (!native || !target) return null;
  const stop = async () => {
    setStopping(true);
    try {
      if (await native.stop({ conversationId, sessionId: target.sessionId })) {
        setFrame(null);
        setSessions(current => current.filter(s => s.sessionId !== target.sessionId));
      }
    } finally { setStopping(false); }
  };
  return (
    <section className='w-full min-w-0 shrink-0 rounded-lg border border-solid border-[var(--color-border-2)] bg-[var(--color-bg-2)] p-3 mb-2' aria-label={vi ? 'Theo dõi Desktop' : 'Desktop monitor'}>
      <div className='flex items-center gap-2 flex-wrap'>
        <span className='font-semibold'>{vi ? 'Điều khiển Desktop' : 'Desktop control'}</span>
        <span className='text-xs text-[var(--color-text-2)]'>{sessions.length} Agent</span>
        <div className='flex-1' />
        <Button size='mini' onClick={() => setExpanded(value => !value)}>{expanded ? (vi ? 'Thu nhỏ' : 'Collapse') : (vi ? 'Theo dõi' : 'Watch')}</Button>
        <Button size='mini' status='danger' loading={stopping} onClick={() => void stop()}>{vi ? 'Dừng' : 'Stop'}</Button>
      </div>
      {sessions.length > 1 && <div className='flex gap-1 flex-wrap mt-2'>{sessions.map(s => (
        <Button key={s.sessionId} size='mini' type={s.sessionId === selected ? 'primary' : 'secondary'} onClick={() => setSelected(s.sessionId)}>{s.agentName} · {s.title.slice(0, 40)}</Button>
      ))}</div>}
      <div className='mt-2 text-sm break-all'>{target.agentName} · {target.title}</div>
      <div className='text-xs text-[var(--color-text-2)] mt-1'>{target.scope === 'full_desktop' ? (vi ? 'Toàn Desktop' : 'Full desktop') : target.mode === 'background' ? (vi ? 'Chạy nền' : 'Background') : (vi ? 'Trực tiếp' : 'Direct')} · {target.action}{target.purpose ? ' · ' + target.purpose : ''}</div>
      {expanded && (
        <div className='relative mt-2 overflow-hidden rounded-md bg-[var(--color-fill-2)] min-h-24'>
          {frame && frame.windowId === target.windowId && frame.sessionId === selected ? (
            <div className='relative w-fit max-w-full mx-auto'>
              <img alt={target.title} src={'data:image/png;base64,' + frame.png} className='block max-w-full max-h-90 object-contain' />
              {target.pointer && <div className='absolute pointer-events-none flex items-center gap-1 text-xs text-white' style={{left: (target.pointer.x*100)+'%',top:(target.pointer.y*100)+'%'}}>
                <svg width='20' height='24' viewBox='0 0 20 24' aria-hidden='true'><path d='M1 1v20l6-6 5 8 4-3-5-8 8-1Z' fill='#10b981' stroke='white'/></svg>
                <span className='px-1 rounded bg-[#065f46]'>{target.agentName}</span>
              </div>}
            </div>
          ) : (
            <div className='p-6 text-center text-xs text-[var(--color-text-2)]'>{vi ? 'Đang lấy ảnh cửa sổ. Nếu ứng dụng bị thu nhỏ hoặc không hỗ trợ, chỉ hiển thị trạng thái.' : 'Waiting for a window preview. Minimized or unsupported windows may only show status.'}</div>
          )}
          <div className='px-2 py-1 text-xs text-[var(--color-text-2)]'>{vi ? 'Xem riêng cửa sổ đang điều khiển · chỉ cập nhật khi mở khung' : 'Selected window only · updates while open'}</div>
        </div>
      )}
    </section>
  );
};
export default DesktopMonitorCard;
