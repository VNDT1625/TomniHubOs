import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Input, Select, Modal } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import {
  CONNECTOR_CATALOG,
  CONNECTOR_CATEGORIES,
  canConfigureConnector,
    googleWorkspaceReadScopes,
  googleWorkspaceScopes,
  type GoogleWorkspaceAccess,
    connectorRegistryName,
  connectorPriority,
  type ConnectorPreset,
  type ConnectorCategory,
  type GoogleWorkspaceClient,
} from '@/common/integrations/connectorCatalog';
import { mcpService } from '@/common/adapter/ipcBridge';
import { configService } from '@/common/config/configService';
import type { IMcpServer } from '@/common/config/storage';
import useSWR from 'swr';
import { openExternalUrl } from '@/renderer/utils/platform';

import {BrokerConnectorPanel} from './BrokerConnectorPanel';
const K = 'settings.capabilitiesTab.';
const PAGE_SIZE = 12;
export const CONNECTOR_CHANGE_EVENT = 'tomni-connectors-changed';
export { REMOTE_CONNECTOR_PRESETS } from '@/common/integrations/connectorCatalog';
const catalogRows = CONNECTOR_CATALOG.filter((preset) => preset.id !== 'blender');
const brokerOwned = new Set(['asana','slack','hubspot']);
let pendingList: Promise<IMcpServer[]> | undefined;
let activeAction = false;
function listServers() {
  if (!pendingList)
    pendingList = mcpService.listServers.invoke().finally(() => {
      pendingList = undefined;
    });
  return pendingList;
}
function matches(server: IMcpServer, preset: ConnectorPreset) {
  return (
    server.builtin !== true &&
    server.name === connectorRegistryName(preset) &&
    server.transport.type !== 'stdio' &&
    server.transport.url === preset.url
  );
}
function publish(rows: IMcpServer[]) {
  configService.setLocal('mcp.config', rows);
  window.dispatchEvent(new Event(CONNECTOR_CHANGE_EVENT));
}
const verified = (server: IMcpServer | undefined) =>
  server?.enabled === true && server.last_test_status === 'connected';
type Phase = 'creating' | 'checking' | 'authorizing' | 'enabling' | 'disconnecting';

