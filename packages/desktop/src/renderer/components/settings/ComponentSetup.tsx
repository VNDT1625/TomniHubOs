import { ipcBridge } from '@/common';
import { SETUP_OLLAMA_MODELS, type ComponentId, type ComponentSetupSnapshot, type ComponentState, type SetupOllamaModel } from '@/common/types/platform/componentSetup';
import { Alert, Button, Modal, Tag } from '@arco-design/web-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { openExternalUrl } from '@/renderer/utils/platform';
const names: Record<ComponentId, string> = {
  core: 'Tomny Core', cli: 'Tomny CLI', mtui: 'MTUI', runtime: 'Tomny Runtime',
  laya: 'Laya AI', 'local-llm': 'Local LLM', stt: 'Speech to Text', tts: 'Text to Speech', chromium: 'Chromium Runtime',
};
const fallback: Record<ComponentId, [string, string]> = {
  core: ['Repair the application before using dependent features.', 'Cài đặt lại ứng dụng trước khi sử dụng tính năng phụ thuộc.'],
  cli: ['CLI-dependent actions are unavailable until repaired.', 'Tác vụ cần CLI phải chờ sửa chữa.'],
  mtui: ['MTUI-dependent actions require repair.', 'Tác vụ cần MTUI phải chờ sửa chữa.'],
  runtime: ['Runtime-dependent actions require repair.', 'Tác vụ cần Runtime phải chờ sửa chữa.'],
  laya: ['Rule-based protection; Workflow decisions return to the agent. Install optional Laya using Python 3.11.', 'Bảo vệ bằng quy tắc; Agent xử lý quyết định Workflow. Có thể cài Laya với Python 3.11.'],
  'local-llm': ['Connect a local engine with a model. No automatic cloud fallback.', 'Kết nối bộ chạy AI và model cục bộ. Không tự chuyển lên Cloud.'],
  stt: ['Text input remains available. Install the optional multilingual Whisper base model.', 'Vẫn nhập văn bản được. Có thể cài Whisper base đa ngôn ngữ.'],
    chromium: ['Optional Browser engine; Electron remains available. No automatic download.', 'Engine Browser tùy chọn; vẫn dùng được Electron. Không tự tải.'],
  tts: ['Text output remains available. Manage verified voice models below.', 'Vẫn đọc văn bản được. Quản lý model giọng đọc đã xác minh bên dưới.'],
};
const stateLabels: Record<ComponentState, [string, string]> = {
  ready: ['Ready', 'Sẵn sàng'], present: ['Detected (not health-tested)', 'Đã phát hiện (chưa thử chạy)'],
  missing: ['Not detected', 'Chưa phát hiện'], checking: ['Initializing', 'Đang khởi tạo'],
  error: ['Needs attention', 'Cần kiểm tra'], unknown: ['Unknown', 'Chưa xác định'], disabled: ['Disabled', 'Đã tắt'],
};
const gib = (bytes: number) => (bytes / 1073741824).toFixed(1) + ' GiB';

function useComponentSnapshot(active: boolean) {
  const [snapshot, setSnapshot] = useState<ComponentSetupSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    const ticket = ++generation.current;
        setLoading(true); setError(false);
    try {
      const next = await ipcBridge.systemSettings.getComponentSetup.invoke();
      if (generation.current === ticket) setSnapshot(next);
    } catch {
            if (generation.current === ticket) { setError(true); setSnapshot(null); }
    } finally {
      if (generation.current === ticket) setLoading(false);
    }
  }, []);
  useEffect(() => {
    if (active) void refresh();
    return () => { generation.current++; };
  }, [active, refresh]);
  return { snapshot, loading, error, refresh };
}

