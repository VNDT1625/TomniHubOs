/** Authenticated, per-conversation Main-process MCP host for Windows Computer Use. */
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { app, dialog } from 'electron';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { windowsDesktopNative, type DesktopNative } from './desktopNative';
import { createDesktopAudit } from './desktopAudit';
import { createDesktopFiles, type DesktopFiles } from './desktopFiles';
import { createDesktopController, type DesktopMode, type DesktopScope } from './desktopController';
import { getDesktopControlConsentStore } from '../../omni-gateway/auth/omniGatewaySecurityStore';
import { registerDesktopMonitorSession, type DesktopMonitorBinding } from './desktopMonitorMain';
import { createDesktopOverlay, type DesktopOverlayIdentity } from './desktopOverlay';
import { createDesktopControlMcpServer, type LaunchApp } from './desktopControlServer';
import { appApprovalPending, appControlSchema, runTomnyAppControl } from './tomnyAppControl';
import { requestInAppPermission } from './appPermissionPrompt';
import { z } from 'zod';

import { registerSystemManagerAgentTool } from '../systemManagerAgent';
import { registerStorageCleanupTool } from '../storageCleanupTool';
import { requestStorageCleanup } from '../storageCleanupMain';
import { requestDiskAnalysis, requestAppMeasurement, requestAppUninstall, requestEmptyRecycleBin } from '../storageNativeActions';
import { getSystemInfoService } from '../systemInfoService';
import { getSharedWindowsTelemetry } from '../windowsTelemetryProbe';
import { requestWindowsProcessControl } from '../systemInfoBridge';
import { getStorageCenterSummary, getStorageCleanupEstimate, requestStorageAnalysis, openStorageNativePage } from '../storageCenterBridge';

export type DesktopControlAccess = { clientId?: string; active: () => boolean; appAllowed?: () => boolean; requestFullDesktopConsent?: () => Promise<'once' | 'always' | 'deny'> };
type DesktopHost = {
  url: string;
  headers: { name: string; value: string }[];
  close: () => Promise<void>;
};
const running = new Map<string, Promise<DesktopHost>>();
const secureEqual = (a: string, b: string): boolean => {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};

export const launchApprovedApp = async (name: Parameters<LaunchApp>[0], launchAccess?: () => boolean): Promise<{ name: string; processId?: number }> => {
  if (process.platform !== 'win32') throw new Error('DESKTOP_WINDOWS_ONLY');
  const executable = {
    notepad: 'notepad.exe',
    calculator: 'calc.exe',
    paint: 'mspaint.exe',
    explorer: 'explorer.exe',
  } as const;
    const assertAccess = (): void => { if (launchAccess && !launchAccess()) throw new Error('DESKTOP_APP_LAUNCH_DENIED'); };
  assertAccess();
  let path: string;
  if (name === 'choose') {
    const selected = await dialog.showOpenDialog({
      title: 'Choose a Windows application to open',
      buttonLabel: 'Choose application',
      properties: ['openFile'],
      filters: [{ name: 'Windows applications', extensions: ['exe'] }],
    });
    if (selected.canceled || selected.filePaths.length !== 1) throw new Error('DESKTOP_APP_SELECTION_CANCELLED');
    path = selected.filePaths[0];
  } else {
    path = executable[name];
  }
    // A live gateway grant covers this launch. For a custom EXE the native picker is the explicit selection.
  if (!launchAccess && name !== 'choose') {
    const decision = await requestInAppPermission({
      title: 'Open application with Tomny?',
      message: 'Allow the agent to open this application?', detail: path,
      buttons: ['Open', 'Cancel'], cancelId: 1,
    });
    if (decision.response !== 0) throw new Error('DESKTOP_APP_LAUNCH_DENIED');
  }
  assertAccess();
    const processId = await new Promise<number | undefined>((resolve, reject) => {
    const child = spawn(path, [], { detached: true, stdio: 'ignore', windowsHide: false, shell: false });
    child.once('spawn', () => {
      child.unref();
      resolve(child.pid);
    });
    child.once('error', reject);
  });
  return { name, processId };
};