export function RemoteConnectorCatalog({ onConnected }: { onConnected?: (server: IMcpServer) => void } = {}) {
  const { t, i18n } = useTranslation();
  const vi = i18n?.language?.startsWith('vi');
  const l = (en: string, vn: string) => (vi ? vn : en);
  // Metadata only on open: never probe or launch any remote provider here.
  const {
    data: rows = [],
    error: loadError,
    isLoading,
    mutate,
  } = useSWR('remote-connector-registry', listServers, {
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
    dedupingInterval: 2000,
  });
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<ConnectorCategory | 'all'>('all');
  const [showAll, setShowAll] = useState(false);
  const [page, setPage] = useState(1);
    const [googleSetup, setGoogleSetup] = useState<ConnectorPreset>();
  const [googleNeedsClient,setGoogleNeedsClient]=useState(false);
    const [clientId, setClientId] = useState('');
    const [googleAccess,setGoogleAccess]=useState<GoogleWorkspaceAccess>('read');
  const [disconnectTarget,setDisconnectTarget]=useState<{preset:ConnectorPreset;server:IMcpServer}>();
  const brokerPanelAvailable=typeof window.electronAPI?.accountSession?.brokerConnectors==='function';
  const [clientSecret, setClientSecret] = useState('');
  const [busy, setBusy] = useState<{ id: string; phase: Phase }>();
  const [error, setError] = useState<{ id: string; message: string }>();
  const lock = useRef(false);
  const cancelled = useRef(false);
  const authorizing = useRef<string | undefined>(undefined);
  const [cancelling, setCancelling] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (lock.current) {
        cancelled.current = true;
        if (authorizing.current)
          void mcpService.cancelMcpOAuth.invoke({ server_url: authorizing.current }).catch(():void => undefined);
      }
    };
  }, []);
  useEffect(() => {
    const refresh = () => {
      void mutate();
    };
    window.addEventListener(CONNECTOR_CHANGE_EVENT, refresh);
    return () => window.removeEventListener(CONNECTOR_CHANGE_EVENT, refresh);
  }, [mutate]);
  const servers = useMemo(
    () => new Map(catalogRows.map((preset) => [preset.id, rows.find((server) => matches(server, preset))])),
    [rows]
  );
    // Avoid duplicate direct OAuth entry points for broker-managed providers. Preserve existing direct grants visibly for the owner's review.
  const directoryRows=useMemo(()=>catalogRows.filter(p=>!brokerPanelAvailable||!brokerOwned.has(p.id)||!!servers.get(p.id)),[brokerPanelAvailable,servers]);
  const visible = useMemo(
    () =>
            directoryRows
        .filter(
          (preset) =>
            (showAll || canConfigureConnector(preset) || (servers.has(preset.id) && !!servers.get(preset.id))) &&
            (category === 'all' || preset.category === category) &&
            preset.name.toLowerCase().includes(query.trim().toLowerCase())
        )
        .sort((a, b) => Number(verified(servers.get(b.id))) - Number(verified(servers.get(a.id))) || connectorPriority(a.id)-connectorPriority(b.id)),
    [directoryRows, servers, showAll, category, query]
  );
  useEffect(() => {
    setPage((value) => Math.max(1, Math.min(value, Math.ceil(visible.length / PAGE_SIZE))));
  }, [visible.length]);
  const sync = async () => {
    const fresh = await listServers();
    await mutate(fresh, false);
    publish(fresh);
    return fresh;
  };
  const phase = (id: string, value: Phase) => {
    if (mounted.current) setBusy({ id, phase: value });
  };
  const perform = async (preset: ConnectorPreset, action: () => Promise<void>) => {
    if (lock.current || activeAction) {
      setError({ id: preset.id, message: 'CONNECTOR_BUSY' });
      return;
    }
    activeAction = true;
    lock.current = true;
    cancelled.current = false;
    setError(undefined);
    try {
      await action();
    } catch (cause) {
      if (mounted.current)
        setError({
          id: preset.id,
          message:
            cause instanceof Error && /^[A-Z0-9_]{1,80}$/u.test(cause.message)
              ? cause.message
              : 'CONNECTION_ACTION_FAILED',
        });
    } finally {
      // Refresh even on refusal, so a disabled draft remains visibly disconnected.
      try {
        await sync();
      } catch {
        /* The last known snapshot is retained. */
      }
      activeAction = false;
      lock.current = false;
      authorizing.current = undefined;
      if (mounted.current) {
        setBusy(undefined);
        setCancelling(false);
      }
    }
  };
  const checkCancelled = () => {
    if (cancelled.current) throw new Error('CONNECTOR_CANCELLED');
  };
  const cancelLogin = async () => {
    if (!authorizing.current) return;
    cancelled.current = true;
    setCancelling(true);
    try {
      await mcpService.cancelMcpOAuth.invoke({ server_url: authorizing.current });
    } catch {
      if (mounted.current) setError({ id: busy?.id ?? '', message: 'CONNECTOR_CANCEL_FAILED' });
    } finally {
      if (mounted.current) setCancelling(false);
    }
  };
    const connect = async (preset: ConnectorPreset, googleClient?: GoogleWorkspaceClient, forceOAuth=false, access?:GoogleWorkspaceAccess) => {
    if (!canConfigureConnector(preset)) return;
    if(brokerPanelAvailable&&brokerOwned.has(preset.id)){setError({id:preset.id,message:'CONNECTOR_USE_BROKER'});return;}
    await perform(preset, async () => {
      phase(preset.id, 'creating');
      const fresh = await listServers();
      checkCancelled();
      let server = fresh.find((item) => matches(item, preset));
      if (!server) {
        const name = connectorRegistryName(preset);
        server = await mcpService.createServer.invoke({
          name,
          description: preset.name,
          enabled: false,
          transport: { type: 'http', url: preset.url },
          original_json: JSON.stringify({ mcpServers: { [name]: { type: 'http', url: preset.url } } }),
        });
        if (server.enabled) throw new Error('CONNECTOR_UNEXPECTED_ENABLED');
      }
      checkCancelled();
      const currentId = server.id;
      const google = Boolean(googleWorkspaceReadScopes(preset.url));
      let result;
      // Google requires an explicitly configured Desktop OAuth client. Existing stored credentials are reused.
            // Registered providers must attempt OAuth before probing tools on first connection.
      const authFirst=forceOAuth||preset.setup==='registered-oauth';
      if (!googleClient && !authFirst) {
        phase(preset.id, 'checking');
        result = await mcpService.testMcpConnection.invoke(server);
        checkCancelled();
        if (!result.success && !result.needsAuth && !google) throw new Error('CONNECTOR_TEST_FAILED');
      }
      if (googleClient || !result?.success) {
        if (result?.authMethod === 'basic' && !google) throw new Error('CONNECTOR_PROVIDER_SETUP_REQUIRED');
        phase(preset.id, 'authorizing');
        authorizing.current = preset.url;
        const login = await mcpService.loginMcpOAuth.invoke({
          server_url: preset.url,
          ...(googleClient ? { googleClient } : {}),
          ...(access ? {googleAccess:access}:{}),
        });
        authorizing.current = undefined;
        checkCancelled();
        if (!login.success) {
          if (google && !googleClient && login.error === 'GOOGLE_DESKTOP_CLIENT_REQUIRED') {
            if (mounted.current) {
                            setGoogleAccess(access??'read');
              setGoogleNeedsClient(true);
              setGoogleSetup(preset);
              setClientId('');
              setClientSecret('');
            }
            return;
          }
                    const known=['OAUTH_TIMEOUT_OR_CANCELLED','OAUTH_BROWSER_OPEN_FAILED','OAUTH_USER_DENIED','GOOGLE_TOKEN_EXCHANGE_FAILED','GOOGLE_TOKEN_INVALID','GOOGLE_SCOPE_INCOMPLETE','GOOGLE_OAUTH_FAILED','OAUTH_LOGIN_FAILED','GOOGLE_SCOPE_MODE_UNSUPPORTED','GOOGLE_OFFICIAL_CLIENT_INVALID'];
          throw new Error(login.error&&known.includes(login.error)?login.error:'CONNECTOR_AUTH_FAILED');
        }
        const registered = (await listServers()).find((item) => item.id === currentId && matches(item, preset));
        if (!registered) throw new Error('CONNECTOR_CONFIGURATION_CHANGED');
        phase(preset.id, 'checking');
        result = await mcpService.testMcpConnection.invoke(registered);
      }
      checkCancelled();
      if (!result?.success) throw new Error('CONNECTOR_TEST_FAILED');
      phase(preset.id, 'enabling');
      const tested = (await listServers()).find((item) => item.id === currentId && matches(item, preset));
      if (!tested || tested.last_test_status !== 'connected') throw new Error('CONNECTOR_TEST_NOT_RECORDED');
      checkCancelled();
      const enabled = tested.enabled ? tested : await mcpService.toggleServer.invoke({ id: tested.id });
      if (!verified(enabled)) throw new Error('CONNECTOR_ENABLE_FAILED');
      if (mounted.current) {
        setGoogleSetup(undefined);
        onConnected?.(enabled);
      }
    });
  };
    const beginConnect=(preset:ConnectorPreset,forceOAuth=false)=>{
    if(!canConfigureConnector(preset)||busy||loadError||isLoading)return;
    if(googleWorkspaceReadScopes(preset.url)){
      setGoogleNeedsClient(false);setGoogleAccess('read');setClientId('');setClientSecret('');setGoogleSetup(preset);
      return;
    }
    void connect(preset,undefined,forceOAuth);
  };
  const disconnect = (preset: ConnectorPreset, server: IMcpServer) =>
    perform(preset, async () => {
      phase(preset.id, 'disconnecting');
      const current = (await listServers()).find((item) => item.id === server.id && matches(item, preset));
      if (!current) throw new Error('CONNECTOR_CONFIGURATION_CHANGED');
      if (current.enabled) await mcpService.toggleServer.invoke({ id: current.id });
      if (current.transport.type !== 'stdio')
        await mcpService.logoutMcpOAuth.invoke({ server_url: current.transport.url });
    });
  const phaseLabel: Record<Phase, string> = {
    creating: l('Preparing…', 'Đang chuẩn bị…'),
    checking: l('Checking connection…', 'Đang kiểm tra kết nối…'),
    authorizing: l('Complete sign-in in your browser (up to 3 min)', 'Đăng nhập trong trình duyệt (tối đa 3 phút)'),
    enabling: l('Enabling…', 'Đang bật…'),
    disconnecting: l('Disconnecting…', 'Đang ngắt kết nối…'),
  };
  const errorMessages: Record<string, string> = {
        CONNECTOR_CANCELLED: l('Sign-in cancelled. You can retry.', 'Đã hủy đăng nhập. Bạn có thể thử lại.'),
    CONNECTOR_USE_BROKER:l('Use the broker connection above for this provider. Existing direct access is not changed automatically.','Hãy dùng kết nối qua broker phía trên. Kết nối trực tiếp cũ không tự động bị thay đổi.'),
        CONNECTOR_BUSY: l('Another connection is in progress.', 'Một kết nối khác đang được xử lý.'),
        GOOGLE_OFFICIAL_CLIENT_INVALID:l('Tomny release OAuth configuration is invalid. Contact the app publisher.','Cấu hình OAuth của bản Tomny không hợp lệ. Cần nhà phát hành sửa lại.'),
    OAUTH_BROWSER_OPEN_FAILED:l('Could not open the system browser. Check your default browser and retry.','Không mở được trình duyệt mặc định. Kiểm tra trình duyệt và thử lại.'),
    OAUTH_TIMEOUT_OR_CANCELLED:l('Sign-in timed out or was cancelled. Retry.','Đăng nhập hết thời gian hoặc đã hủy. Hãy thử lại.'),
    OAUTH_USER_DENIED:l('Authorization was not granted in the browser.','Bạn chưa cấp quyền trong trình duyệt.'),
    GOOGLE_TOKEN_EXCHANGE_FAILED:l('Google rejected the authorization code exchange. Check OAuth client type and enabled APIs.','Google từ chối đổi mã xác thực. Kiểm tra loại OAuth Client và API đã bật.'),
    GOOGLE_TOKEN_INVALID:l('Google returned an invalid token or unexpected scopes.','Google trả phiên xác thực hoặc quyền không hợp lệ.'),
    OAUTH_LOGIN_FAILED:l('Could not discover or register with the provider OAuth server. Check provider client requirements.','Không thể tìm máy chủ OAuth hoặc đăng ký client. Kiểm tra yêu cầu của nhà cung cấp.'),
    CONNECTOR_AUTH_FAILED: l(
      'Sign-in failed or was cancelled. Try again or check provider setup.',
      'Đăng nhập thất bại hoặc đã hủy. Thử lại hoặc kiểm tra cấu hình dịch vụ.'
    ),
        GOOGLE_SCOPE_INCOMPLETE: l(
      'Google granted only part of the selected access mode. Choose a mode you want to authorize; existing access is unchanged.',
      'Google chỉ cấp một phần quyền đã chọn. Hãy chọn chế độ quyền bạn muốn cấp; quyền đã lưu trước đó không thay đổi.'
    ),
    CONNECTOR_TEST_FAILED: l(
      'The service did not respond successfully. Check the provider setup and network.',
      'Dịch vụ chưa phản hồi thành công. Kiểm tra mạng và cấu hình dịch vụ.'
    ),
    CONNECTOR_PROVIDER_SETUP_REQUIRED: l(
      'This service requires separate credentials.',
      'Dịch vụ cần thông tin xác thực riêng.'
    ),
  };
  const errorLabel = (code: string) =>
    errorMessages[code] ?? l('Connection could not be completed.', 'Chưa thể hoàn tất kết nối.') + ' (' + code + ')';
  return (
    <section className='flex flex-col gap-12px' data-testid='remote-connector-catalog'>
      <BrokerConnectorPanel onChanged={()=>{void sync();}}/>
      <div className='flex items-center justify-between gap-8px'>
        <div>
          <h3 className='text-16px font-medium'>{l('Discover connectors', 'Khám phá kết nối')}</h3>
          <p className='text-12px text-t-secondary'>
            {l('Only the service you choose will be contacted.', 'Chỉ kết nối đến dịch vụ bạn chọn.')}
          </p>
        </div>
        <Button size='mini' disabled={!!busy} onClick={() => void mutate()}>
          {t('common.refresh')}
        </Button>
      </div>
      <div className='flex flex-wrap gap-8px'>
        <Input
          value={query}
          onChange={(value) => {
            setQuery(value);
            setPage(1);
          }}
          placeholder={t(K + 'connectorSearch')}
          allowClear
        />
        <Select
          value={category}
          onChange={(value) => {
            setCategory(value);
            setPage(1);
          }}
          options={[
            { value: 'all', label: t(K + 'connectorAll') },
            ...CONNECTOR_CATEGORIES.map((value) => ({ value, label: t(K + 'connectorCategory.' + value) })),
          ]}
        />
      </div>
      <div className='flex gap-8px'>
        <Button
          size='small'
          type={!showAll ? 'primary' : 'secondary'}
          onClick={() => {
            setShowAll(false);
            setPage(1);
          }}
        >
          {l('Configurable', 'Có thể thiết lập')} ({directoryRows.filter(canConfigureConnector).length})
        </Button>
        <Button
          size='small'
          type={showAll ? 'primary' : 'secondary'}
          onClick={() => {
            setShowAll(true);
            setPage(1);
          }}
        >
          {l('Full directory', 'Toàn bộ danh mục')} ({directoryRows.length})
        </Button>
      </div>
      {loadError && (
        <Alert
          type='error'
          content={l(
            'Could not load saved connections. Retry before connecting.',
            'Không tải được kết nối đã lưu. Hãy thử lại trước khi kết nối.'
          )}
        />
      )}
      {isLoading && <p role='status'>{t('common.loading')}</p>}
      {busy && (
        <div className='flex gap-8px items-center'>
          <div className='flex-1'>
            <Alert type='info' content={phaseLabel[busy.phase]} />
          </div>
          {busy.phase === 'authorizing' && (
            <Button
              size='small'
              loading={cancelling}
              disabled={cancelling || cancelled.current}
              onClick={() => void cancelLogin()}
            >
              {l('Cancel sign-in', 'Hủy đăng nhập')}
            </Button>
          )}
        </div>
      )}
            {error && <div className='flex flex-col gap-8px'><Alert type='error' content={errorLabel(error.message)} />{catalogRows.some(p=>p.id===error.id&&canConfigureConnector(p))&&<Button size='small' disabled={!!busy} onClick={()=>{const p=catalogRows.find(item=>item.id===error.id);if(p)beginConnect(p,true);}}>{l('Retry browser sign-in','Thử đăng nhập qua trình duyệt')}</Button>}</div>}
      <div
        key={page}
        className='settings-list-scroll flex flex-col gap-8px'
        role='region'
        tabIndex={visible.length ? 0 : undefined}
        aria-label={l('Discover connectors', 'Khám phá kết nối')}
      >
        {visible.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map((preset) => {
          const server = servers.get(preset.id);
          const legacy=brokerPanelAvailable&&brokerOwned.has(preset.id);
          const ready = canConfigureConnector(preset)&&!legacy;
          const connected = verified(server);
          return (
            <div
              key={preset.id}
              data-testid={'connector-preset-' + preset.id}
              className='plugin-hub-row flex items-center justify-between gap-12px'
            >
              <div className='min-w-0 flex items-center gap-12px'>
                <div aria-hidden className='w-36px h-36px rd-8px bg-3 flex items-center justify-center font-600'>
                  {preset.name.slice(0, 2).toUpperCase()}
                </div>
                <div>
                  <strong>{preset.name}</strong>
                  <div className='text-12px text-t-secondary'>
                    {connected
                      ? l('Connected', 'Đã kết nối')
                      : ready
                        ? server
                          ? l('Not connected', 'Chưa kết nối')
                          : t(K + 'connectorCategory.' + preset.category)
                        : l('Additional integration required', 'Chưa hỗ trợ kết nối trực tiếp')}
                  </div>
                                  {legacy&&<div className='text-12px text-t-secondary'>{l('Legacy direct connection; use broker for new access.','Kết nối trực tiếp cũ; dùng broker để cấp quyền mới.')}</div>}
                </div>
              </div>
              {connected && server ? (
                <div className='flex gap-8px'>
                  {onConnected && (
                    <Button type='primary' size='small' disabled={!!busy} onClick={() => onConnected(server)}>
                      {l('Use in chat', 'Dùng trong chat')}
                    </Button>
                  )}
                                    {preset.url && googleWorkspaceReadScopes(preset.url) && <Button size='small' disabled={!!busy} onClick={()=>{setGoogleNeedsClient(false);setGoogleAccess('read');setClientId('');setClientSecret('');setGoogleSetup(preset);}}>{l('Change access','Đổi quyền')}</Button>}
                  <Button size='small' disabled={!!busy} onClick={() => setDisconnectTarget({preset,server})}>
                    {l('Disconnect', 'Ngắt kết nối')}
                  </Button>
                </div>
              ) : ready ? (
                <Button
                  type='primary'
                  size='small'
                  loading={busy?.id === preset.id}
                  disabled={!!busy || isLoading || !!loadError}
                  onClick={() => beginConnect(preset)}
                >
                  {t(K + 'connectorsConnect')}
                </Button>
              ) : (
                <Button size='small' disabled>
                  {l('Not available', 'Chưa khả dụng')}
                </Button>
              )}
            </div>
          );
        })}
      </div>
      {!visible.length && <p>{t(K + 'connectorNoResults')}</p>}
      {visible.length > PAGE_SIZE && (
        <div className='flex items-center justify-between'>
          <Button size='small' disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>
            {l('Previous', 'Trước')}
          </Button>
          <span>
            {page} / {Math.ceil(visible.length / PAGE_SIZE)}
          </span>
          <Button
            size='small'
            disabled={page >= Math.ceil(visible.length / PAGE_SIZE)}
            onClick={() => setPage((value) => value + 1)}
          >
            {l('Next', 'Tiếp')}
          </Button>
        </div>
      )}
            {disconnectTarget&&<Modal visible title={l('Disconnect','Ngắt kết nối')+' — '+disconnectTarget.preset.name}
        okText={l('Disconnect','Ngắt kết nối')} onCancel={()=>setDisconnectTarget(undefined)}
        onOk={()=>{const target=disconnectTarget;setDisconnectTarget(undefined);void disconnect(target.preset,target.server);}}>
        {l('Remove this local connection and stop its tools. Provider-side access may need to be revoked in the provider settings.','Xóa kết nối cục bộ và tắt công cụ. Có thể cần thu hồi quyền tại cài đặt của nhà cung cấp.')}
      </Modal>}
      {googleSetup && (
        <Modal
          visible
          title={googleSetup.name + ' — OAuth'}
          onCancel={() => {
            setGoogleSetup(undefined);
            setClientId('');
            setClientSecret('');
          }}
          onOk={() => {
            const selected = googleSetup;
                        const credentials = googleNeedsClient?{ clientId: clientId.trim(), clientSecret: clientSecret.trim() }:undefined;
            setGoogleSetup(undefined);
            setClientId('');
            setClientSecret('');
            void connect(selected, credentials,true,googleAccess);
          }}
                    okText={l('Open browser and sign in','Mở trình duyệt và đăng nhập')}
          okButtonProps={{ disabled: (googleNeedsClient&&(!clientId.trim()||!clientSecret.trim())) || !!busy }}
        >
          <p>
            {l(
              googleNeedsClient?'This build has no registered Tomny Google client. Optional personal developer setup.':'Choose access and continue with the configured Tomny client.',
              googleNeedsClient?'Bản này chưa có OAuth Client Google của Tomny. Có thể dùng thiết lập cá nhân dành cho nhà phát triển.':'Chọn quyền và đăng nhập bằng OAuth Client đã cấu hình cho Tomny.'
            )}
          </p>
                    {googleSetup.url && googleWorkspaceScopes(googleSetup.url,'manage') && <div className='flex flex-col gap-8px'>
            <Select value={googleAccess} onChange={value=>setGoogleAccess(value)} options={[{value:'read',label:l('Read only','Chỉ đọc')},{value:'manage',label:l('Read and manage data','Đọc và quản lý dữ liệu')}]}/>
            {googleAccess==='manage'&&<Alert type='warning' content={l('This requests broader provider permissions, including changes to your data. Sensitive Google actions may require additional server-side approval support.','Yêu cầu quyền rộng hơn, bao gồm thay đổi dữ liệu. Hành động nhạy cảm của Google có thể cần thêm hỗ trợ xác nhận từ máy chủ.')}/>}
          </div>}
                    {googleNeedsClient&&<><Button size='small' onClick={()=>void openExternalUrl('https://console.cloud.google.com/auth/overview/personal?apis=ws%2Cwsmcp%2Ctasksmcp&clientType=desktop&isAgent=true').catch(()=>setError({id:googleSetup.id,message:'OAUTH_BROWSER_OPEN_FAILED'}))}>{l('Open official Google Desktop setup','Mở trang thiết lập Google chính thức')}</Button>
          <p className='text-12px text-t-secondary'>{l('Personal setup works for your own account. A published Tomny OAuth client is required for one-click multi-user sign-in.','Thiết lập cá nhân chỉ dùng cho tài khoản của bạn. Đăng nhập một nút cho mọi người cần OAuth Client riêng của Tomny đã đăng ký.')}</p>
          <Input value={clientId} onChange={setClientId} placeholder='OAuth Client ID' maxLength={250} />
          <Input.Password
            value={clientSecret}
            onChange={setClientSecret}
            placeholder='OAuth Client Secret'
                        maxLength={512}
          /></>}
        </Modal>
      )}
    </section>
  );
}