/** The same inventory is used on first launch and in Settings. No downloads on mount. */
export function ComponentCenter({ compact = false, active = true }: { compact?: boolean; active?: boolean }) {
  const { i18n } = useTranslation();
  const vi = i18n.language?.startsWith('vi') ?? false;
  const l = (en: string, vn: string) => vi ? vn : en;
  const { snapshot, loading, error, refresh } = useComponentSnapshot(active);
    const [actionError, setActionError] = useState(false);
  const [modelError, setModelError] = useState(false);
  const [pulling, setPulling] = useState<SetupOllamaModel | null>(null);
    const activeModel = pulling ?? snapshot?.ollama?.active ?? null;
    const [chromiumAction, setChromiumAction] = useState<'install' | 'remove' | null>(null);
  const [chromiumError, setChromiumError] = useState(false);
  const changeChromium = async (action: 'install' | 'remove'): Promise<void> => {
    setChromiumError(false); setChromiumAction(action);
    try { await ipcBridge.systemSettings.changeOptionalChromium.invoke({ action }); }
    catch { setChromiumError(true); }
    finally { setChromiumAction(null); await refresh(); }
  };
  const [pythonStarting, setPythonStarting] = useState(false);
  const pythonActive = snapshot?.optionalAi?.active ?? null;
  const [pythonError, setPythonError] = useState(false);
  useEffect(() => {
    if (compact || !active || (!activeModel && !pythonActive && !snapshot?.chromium?.operation) || loading) return;
    const timer = window.setTimeout((): void => { void refresh(); }, 1500);
    return () => window.clearTimeout(timer);
  }, [active, activeModel, pythonActive, snapshot?.chromium?.operation, compact, loading, refresh]);
  useEffect(() => {
    if (compact || !window.location.hash.endsWith('#component-center')) return;
    const frame = requestAnimationFrame(() => document.getElementById('component-center')?.scrollIntoView?.({ block: 'start' }));
    return () => cancelAnimationFrame(frame);
  }, [compact]);
  const pullModel = async (model: SetupOllamaModel) => {
    setModelError(false); setPulling(model);
    try { await ipcBridge.systemSettings.pullSetupOllamaModel.invoke({ model }); }
    catch { setModelError(true); }
    finally { setPulling(null); await refresh(); }
  };
  const confirmPull = (model: SetupOllamaModel, size: number) => {
    Modal.confirm({
      title: l('Download local model?', 'Tải model cục bộ?'),
      content: l('Ollama will download about ' + size + ' MB from its registry. Internet and free space on the Ollama model drive are required. Your chat is not sent.', 'Ollama sẽ tải khoảng ' + size + ' MB từ kho model. Cần mạng và ổ lưu model còn trống. Không gửi nội dung chat.'),
      onOk: () => { void pullModel(model); },
    });
  };
  const cancelPull = async () => {
    try { await ipcBridge.systemSettings.cancelSetupOllamaPull.invoke(); await refresh(); }
    catch { setModelError(true); }
  };
    const installPythonAi = (component: 'laya' | 'stt') => {
    Modal.confirm({
      title: l('Install optional AI?', 'Cài AI bổ sung?'),
      content: component === 'laya'
        ? l('Requires Python 3.11 x64 on PATH, several GB of free disk and internet. Downloads pinned Laya model and Python packages. Restart Tomny after installation. Keep the app open.', 'Cần Python 3.11 x64 trong PATH, mạng và vài GB ổ trống. Tải model Laya cố định phiên bản và thư viện Python. Khởi động lại Tomny sau khi cài. Giữ ứng dụng mở.')
        : l('Requires Python 3.11 x64 on PATH and internet. Downloads Whisper base (~148 MB plus runtime), then explicitly selects local multilingual STT for Telegram. Keep the app open.', 'Cần Python 3.11 x64 trong PATH và mạng. Tải Whisper base (~148 MB cùng runtime), sau đó chọn STT cục bộ đa ngôn ngữ cho Telegram. Giữ ứng dụng mở.'),
      onOk: async () => {
        setPythonStarting(true); setPythonError(false);
        try { await ipcBridge.systemSettings.startOptionalAiSetup.invoke({ component }); await refresh(); }
        catch { setPythonError(true); }
        finally { setPythonStarting(false); }
      },
    });
  };
  const requiredMissing = snapshot?.components.some((item) => item.required && item.state === 'missing');
  const openOllama = async () => {
    setActionError(false);
    try { await openExternalUrl('https://ollama.com/download'); }
    catch { setActionError(true); }
  };
  return <section id={compact ? undefined : 'component-center'} data-testid={compact ? 'setup-components' : 'component-center'} className='bg-2 rd-16px p-16px space-y-12px'>
    <div className='flex items-center justify-between gap-8px'>
      <div>
        <div className='text-16px font-600 text-t-primary'>{l('Component Center', 'Trung tâm thành phần')}</div>
        <div className='text-12px text-t-secondary'>{l('Device inventory — no automatic downloads or cloud switching.', 'Kiểm tra thiết bị — không tự tải hoặc chuyển sang Cloud.')}</div>
      </div>
      <Button size='mini' loading={loading} onClick={() => void refresh()}>{l('Refresh', 'Kiểm tra lại')}</Button>
    </div>
    {error && <Alert type='warning' content={l('Unable to inspect the device. Status is unknown; no settings have changed.', 'Không kiểm tra được thiết bị. Trạng thái chưa xác định; không thay đổi cấu hình.')} />}
    {snapshot && <>
      <div className='text-12px text-t-secondary'>{l('RAM', 'RAM')}: {gib(snapshot.ramBytes)} · CPU: {snapshot.cpuCount} · {l('Free disk', 'Ổ đĩa trống')}: {snapshot.freeDiskBytes === null ? '—' : gib(snapshot.freeDiskBytes)}</div>
      {requiredMissing && <Alert type='error' content={l('A required component is missing. Reinstall or repair the application. Dependent functionality may be unavailable.', 'Thiếu thành phần bắt buộc. Hãy sửa chữa hoặc cài lại ứng dụng; tính năng phụ thuộc có thể không hoạt động.')} />}
      <div className='divide-y divide-border-2'>
        {snapshot.components.map(item => <div key={item.id} className='py-8px flex items-start justify-between gap-12px'>
          <div className='flex-1 min-w-0'>
            <div className='text-13px font-600 text-t-primary'>{names[item.id]} {item.required && <span className='text-12px font-400 text-t-secondary'>· {l('Required', 'Bắt buộc')}</span>}</div>
                        {item.id === 'chromium' && <div className='text-12px text-t-secondary'>{l(...fallback.chromium)} {snapshot.chromium?.version}</div>}
            {item.id !== 'chromium' && !['ready', 'present', 'checking'].includes(item.state) && <div className='text-12px text-t-secondary'>{l(...fallback[item.id])}</div>}
          </div>
          <div className='flex flex-col items-end gap-4px'>
            <Tag color={item.state === 'ready' ? 'green' : item.state === 'error' || (item.required && item.state === 'missing') ? 'red' : 'gray'}>{l(...stateLabels[item.state])}</Tag>
            {!compact && item.id === 'local-llm' && item.state !== 'present' && item.state !== 'ready' &&
              <Button size='mini' onClick={() => void openOllama()}>{l('Get Ollama', 'Tải Ollama')}</Button>}
            {!compact && (item.id === 'laya' || item.id === 'stt') && ['missing','error','disabled','unknown'].includes(item.state) && <Button size='mini' disabled={pythonStarting || pythonActive !== null} onClick={() => installPythonAi(item.id as 'laya' | 'stt')}>{l('Install model + runtime', 'Cài model + runtime')}</Button>}
                        {!compact && item.id === 'chromium' && snapshot.chromium && <>
              {snapshot.chromium.canInstall && <Button size='mini' loading={chromiumAction === 'install'} disabled={chromiumAction !== null} onClick={() => void changeChromium('install')}>{l('Download Chromium', 'Tải Chromium')}</Button>}
              {snapshot.chromium.canRemove && <Button size='mini' loading={chromiumAction === 'remove'} disabled={chromiumAction !== null} onClick={() => void changeChromium('remove')}>{l('Remove runtime', 'Gỡ runtime')}</Button>}
              {!snapshot.chromium.canInstall && !snapshot.chromium.canRemove && !snapshot.chromium.operation && <span className='text-12px text-t-secondary'>{l('Verified release not available', 'Chưa có bản phát hành đã xác minh')}</span>}
              {snapshot.chromium.operation && <span className='text-12px text-t-secondary'>{l('Please keep Tomny open', 'Giữ Tomny mở')}</span>}
            </>}
            {!compact && item.id === 'tts' && <Button size='mini' onClick={() => document.getElementById('component-voice-models')?.scrollIntoView({ block: 'start' })}>{l('Voice models', 'Model giọng đọc')}</Button>}
          </div>
        </div>)}
      </div>
    </>}
        {!compact && chromiumError && <Alert type='warning' content={l('Chromium operation failed. Check disk space and try again.', 'Thao tác Chromium thất bại. Kiểm tra dung lượng và thử lại.')} />}
    {actionError && <Alert type='warning' content={l('Could not open the official Ollama download page.', 'Không mở được trang tải Ollama chính thức.')} />}
        {!compact && snapshot?.ollama?.reachable && <div className='border-t border-border-2 pt-12px space-y-8px' data-testid='ollama-setup-models'>
      <div className='text-13px font-600 text-t-primary'>{l('Download local AI models', 'Tải model AI cục bộ')}</div>
      {SETUP_OLLAMA_MODELS.map(model => <div key={model.id} className='flex items-center justify-between gap-8px'>
        <div className='text-12px text-t-primary'>{model.id} · ~{model.approximateMb} MB</div>
        {snapshot.ollama?.installed.includes(model.id) ? <Tag color='green'>{l('Installed', 'Đã tải')}</Tag> : <Button size='mini' disabled={activeModel !== null || loading} onClick={() => confirmPull(model.id, model.approximateMb)}>{l('Download', 'Tải xuống')}</Button>}
      </div>)}
    </div>}
    {!compact && activeModel && <div className='space-y-4px'>
      <div className='flex items-center justify-between gap-8px'><span className='text-12px text-t-secondary'>{l('Downloading', 'Đang tải')} {activeModel}</span><Button size='mini' onClick={() => void cancelPull()}>{l('Cancel request', 'Hủy yêu cầu')}</Button></div>
      <div className='text-12px text-t-secondary'>{l('Ollama manages download storage. Canceling may retain partial data.', 'Ollama quản lý vùng lưu tải xuống. Hủy có thể giữ lại dữ liệu tải dở.')}</div>
    </div>}
        {!compact && <div className='space-y-4px'>
      <div className='flex items-center justify-between gap-8px'>
        <span className='text-12px text-t-secondary'>{l('Laya and Whisper require Python 3.11 x64. Install from python.org with Add to PATH.', 'Laya và Whisper cần Python 3.11 x64. Cài từ python.org và chọn Add to PATH.')}</span>
        <Button size='mini' onClick={() => { void openExternalUrl('https://www.python.org/downloads/release/python-3119/').catch(() => setPythonError(true)); }}>{l('Get Python', 'Tải Python')}</Button>
      </div>
      {pythonActive && <Alert type='info' content={l('Installing ' + pythonActive + ' — keep Tomny open.', 'Đang cài ' + pythonActive + ' — giữ Tomny mở.')} />}
      {(pythonError || snapshot?.optionalAi?.failed) && <Alert type='warning' content={l('Optional AI installation did not finish. Check Python 3.11, disk space and internet, then retry.', 'Cài AI bổ sung chưa hoàn tất. Kiểm tra Python 3.11, ổ đĩa và mạng rồi thử lại.')} />}
      {snapshot?.components.some(item => item.id === 'laya' && item.state === 'present') && <div className='text-12px text-t-secondary'>{l('Restart Tomny to activate a newly installed Laya runtime.', 'Khởi động lại Tomny để kích hoạt runtime Laya vừa cài.')}</div>}
    </div>}
    {modelError && <Alert type='warning' content={l('Download stopped or failed. Check the running Ollama service, network and its disk space, then retry.', 'Tải bị hủy hoặc thất bại. Kiểm tra Ollama, mạng và ổ đĩa lưu model rồi thử lại.')} />}
    {!compact && <div className='text-12px text-t-secondary'>{l('For local AI: install and start Ollama, refresh, and explicitly choose a model to download. An installed model is not a successful inference test.', 'AI cục bộ: cài và chạy Ollama, kiểm tra lại rồi chọn model cần tải. Phát hiện model không đồng nghĩa đã kiểm thử suy luận.')}</div>}
  </section>;
}