const createHost = async (sessionId: string, workspace?: string, identity?: DesktopOverlayIdentity, monitorBinding?: DesktopMonitorBinding, launchAccess?: () => boolean, systemReadAccess?: () => boolean | undefined, controlAccess?: () => DesktopControlAccess | undefined): Promise<DesktopHost> => {
  if (process.platform !== 'win32') throw new Error('DESKTOP_WINDOWS_ONLY');
  const authorization = 'Bearer ' + randomUUID();
  const sessions = new Map<string, SSEServerTransport>();
  const audit = createDesktopAudit(app.getPath('userData'), sessionId);
  const auditedNative: DesktopNative = async (request) => {
    const windowId = 'windowId' in request ? request.windowId : undefined;
    await audit(request.operation, 'requested', windowId);
    try {
            if (controlAccess && !controlAccess()?.active()) throw new Error('DESKTOP_SESSION_NOT_AUTHORIZED');
            if(appApprovalPending()&&!['windows','foreground'].includes(request.operation))throw new Error('DESKTOP_LOCAL_APPROVAL_PENDING');
      const result = await windowsDesktopNative(request);
      await audit(request.operation, 'completed', windowId);
      return result;
    } catch (error) {
      await audit(request.operation, 'failed', windowId).catch((): void => undefined);
      throw error;
    }
  };
  let controller: ReturnType<typeof createDesktopController>;
    let stopSubscription: (() => void) | undefined;
  let rememberedControl: { clientId: string; scope: DesktopScope; mode: DesktopMode } | undefined;
  let onceControl: { scope: DesktopScope; mode: DesktopMode; window: string; expires: number } | undefined;
  const clearRemembered = () => { stopSubscription?.(); stopSubscription = undefined; rememberedControl = undefined; onceControl = undefined; };
    let emergencyStopped = false;
  const emergencyStop = () => {
    emergencyStopped = true;
    const saved = rememberedControl;
    controller.stop(); clearRemembered();
    if (saved) getDesktopControlConsentStore(saved.scope,saved.mode).revoke(saved.clientId);
  };
  const baseUi = createDesktopOverlay(emergencyStop, identity);
  let monitor: ReturnType<typeof registerDesktopMonitorSession>;
  controller = createDesktopController(auditedNative, {
        ...baseUi,
    activity: label => { baseUi.activity?.(label); monitor?.update(label); },
    setPurpose: purpose => { baseUi.setPurpose?.(purpose); monitor?.update(undefined, purpose); },
    move: (x, y, label) => { monitor?.update(label); monitor?.updatePoint(x,y); return baseUi.move(x,y,label); },
    backgroundPoint: (x,y) => monitor?.updatePoint(x,y),
        externalAuthorization: !!controlAccess,
    approve: async (window, mode = 'direct', scope = 'window', transferCount = 0) => {
      if (!controlAccess) {
        const permitted = await baseUi.approve(window, mode, scope, transferCount);
        await audit('session_authorization', permitted ? 'granted' : 'denied', window.id);
        return permitted;
      }
      const access = controlAccess();
      if (!access?.active() || emergencyStopped) return false;
      const clientId = access.clientId;
      const store = clientId ? getDesktopControlConsentStore(scope, mode) : undefined;
      const generation = clientId && store ? store.generation(clientId) : undefined;
      const revision = store?.revision();
      const valid = () => access.active() && controlAccess()?.clientId === clientId && (!store || (store.revision() === revision && store.generation(clientId!) === generation));
      const exact = window.id + ':' + window.processId + ':' + window.title;
      const current = controller.status();
      const sameOnce = !!onceControl && onceControl.scope === scope && onceControl.mode === mode && onceControl.expires > Date.now() && current.active && (scope === 'full_desktop' || onceControl.window === exact);
            // Explicit app permission is the authority, not a second persistent scope grant.
      // General Desktop permission never implies full Desktop permission.
      const appGranted = scope === 'window' && !transferCount && !!clientId && access.appAllowed?.() === true;
      // External callers never trigger a second control-permission popup.
      // A transfer requires the current owner to release its window first.
      let permitted: boolean | 'always' = appGranted || (!transferCount && clientId && store?.has(clientId)) ? 'always' : !transferCount && sameOnce ? true : false;
      if (scope === 'full_desktop' && !transferCount && !permitted) {
        if (!access.requestFullDesktopConsent) throw new Error('DESKTOP_CHAT_APPROVAL_UNAVAILABLE');
        const decision = await access.requestFullDesktopConsent();
        permitted = decision === 'always' && clientId ? 'always' : decision === 'once';
      }
      if (!valid() || emergencyStopped || (appGranted && access.appAllowed?.() !== true)) permitted = false;
      if (permitted) {
        if (permitted === 'always' && clientId && store) {
          if (!appGranted && !store.has(clientId)) store.grant(clientId);
          clearRemembered();
          rememberedControl = {clientId, scope, mode};
          stopSubscription = store.subscribe(clientId, () => { controller.stop(); clearRemembered(); });
        } else if (!sameOnce || transferCount) {
          clearRemembered();
          onceControl = {scope, mode, window:exact, expires:Date.now()+5*60_000};
          // No-auth clients never obtain a persistent grant.
          if (!clientId) permitted = true;
        }
      }
      await audit('session_authorization', permitted ? 'granted' : 'denied', window.id);
      return valid() && !emergencyStopped && (!appGranted || access.appAllowed?.() === true) ? permitted : false;
    },
  });
    if (monitorBinding) monitor = registerDesktopMonitorSession(monitorBinding, sessionId, identity?.agentName ?? 'Tomny Agent', { status: controller.status, stop: controller.stop, token: controller.monitorToken });
  const fileAuthority = createDesktopFiles(
    {
      select: async () => {
        const selection = await dialog.showOpenDialog({
          title: 'Choose a file for Tomny',
          buttonLabel: 'Grant access',
          properties: ['openFile'],
        });
        return selection.canceled ? undefined : selection.filePaths[0];
      },
      approve: async (operation, name, summary) => {
        const response = await dialog.showMessageBox({
          type: 'warning',
          title: operation === 'send' ? 'Share a selected file?' : 'Edit a selected file?',
          message:
            operation === 'send'
              ? 'Allow this file to be staged for sharing in the current conversation?'
              : 'Allow this exact text edit with a backup?',
          detail: name + '\n' + summary,
          buttons: ['Allow', 'Cancel'],
          defaultId: 1,
          cancelId: 1,
          noLink: true,
        });
        const allowed = response.response === 0;
        await audit('file_' + operation, allowed ? 'granted' : 'denied');
        return allowed;
      },
    },
    workspace
  );
  const fileOperation = async <T>(action: string, run: () => Promise<T>): Promise<T> => {
    await audit(action, 'requested');
    try {
      const result = await run();
      await audit(action, 'completed');
      return result;
    } catch (error) {
      await audit(action, 'failed').catch((): void => undefined);
      throw error;
    }
  };
  const files: DesktopFiles = {
    ...fileAuthority,
    pick: () => fileOperation('file_pick', fileAuthority.pick),
    read: (handle) => fileOperation('file_read', () => fileAuthority.read(handle)),
    edit: (handle, before, after) => fileOperation('file_edit', () => fileAuthority.edit(handle, before, after)),
    stageForConversation: (handle) => fileOperation('file_stage', () => fileAuthority.stageForConversation(handle)),
  };
  const auditedLaunch: LaunchApp = async (name) => {
    await audit('launch_' + name, 'requested');
    try {
      const result = await launchApprovedApp(name, launchAccess);
      await audit('launch_' + name, 'completed');
      return result;
    } catch (error) {
      await audit('launch_' + name, 'failed').catch((): void => undefined);
      throw error;
    }
  };
  const handle = async (req: http.IncomingMessage, res: http.ServerResponse): Promise<void> => {
    if (!secureEqual(req.headers.authorization ?? '', authorization)) {
      res.writeHead(401, { 'WWW-Authenticate': 'Bearer' }).end('Unauthorized');
      return;
    }
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (req.method === 'GET' && url.pathname === '/sse') {
      if (sessions.size >= 8) {
        res.writeHead(429).end('Too many desktop sessions');
        return;
      }
      const transport = new SSEServerTransport('/message', res);
      sessions.set(transport.sessionId, transport);
      // oxlint-disable-next-line unicorn/prefer-add-event-listener -- MCP transport exposes onclose only
      transport.onclose = () => {
        sessions.delete(transport.sessionId);
        controller.stop();
        files.revokeAll();
      };
            const mcp = createDesktopControlMcpServer(controller, auditedLaunch, files);
      if (controlAccess) mcp.tool('tomny_app_control',
                'Control Tomny itself. settings_catalog/settings_get are read-only. settings_set/settings_batch_set/settings_reset only accept registered, schema-validated setting IDs; direct settings require the client settings grant, confirm settings require a local approval every time, and in-app-only/secret values are never sent to the agent. Legacy closeToTray/autoPreviewOfficeFiles keys remain supported. settings_permission_request opens the persistent ordinary-settings grant without changing settings. hide_to_tray/show need app-settings consent; quit schedules graceful restart and direct_start uses the existing authenticated app grant. guide_start supports fixed flows and known targetId; settings_navigate opens a built-in tab or known control; guide_validate requests a renderer DOM inventory for one tab (poll guide_status); settings_actions_catalog lists manual workflows; settings_action opens a locally confirmed manual guide, settings_action_status checks safe backend status where available. audit_log_get_masked returns aggregate counts only. settings_entity_catalog lists supported typed service operations; settings_entity accepts one catalog operation in request, with local confirmation for writes and backend readback. Guide never reads credentials or infers successful execution from a presentation receipt. No arbitrary config key, secret, script or IPC access.',
        {
          action:z.enum(['status','auth_status','settings_permission_request','settings_catalog','settings_get','settings_set','settings_batch_set','settings_reset','hide_to_tray','show','quit','guide_start','guide_status','guide_cancel','direct_start','settings_navigate','guide_validate','settings_actions_catalog','settings_action','settings_action_status','audit_log_get_masked','settings_entity_catalog','settings_entity']),
          key:z.enum(['closeToTray','autoPreviewOfficeFiles']).optional(),
          id:z.string().min(1).max(160).optional(),
          ids:z.array(z.string().min(1).max(160)).min(1).max(32).optional(),
          tab:z.enum(['profile','billing','personal','model','capabilities','pipeline','aiconfig','display','notification','webui','resource','privacy','system','about']).optional(),
          query:z.string().max(120).optional(),
          value:z.unknown().optional(),
          entries:z.array(z.object({id:z.string().min(1).max(160),value:z.unknown()})).min(1).max(32).optional(),
                    flow:z.enum(['close_to_tray','sign_out','sign_in']).optional(),
          targetId:z.string().min(1).max(160).optional(),
          tabId:z.enum(['profile','billing','personal','model','capabilities','pipeline','aiconfig','display','notification','webui','resource','privacy','system','about']).optional(),
          childId:z.string().min(1).max(160).optional(),
                    actionId:z.string().min(1).max(160).optional(),
          request:z.unknown().optional(),
          purpose:z.string().max(80).optional()
        },
        async (args,extra)=>{
          const parsed=appControlSchema.safeParse(args);
          if(!parsed.success)return {isError:true,content:[{type:'text' as const,text:'APP_CONTROL_INVALID_INPUT'}]};
          try{
            const access=controlAccess();
            const live=()=>!extra.signal.aborted&&sessions.has(transport.sessionId)&&access?.active()===true;
            const result=await runTomnyAppControl(parsed.data,access?{clientId:access.clientId,active:live,signal:extra.signal,appAllowed:access.appAllowed}:undefined,sessionId,async purpose=>{
              const w=(await import('@process/bridge/applicationBridge')).getApplicationMainWindow();
              if(!w||w.isDestroyed())throw new Error('APP_CONTROL_WINDOW_UNAVAILABLE');
              const id=w.getNativeWindowHandle().readBigUInt64LE(0).toString();
              return controller.start(id,purpose,'direct',{scope:'window',onConflict:'fail',signal:extra.signal});
            });
            await audit('app_control_'+parsed.data.action,'completed');
            return {content:[{type:'text' as const,text:JSON.stringify(result)}]};
          }catch(error){
            await audit('app_control_'+parsed.data.action,'failed').catch(():undefined=>undefined);
            const message=error instanceof Error?error.message:'';
            return {isError:true,content:[{type:'text' as const,text:/^(APP_CONTROL|DESKTOP)_[A-Z0-9_]+$/.test(message)?message:'APP_CONTROL_FAILED'}]};
          }
        });

      let readApprovedUntil = 0;
      const approveRead = async () => {
        if (!sessions.has(transport.sessionId)) return false;
        // A scoped, live gateway grant covers ordinary read-only system calls.
        // No grant means this is a different operation or a local host; keep its existing consent.
        const delegated = systemReadAccess?.();
        if (delegated !== undefined) {
          await audit('system_read', delegated ? 'granted' : 'denied');
          return delegated && sessions.has(transport.sessionId) && systemReadAccess?.() === true;
        }
        if (Date.now() < readApprovedUntil) return true;
        const vi = app.getLocale().startsWith('vi');
        const { response } = await requestInAppPermission({
          title: vi ? 'Cho phép Agent đọc thông tin máy?' : 'Allow agent to read machine information?',
          message: vi ? 'Cho phép cuộc trò chuyện đọc thông số máy, tiến trình và danh sách ứng dụng trong 5 phút?' : 'Allow this conversation to read machine metrics, processes and installed apps for 5 minutes?',
          detail: vi ? 'Thông tin có thể được gửi tới mô hình AI đang sử dụng. Không cấp quyền thay đổi hệ thống.' : 'Information may be sent to the selected AI model. This does not authorize system changes.',
          buttons: [vi ? 'Cho phép' : 'Allow', vi ? 'Từ chối' : 'Deny'], cancelId: 1,
        });
        const allowed = response === 0 && sessions.has(transport.sessionId);
        await audit('system_read', allowed ? 'granted' : 'denied');
        if (allowed) readApprovedUntil = Date.now() + 5 * 60 * 1000;
        return allowed;
      };
            const storageSessionActive = () => sessions.has(transport.sessionId);
      registerStorageCleanupTool(mcp, {
        external: false, execute: requestStorageCleanup, isAuthorized: storageSessionActive, approve: approveRead,
      });
      registerSystemManagerAgentTool(mcp, {
        approveRead,
        getSnapshot: () => getSystemInfoService().getSnapshot(),
        getTelemetry: getSharedWindowsTelemetry,
        getStorage: getStorageCenterSummary,
                        getCleanupEstimate: getStorageCleanupEstimate,
        diskAnalysis: mount => requestDiskAnalysis(mount,true,()=>sessions.has(transport.sessionId)),
        measureApp: id => requestAppMeasurement(id,()=>sessions.has(transport.sessionId)),
        uninstallApp: id => requestAppUninstall(id,()=>sessions.has(transport.sessionId)),
        emptyRecycleBin: mount => requestEmptyRecycleBin(mount,()=>sessions.has(transport.sessionId)),
                cleanTemp: () => requestStorageCleanup('old-temp', storageSessionActive),
                cleanProjectBuilds: () => requestStorageCleanup('project-builds', storageSessionActive), 
        analyzeStorage: async () => {
          await audit('storage_analysis', 'requested');
          const report = await requestStorageAnalysis(true);
          if (!sessions.has(transport.sessionId)) return null;
          await audit('storage_analysis', report ? 'completed' : 'denied');
          return report;
        },
        cleanManagedStorage: async () => {
          await audit('storage_cleanup', 'requested');
          if (!sessions.has(transport.sessionId)) return { state: 'cancelled' };
          const result = await requestStorageCleanup('managed-cache', storageSessionActive) as { state: string };
          await audit('storage_cleanup', result.state === 'completed' ? 'completed' : 'denied');
          return result;
        },
        openStoragePage: async page => {
          if (!sessions.has(transport.sessionId)) return false;
                    if(controlAccess){
            if(!controlAccess()?.active())return false;
          }else{
            const result=await requestInAppPermission({title:'Open Windows Settings?',message:'Allow Agent to open the Windows '+page+' settings page?',buttons:['Open','Cancel'],cancelId:1});
            if(result.response!==0)return false;
          }
          if(!sessions.has(transport.sessionId)||appApprovalPending()||(controlAccess&&!controlAccess()?.active()))return false;
          await audit('storage_settings_' + page, 'granted');
          return openStorageNativePage(page);
        },
        controlProcess: async (request) => {
          if (!sessions.has(transport.sessionId)) return { ok: false, code: 'cancelled', affected: 0 };
          await audit('system_process_' + request.action, 'requested');
          const result = await requestWindowsProcessControl(request);
          await audit('system_process_' + request.action, result.ok ? 'completed' : 'failed');
          return result;
        },
      });
      await mcp.connect(transport);
      return;
    }
    if (req.method === 'POST' && url.pathname === '/message') {
      const transport = sessions.get(url.searchParams.get('sessionId') ?? '');
      if (!transport) {
        res.writeHead(404).end('Desktop session unavailable');
        return;
      }
      await transport.handlePostMessage(req, res);
      return;
    }
    res.writeHead(404).end();
  };
  const server = http.createServer((req, res) => {
    void handle(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500).end('Desktop MCP error');
      else res.destroy();
    });
  });
  const port = await new Promise<number>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (address && typeof address === 'object') resolve(address.port);
      else reject(new Error('DESKTOP_HOST_BIND_FAILED'));
    });
  });
  return {
    url: 'http://127.0.0.1:' + port + '/sse',
    headers: [{ name: 'Authorization', value: authorization }],
    close: async () => {
                  controller.dispose();
      clearRemembered();
      monitor?.remove();
      files.revokeAll();
      await Promise.all([...sessions.values()].map((transport) => transport.close()));
      sessions.clear();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      running.delete(sessionId);
    },
  };
};

export const startDesktopControlMcpHost = (sessionId: string, workspace?: string, identity?: DesktopOverlayIdentity, monitorBinding?: DesktopMonitorBinding, launchAccess?: () => boolean, systemReadAccess?: () => boolean | undefined, controlAccess?: () => DesktopControlAccess | undefined): Promise<DesktopHost> => {
  if (!/^[A-Za-z0-9._:@-]{1,200}$/u.test(sessionId)) throw new Error('DESKTOP_SESSION_ID_INVALID');
  let host = running.get(sessionId);
  if (!host) {
    host = createHost(sessionId, workspace, identity, monitorBinding, launchAccess, systemReadAccess, controlAccess).catch((error: unknown) => {
      running.delete(sessionId);
      throw error;
    });
    running.set(sessionId, host);
  }
  return host;
};
export const stopDesktopControlMcpHosts = async (): Promise<void> => {
  const all = [...running.values()];
  running.clear();
  await Promise.all(all.map(async (host) => (await host).close().catch((): void => undefined)));
};
app.once('before-quit', () => {
  void stopDesktopControlMcpHosts();
});
