/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { IChannelPairingRequest, IChannelPendingVerification, IChannelPluginStatus, IChannelUser } from '@/common/types/channel/channel';
import { telegramChannel as channel } from '@/common/adapter/ipcBridge';
import { ipcBridge } from '@/common';
import { getAgents } from '@/renderer/hooks/agent/useAgents';
import { configService } from '@/common/config/configService';

import { getAgentModes, getFullAutoMode } from '@/renderer/utils/model/agentModes';
import GoogleModelSelector from '@/renderer/pages/conversation/platforms/gemini/GoogleModelSelector';
import type { GoogleModelSelection } from '@/renderer/pages/conversation/platforms/gemini/useGoogleModelSelection';
import { Button, Dropdown, Empty, Input, Menu, Message, Modal, Select, Spin, Switch, Tooltip } from '@arco-design/web-react';
import { useConfig } from '@/renderer/hooks/config/useConfig';
import { useDefaultWorkspace } from '@/renderer/hooks/system/useDefaultWorkspace';
import { CheckOne, CloseOne, Copy, Delete, Down, Refresh } from '@icon-park/react';
import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

/**
 * Preference row component
 */
const PreferenceRow: React.FC<{
  label: string;
  description?: React.ReactNode;
  extra?: React.ReactNode;
  children: React.ReactNode;
}> = ({ label, description, extra, children }) => (
  <div className='flex items-center justify-between gap-24px py-12px'>
    <div className='flex-1'>
      <div className='flex items-center gap-8px'>
        <span className='text-14px text-t-primary'>{label}</span>
        {extra}
      </div>
      {description && <div className='text-12px text-t-tertiary mt-2px'>{description}</div>}
    </div>
    <div className='flex items-center'>{children}</div>
  </div>
);

/**
 * Section header component
 */
const SectionHeader: React.FC<{ title: string; action?: React.ReactNode }> = ({ title, action }) => (
  <div className='flex items-center justify-between mb-12px'>
    <h3 className='text-14px font-500 text-t-primary m-0'>{title}</h3>
    {action}
  </div>
);

interface TelegramConfigFormProps {
  pluginStatus: IChannelPluginStatus | null;
  modelSelection: GoogleModelSelection;
  /** The speech-to-text model for voice messages. Left unset, the bot says that voice is not set up. */
  voiceModelSelection?: GoogleModelSelection;
  onStatusChange: (status: IChannelPluginStatus | null) => void;
  onTokenChange?: (token: string) => void;
}

const TelegramConfigForm: React.FC<TelegramConfigFormProps> = ({
  pluginStatus,
  modelSelection,
  voiceModelSelection,
  onStatusChange,
  onTokenChange,
}) => {
  const { t } = useTranslation();
  const [localVoice, setLocalVoice] = useConfig('assistant.telegram.sttLocal');
    const [telegramWorkspace, setTelegramWorkspace] = useConfig('assistant.telegram.workspace');
    const [fileTransfer, setFileTransfer] = useConfig('assistant.telegram.fileTransfer');
  const [computerControl, setComputerControl] = useConfig('assistant.telegram.computerControl');
  const { status: defaultWorkspace } = useDefaultWorkspace();

  const [telegramToken, setTelegramToken] = useState('');
  const [testLoading, setTestLoading] = useState(false);
  const [tokenTested, setTokenTested] = useState(false);
  const [testedBotUsername, setTestedBotUsername] = useState<string | null>(null);
  const [pairingLoading, setPairingLoading] = useState(false);
  const [usersLoading, setUsersLoading] = useState(false);
    const [pendingPairings, setPendingPairings] = useState<IChannelPairingRequest[]>([]);
  const [pendingVerifications, setPendingVerifications] = useState<IChannelPendingVerification[]>([]);
  const [revealingUserId, setRevealingUserId] = useState<string | null>(null);
  const [authorizedUsers, setAuthorizedUsers] = useState<IChannelUser[]>([]);
  const [manualPairingCode, setManualPairingCode] = useState('');
  const [manualApproving, setManualApproving] = useState(false);

  // Agent selection (used for Telegram conversations)
  const [availableAgents, setAvailableAgents] = useState<
    Array<{ agent_type: string; backend?: string; name: string; id?: string }>
  >([]);
  const [selectedAgent, setSelectedAgent] = useState<{
    agent_type: string;
    backend?: string;
    name?: string;
    id?: string;
  }>({ agent_type: 'tomnyagentic' });

  const [permissionMode, setPermissionMode] = useState('yolo');

  // Load pending pairings
  const loadPendingPairings = useCallback(async () => {
    setPairingLoading(true);
    try {
      const pairings = await channel.getPendingPairings.invoke();
      if (pairings) {
        setPendingPairings(pairings.filter((p) => p.platformType === 'telegram'));
      }
    } catch (error) {
      console.error('[ChannelSettings] Failed to load pending pairings:', error);
    } finally {
      setPairingLoading(false);
    }
  }, []);

    // Only metadata is loaded; six-digit codes stay in Main until an explicit Desktop reveal.
  const loadPendingVerifications = useCallback(async () => {
    try {
      setPendingVerifications(await channel.getPendingVerifications.invoke() ?? []);
    } catch (error) {
      console.warn('[TelegramConfig] Could not load pending verification metadata:', error);
    }
  }, []);

  // Load authorized users
  const loadAuthorizedUsers = useCallback(async () => {
    setUsersLoading(true);
    try {
      const users = await channel.getAuthorizedUsers.invoke();
      if (users) {
        setAuthorizedUsers(users.filter((u) => u.platformType === 'telegram'));
      }
    } catch (error) {
      console.error('[ChannelSettings] Failed to load authorized users:', error);
    } finally {
      setUsersLoading(false);
    }
  }, []);

  // Initial load
  useEffect(() => {
        void loadPendingPairings();
    void loadPendingVerifications();
    void loadAuthorizedUsers();
  }, [loadPendingPairings, loadPendingVerifications, loadAuthorizedUsers]);

  // Load available agents + saved selection
  useEffect(() => {
    const loadAgentsAndSelection = async () => {
      try {
        const [agentsResp, saved, savedPermissionMode] = await Promise.all([
          getAgents(),
          configService.get('assistant.telegram.agent'),
          configService.get('assistant.telegram.permissionMode'),
        ]);

        if (Array.isArray(agentsResp)) {
          const list = agentsResp.map((a) => ({
            agent_type: a.agent_type,
            backend: a.backend,
            name: a.name,
            id: a.id,
          }));
          setAvailableAgents(list);
        }

        if (saved && typeof saved === 'object') {
          const s = saved as Record<string, unknown>;
          let agentType = typeof s.agent_type === 'string' ? s.agent_type : undefined;
          const backend = typeof s.backend === 'string' ? s.backend : undefined;

          if (!agentType && backend) {
            agentType = ['tomnyagentic', 'tomni-cli', 'openclaw-gateway', 'nanobot', 'remote'].includes(backend)
              ? backend
              : 'acp';
          }

          if (agentType) {
            setSelectedAgent({
              agent_type: agentType,
              backend,
              // Legacy rows persist `custom_agent_id`; new rows write
              // `id`. Accept either so switching across builds doesn't
              // silently drop the user's agent pick.
              id: (s.id as string | undefined) ?? (s.custom_agent_id as string | undefined),
              name: s.name as string | undefined,
            });
          }
        } else if (typeof saved === 'string') {
          // Very old legacy rows store just the backend/agent-type
          // string. Top-level AgentTypes pass through verbatim; any
          // other value is an ACP vendor label.
          const agentType = ['tomnyagentic', 'tomni-cli', 'openclaw-gateway', 'nanobot', 'remote'].includes(saved)
            ? saved
            : 'acp';
          setSelectedAgent({ agent_type: agentType, backend: saved });
        }
        if (typeof savedPermissionMode === 'string' && savedPermissionMode) {
          setPermissionMode(savedPermissionMode);
        }
      } catch (error) {
        console.error('[TelegramConfig] Failed to load agents:', error);
      }
    };

    void loadAgentsAndSelection();
  }, []);

  const persistSelectedAgent = async (agent: { agent_type: string; backend?: string; id?: string; name?: string }) => {
    // Write both `id` (new unified AgentMetadata field) and
    // `custom_agent_id` (legacy channel-plugin field) so older reads
    // keep working until every consumer migrates off the legacy name.
    const payload = {
      agent_type: agent.agent_type,
      backend: agent.backend,
      id: agent.id,
      custom_agent_id: agent.id,
      name: agent.name,
    };
    try {
            // OpenClaw ACP uses Tomny's permission gate, not OpenCode Build/Plan modes.
      // Never grant remote full-access merely by switching the selected Agent.
      const nextPermissionMode = agent.agent_type === 'acp' && agent.backend === 'openclaw'
        ? 'default'
        : getFullAutoMode(agent.backend ?? agent.agent_type);
      await configService.set('assistant.telegram.agent', payload);
      await configService.set('assistant.telegram.permissionMode', nextPermissionMode);
      setPermissionMode(nextPermissionMode);
      await channel.syncChannelSettings
        .invoke({ platform: 'telegram' })
        .catch((err) => console.warn('[TelegramConfig] syncChannelSettings failed:', err));
      Message.success(t('settings.assistant.agentSwitched', 'Agent switched successfully'));
    } catch (error) {
      console.error('[TelegramConfig] Failed to save agent:', error);
      Message.error(t('common.saveFailed', 'Failed to save'));
    }
  };

  const persistPermissionMode = async (mode: string) => {
    try {
      await configService.set('assistant.telegram.permissionMode', mode);
      setPermissionMode(mode);
      await channel.syncChannelSettings
        .invoke({ platform: 'telegram' })
        .catch((err) => console.warn('[TelegramConfig] syncChannelSettings failed:', err));
      Message.success(t('settings.assistant.permissionModeSaved', 'Permission mode saved'));
    } catch (error) {
      console.error('[TelegramConfig] Failed to save permission mode:', error);
      Message.error(t('settings.assistant.permissionModeSaveFailed', 'Failed to save permission mode'));
    }
  };

  // Listen for pairing requests
  useEffect(() => {
    const unsubscribe = channel.pairingRequested.on((request) => {
      if (request.platformType !== 'telegram') return;
      setPendingPairings((prev) => {
        const exists = prev.some((p) => p.code === request.code);
        if (exists) return prev;
        return [request, ...prev];
      });
    });
    return () => unsubscribe();
  }, []);

  // Listen for user authorization
  useEffect(() => {
    const unsubscribe = channel.userAuthorized.on((user) => {
      setAuthorizedUsers((prev) => {
        const exists = prev.some((u) => u.id === user.id);
        if (exists) return prev;
        return [user, ...prev];
      });
      setPendingPairings((prev) => prev.filter((p) => p.platformUserId !== user.platformUserId));
    });
    return () => unsubscribe();
  }, []);

  // Test Telegram connection
  const handleTestConnection = async () => {
    if (!telegramToken.trim()) {
      Message.warning(t('settings.assistant.tokenRequired', 'Please enter a bot token'));
      return;
    }

    setTestLoading(true);
    setTokenTested(false);
    setTestedBotUsername(null);
    try {
      // testPlugin returns { success, botUsername?, error? } directly
      const result = await channel.testPlugin.invoke({
        plugin_id: 'telegram',
        token: telegramToken.trim(),
      });

      if (result.success) {
        setTokenTested(true);
        setTestedBotUsername(result.bot_username || null);
        Message.success(
          t('settings.assistant.connectionSuccess', {
            defaultValue: 'Connected! Bot: @{{username}}',
            username: result.bot_username || 'unknown',
          })
        );

        // Auto-enable bot after successful test
        await handleAutoEnable();
      } else {
        setTokenTested(false);
        Message.error(result.error || t('settings.assistant.connectionFailed', 'Connection failed'));
      }
    } catch (error: any) {
      setTokenTested(false);
      Message.error(error.message || t('settings.assistant.connectionFailed', 'Connection failed'));
    } finally {
      setTestLoading(false);
    }
  };

  // Auto-enable plugin after successful test
  const handleAutoEnable = async () => {
    try {
      // enablePlugin returns void; success if no throw
      await channel.enablePlugin.invoke({
        plugin_id: 'telegram',
        config: { credentials: { token: telegramToken.trim() } },
      });

      Message.success(t('settings.assistant.pluginEnabled', 'Telegram bot enabled'));
      const plugins = await channel.getPluginStatus.invoke();
      if (plugins) {
        const telegramPlugin = plugins.find((p) => p.type === 'telegram');
        onStatusChange(telegramPlugin || null);
      }
    } catch (error: unknown) {
      console.error('[ChannelSettings] Auto-enable failed:', error);
    }
  };

  // Reset token tested state when token changes
  const handleTokenChange = (value: string) => {
    setTelegramToken(value);
    setTokenTested(false);
    setTestedBotUsername(null);
    onTokenChange?.(value);
  };

      const showVerificationCode = (challenge: { verificationCode: string; expiresAt: number }) => {
    if (challenge.expiresAt <= Date.now()) {
      Message.warning('Mã đã hết hạn. Hãy gửi /start trong Telegram để ghép cặp lại.');
      void loadPendingVerifications();
      return;
    }
    Modal.info({
      title: 'Xác minh Telegram — bước cuối',
      content: (
        <div className='flex flex-col gap-8px'>
          <p>Chỉ nhập mã này trong cuộc chat riêng với Telegram Bot.</p>
          <strong className='text-28px tracking-4px text-center'>{challenge.verificationCode}</strong>
          <p>Mã có hiệu lực đến {formatTime(challenge.expiresAt)}. Người dùng chưa được cấp quyền tới khi nhập đúng mã.</p>
        </div>
      ),
      okText: 'Đã hiểu',
    });
  };

  const handleRevealVerification = async (platformUserId: string) => {
    setRevealingUserId(platformUserId);
    try {
      const challenge = await channel.revealVerification.invoke({ platformUserId });
      showVerificationCode(challenge);
      await loadPendingVerifications();
    } catch (error: unknown) {
      Message.warning(error instanceof Error ? error.message : String(error));
      await loadPendingVerifications();
    } finally {
      setRevealingUserId(null);
    }
  };

  // Approve pairing
  const handleApprovePairing = async (code: string) => {
    const trimmed = code?.trim();
    if (!trimmed) {
      Message.warning('Vui long nhap ma pairing');
      return;
    }
    setManualApproving(true);
              try {
      const challenge = await channel.approvePairing.invoke({ code: trimmed });
      showVerificationCode(challenge);
      await loadPendingVerifications();
      await loadPendingPairings();
      await loadAuthorizedUsers();
      setManualPairingCode('');
    } catch (error: unknown) {
      Message.error(error instanceof Error ? error.message : String(error));
    } finally {
      setManualApproving(false);
    }
  };

  // Reject pairing
  const handleRejectPairing = async (code: string) => {
    try {
      await channel.rejectPairing.invoke({ code });
      Message.info(t('settings.assistant.pairingRejected', 'Pairing rejected'));
      await loadPendingPairings();
    } catch (error: unknown) {
      Message.error(error instanceof Error ? error.message : String(error));
    }
  };

  // Revoke user
  const handleRevokeUser = async (user_id: string) => {
    try {
      await channel.revokeUser.invoke({ user_id });
      Message.success(t('settings.assistant.userRevoked', 'User access revoked'));
      await loadAuthorizedUsers();
    } catch (error: unknown) {
      Message.error(error instanceof Error ? error.message : String(error));
    }
  };

  // Copy to clipboard
  const copyToClipboard = (text: string) => {
    void navigator.clipboard.writeText(text);
    Message.success(t('common.copySuccess', 'Copied'));
  };

  // Format timestamp
  const formatTime = (timestamp: number) => {
    return new Date(timestamp).toLocaleString();
  };

  // Calculate remaining time
  const getRemainingTime = (expiresAt: number) => {
    const remaining = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000 / 60));
    return `${remaining} min`;
  };

  const showModelSelector = selectedAgent.agent_type === 'tomnyagentic';

    const isOpenClawAcp = selectedAgent.agent_type === 'acp' && selectedAgent.backend === 'openclaw';
  const permissionOptions = isOpenClawAcp ? [
    { value: 'default', label: 'Hỏi quyền', description: 'Các yêu cầu quyền ACP cần được phê duyệt.' },
    { value: 'full-access', label: 'Toàn quyền', description: 'Tự chấp thuận yêu cầu ACP; chỉ bật khi chủ máy đồng ý.' },
  ] : getAgentModes(selectedAgent.backend ?? selectedAgent.agent_type);
  const activePermissionMode = permissionOptions.some((option) => option.value === permissionMode)
    ? permissionMode
    : isOpenClawAcp ? 'default' : getFullAutoMode(selectedAgent.backend ?? selectedAgent.agent_type);
  const agentOptions: Array<{
    agent_type: string;
    backend?: string;
    name: string;
    id?: string;
  }> = availableAgents.length > 0 ? availableAgents : [{ agent_type: 'tomnyagentic', name: 'Tomny Agentic' }];

  return (
        <div className='flex flex-col gap-24px'>
      <div className='text-12px text-t-secondary'>
        {t('settings.assistant.telegramNotifyExistingBot', 'Bot đã ghép nối cũng nhận thông báo từ Agent Desktop. Khi chỉ có một người dùng đã xác minh, Agent có thể dùng telegram_notify sau khi bạn duyệt nội dung gửi. Không cần tạo bot mới.')}
      </div>
      <PreferenceRow
        label={t('settings.assistant.botToken', 'Bot Token')}
        description={t(
          'settings.assistant.botTokenDesc',
          'Open Telegram, find @BotFather and send /newbot to get your Bot Token.'
        )}
      >
        <div className='flex items-center gap-8px'>
          {authorizedUsers.length > 0 ? (
            <Tooltip
              content={t(
                'settings.assistant.tokenLocked',
                'Please close the Channel and delete all authorized users before modifying the configuration'
              )}
            >
              <span>
                <Input.Password
                  value={telegramToken}
                  onChange={handleTokenChange}
                  placeholder={
                    authorizedUsers.length > 0 || pluginStatus?.hasToken ? '••••••••••••••••' : '123456:ABC-DEF...'
                  }
                  style={{ width: 240 }}
                  visibilityToggle
                  disabled={authorizedUsers.length > 0}
                />
              </span>
            </Tooltip>
          ) : (
            <Input.Password
              value={telegramToken}
              onChange={handleTokenChange}
              placeholder={
                authorizedUsers.length > 0 || pluginStatus?.hasToken ? '••••••••••••••••' : '123456:ABC-DEF...'
              }
              style={{ width: 240 }}
              visibilityToggle
              disabled={authorizedUsers.length > 0}
            />
          )}
          {authorizedUsers.length > 0 ? (
            <Tooltip
              content={t(
                'settings.assistant.tokenLocked',
                'Please close the Channel and delete all authorized users before modifying the configuration'
              )}
            >
              <span>
                <Button
                  type='outline'
                  loading={testLoading}
                  onClick={handleTestConnection}
                  disabled={authorizedUsers.length > 0}
                >
                  {t('settings.assistant.testConnection', 'Test')}
                </Button>
              </span>
            </Tooltip>
          ) : (
            <Button
              type='outline'
              loading={testLoading}
              onClick={handleTestConnection}
              disabled={authorizedUsers.length > 0}
            >
              {t('settings.assistant.testConnection', 'Test')}
            </Button>
          )}
        </div>
      </PreferenceRow>

      {/* Agent Selection */}
      <div className='flex flex-col gap-8px'>
        <PreferenceRow
          label={t('settings.agent', 'Agent')}
          description={t('settings.assistant.agentDescTelegram', 'Used for Telegram conversations')}
        >
          <Dropdown
            trigger='click'
            position='br'
            droplist={
              <Menu
                selectedKeys={[
                  selectedAgent.id
                    ? `${selectedAgent.agent_type}|${selectedAgent.id}`
                    : selectedAgent.backend || selectedAgent.agent_type,
                ]}
              >
                {agentOptions.map((a) => {
                  const key = a.id ? `${a.agent_type}|${a.id}` : a.backend || a.agent_type;
                  return (
                    <Menu.Item
                      key={key}
                      onClick={() => {
                        const currentKey = selectedAgent.id
                          ? `${selectedAgent.agent_type}|${selectedAgent.id}`
                          : selectedAgent.backend || selectedAgent.agent_type;
                        if (key === currentKey) return;
                        const next = {
                          agent_type: a.agent_type,
                          backend: a.backend,
                          id: a.id,
                          name: a.name,
                        };
                        setSelectedAgent(next);
                        void persistSelectedAgent(next);

                        if (next.agent_type === 'tomnyagentic') {
                          const savedModel = configService.get('assistant.telegram.defaultModel');
                          const providers = modelSelection.providers;
                          const savedProviderExists = savedModel?.id && providers.some((p) => p.id === savedModel.id);
                          if (!savedProviderExists && providers.length > 0) {
                            const firstProvider = providers[0];
                            if (firstProvider.id && firstProvider.models?.[0]) {
                              void modelSelection.handleSelectModel(firstProvider, firstProvider.models[0]);
                            }
                          }
                        }
                      }}
                    >
                      {a.name}
                    </Menu.Item>
                  );
                })}
              </Menu>
            }
          >
            <Button type='secondary' className='min-w-160px flex items-center justify-between gap-8px'>
              <span className='truncate'>
                {selectedAgent.name ||
                  availableAgents.find(
                    (a) =>
                      (a.id ? `${a.agent_type}|${a.id}` : a.backend || a.agent_type) ===
                      (selectedAgent.id
                        ? `${selectedAgent.agent_type}|${selectedAgent.id}`
                        : selectedAgent.backend || selectedAgent.agent_type)
                  )?.name ||
                  selectedAgent.agent_type}
              </span>
              <Down theme='outline' size={14} />
            </Button>
          </Dropdown>
        </PreferenceRow>
      </div>

      {/* Telegram permission mode */}
      <PreferenceRow
        label={t('settings.assistant.permissionMode', 'Permission Mode')}
        description={t(
          'settings.assistant.permissionModeDescTelegram',
          'Choose whether Telegram asks before tools edit files or run commands'
        )}
      >
        {permissionOptions.length > 0 ? (
          <Dropdown
            trigger='click'
            position='br'
            droplist={
              <Menu selectedKeys={[activePermissionMode]}>
                {permissionOptions.map((option) => (
                  <Menu.Item
                    key={option.value}
                    title={option.description}
                    onClick={() => {
                                             if (option.value === activePermissionMode) return;
                       if (isOpenClawAcp && option.value === 'full-access') {
                         Modal.confirm({
                           title: 'Cho phép OpenClaw thực thi công cụ qua Telegram?',
                           content: 'Chỉ bật trên máy của bạn. OpenClaw có thể thực thi lệnh hệ thống khi nhận yêu cầu từ người dùng Telegram đã ghép cặp. Quyền ACP sẽ được tự chấp thuận, nhưng chính sách exec riêng của OpenClaw vẫn áp dụng. Gửi /new để dùng quyền mới.',
                           okText: 'Tôi đồng ý',
                           cancelText: 'Hủy',
                           onOk: () => persistPermissionMode('full-access'),
                         });
                         return;
                       }
                       void persistPermissionMode(option.value);
                    }}
                  >
                    {option.label}
                  </Menu.Item>
                ))}
              </Menu>
            }
          >
            <Button type='secondary' className='min-w-160px flex items-center justify-between gap-8px'>
              <span className='truncate'>
                {permissionOptions.find((option) => option.value === activePermissionMode)?.label ??
                  activePermissionMode}
              </span>
              <Down theme='outline' size={14} />
            </Button>
          </Dropdown>
        ) : (
          <span className='text-12px text-t-tertiary'>
            {t('settings.assistant.permissionModeUnavailable', 'This agent does not expose permission modes')}
          </span>
        )}
      </PreferenceRow>

             {/* Desktop-only consent; Telegram callers cannot self-enable Computer Use. */}
       <PreferenceRow
         label={t('settings.assistant.telegramComputerControl', 'Điều khiển Browser và Windows từ Telegram')}
         description={t('settings.assistant.telegramComputerControlDesc',
           'Mặc định tắt. Cần Tomny Agentic và Permission Mode YOLO. Mở ứng dụng hoặc điều khiển cửa sổ vẫn cần xác nhận trên máy. Gửi /new sau khi đổi quyền.')}
       >
         <Switch
           checked={computerControl === true}
           onChange={(checked) => {
             if (!checked) {
               void setComputerControl(false);
               return;
             }
             if (selectedAgent.agent_type !== 'tomnyagentic'
               || !['yolo', 'full-access'].includes(activePermissionMode)) {
               Message.warning('Chọn Tomny Agentic và Permission Mode YOLO trước khi bật điều khiển máy tính.');
               return;
             }
             Modal.confirm({
               title: 'Cấp quyền điều khiển máy tính cho Agent Telegram?',
               content: 'Chỉ người dùng Telegram đã ghép cặp mới gửi lệnh. Agent có thể dùng Browser và yêu cầu điều khiển Windows, nhưng mỗi ứng dụng/cửa sổ vẫn cần xác nhận tại máy. Dùng /new để tạo phiên mới.',
               okText: 'Tôi đồng ý',
               cancelText: 'Hủy',
               onOk: () => setComputerControl(true),
             });
           }}
         />
       </PreferenceRow>

       {/* Telegram workspace is independent of any previously opened chat. */}
      <PreferenceRow
        label='Workspace Telegram'
        description='Workspace cho chat Telegram mới. Nếu chưa chọn, dùng workspace mặc định của Tomny. Gửi /new trong Telegram để áp dụng thay đổi.'
      >
        <div className='flex flex-col items-end gap-6px'>
          <span className='text-12px text-t-tertiary max-w-300px truncate' title={telegramWorkspace || defaultWorkspace?.path || ''}>
            {telegramWorkspace || defaultWorkspace?.path || 'Đang tải workspace mặc định…'}
          </span>
          <div className='flex items-center gap-8px'>
            <Button size='small' type='outline' onClick={() => {
              void (async () => {
                try {
                  const folders = await ipcBridge.dialog.showOpen.invoke({ properties: ['openDirectory'] });
                  if (folders?.[0]) await setTelegramWorkspace(folders[0]);
                } catch {
                  Message.error('Không thể chọn workspace Telegram.');
                }
              })();
            }}>Chọn thư mục</Button>
            <Button size='small' type='text' disabled={!telegramWorkspace}
              onClick={() => void setTelegramWorkspace('')}>Dùng mặc định</Button>
          </div>
        </div>
      </PreferenceRow>
            <PreferenceRow
        label={t('settings.assistant.telegramFileMode', 'Truyền file Telegram')}
        description={t('settings.assistant.telegramFileModeDesc',
          'Cloud: nhận 20 MB, gửi 50 MB/file. Local Bot API: tối đa 2.000 MB/file nếu bạn tự chạy server ở máy này. Hãy tắt bot trước khi đổi chế độ.')}
      >
        <Select size='small' style={{ width: 190 }} value={fileTransfer?.mode ?? 'cloud'}
          disabled={pluginStatus?.enabled === true}
          onChange={(mode: 'cloud' | 'local') =>
            void setFileTransfer({ ...fileTransfer, mode })}>
          <Select.Option value='cloud'>Cloud Bot API</Select.Option>
          <Select.Option value='local'>Local Bot API (2 GB)</Select.Option>
        </Select>
      </PreferenceRow>
      {fileTransfer?.mode === 'local' && (
        <>
          <PreferenceRow
            label={t('settings.assistant.telegramLocalEndpoint', 'Local Bot API URL')}
            description={t('settings.assistant.telegramLocalEndpointDesc',
              'Chỉ cho phép localhost / 127.0.0.1 và cổng HTTP. Cần chạy telegram-bot-api --local với API ID và API hash riêng, rồi gọi logOut ở cloud trước khi chuyển.')}
          >
            <Input style={{ width: 220 }} value={fileTransfer.localApiUrl ?? 'http://127.0.0.1:8081'}
              disabled={pluginStatus?.enabled === true}
              onChange={(localApiUrl) => void setFileTransfer({ ...fileTransfer, mode: 'local', localApiUrl })} />
          </PreferenceRow>
          <PreferenceRow
            label={t('settings.assistant.telegramLocalFilesRoot', 'Thư mục file Bot API Server')}
            description={t('settings.assistant.telegramLocalFilesRootDesc',
              'Chọn thư mục dữ liệu do Local Bot API Server quản lý, chỉ file từ thư mục này mới được đọc.')}
          >
            <div className='flex items-center gap-8px'>
              <span className='text-12px max-w-180px truncate' title={fileTransfer.localFilesRoot ?? ''}>
                {fileTransfer.localFilesRoot || 'Chưa chọn'}
              </span>
              <Button size='small' type='outline' disabled={pluginStatus?.enabled === true} onClick={() => {
                void (async () => {
                  try {
                    const folders = await ipcBridge.dialog.showOpen.invoke({ properties: ['openDirectory'] });
                    if (folders?.[0]) await setFileTransfer({ ...fileTransfer, mode: 'local', localFilesRoot: folders[0] });
                  } catch { Message.error('Không chọn được thư mục Local Bot API.'); }
                })();
              }}>Chọn</Button>
            </div>
          </PreferenceRow>
        </>
      )}
      {/* Default Model Selection */}
      <PreferenceRow
        label={t('settings.assistant.defaultModel', 'Default Model')}
        description={t('settings.assistant.defaultModelDesc', 'Model used for Telegram conversations')}
      >
        <GoogleModelSelector
          selection={showModelSelector ? modelSelection : undefined}
          disabled={!showModelSelector}
          label={
            !showModelSelector
              ? t('settings.assistant.autoFollowCliModel', 'Automatically follow the model when CLI is running')
              : undefined
          }
          variant='settings'
        />
      </PreferenceRow>

      {/* Voice messages: a speech-to-text model; without one the bot replies that voice is not set up */}
      {voiceModelSelection && (
        <PreferenceRow
          label={t('settings.assistant.voiceModel', 'Voice model')}
          description={t(
            'settings.assistant.voiceModelDesc',
            'Speech-to-text model (for example Whisper on an OpenAI-compatible provider). The audio is sent to that provider, and the text is shown in Telegram with a confirm button before anything runs.'
          )}
        >
          <GoogleModelSelector selection={voiceModelSelection} variant='settings' />
        </PreferenceRow>
      )}
      {/* Voice messages on this computer: Whisper INT8, no audio leaves the machine */}
      <PreferenceRow
        label={t('settings.assistant.voiceLocal', 'Local Whisper (INT8)')}
        description={t(
          'settings.assistant.voiceLocalDesc',
          'Nhận dạng giọng nói trên máy. PhoWhisper-medium mặc định cố định tiếng Việt, nên các tên tiếng Anh như Chrome có thể bị nghe thành từ tiếng Việt. Để nghe Việt/Anh xen kẽ, chọn Whisper đa ngôn ngữ (khuyến nghị thử small/medium), cài model bằng scripts/setup-local-whisper.py. Vẫn phải xác nhận câu trước khi Agent thực thi.'
        )}
      >
        <div className='flex items-center gap-8px'>
          <Select
            size='small'
            style={{ width: 170 }}
            disabled={localVoice?.enabled === false}
            value={localVoice?.size ?? 'pho-medium'}
            onChange={(size: 'tiny' | 'base' | 'small' | 'medium' | 'pho-medium') =>
              void setLocalVoice({ ...localVoice, enabled: localVoice?.enabled !== false, size })
            }
          >
            <Select.Option value='tiny'>tiny · ~75 MB</Select.Option>
            <Select.Option value='base'>base · ~145 MB</Select.Option>
            <Select.Option value='small'>small · ~480 MB</Select.Option>
            <Select.Option value='medium'>medium · ~1.5 GB</Select.Option>
            <Select.Option value='pho-medium'>{t('settings.assistant.phoMediumModel', 'PhoWhisper medium (temporary default)')}</Select.Option>
          </Select>
          <Switch
            checked={localVoice?.enabled !== false}
            onChange={(enabled) => void setLocalVoice({ ...localVoice, enabled, size: localVoice?.size ?? 'pho-medium' })}
          />
        </div>
      </PreferenceRow>
      <PreferenceRow
        label={t('settings.assistant.voiceLocalPrompt', 'Words to expect')}
        description={t(
          'settings.assistant.voiceLocalPromptDesc',
          'Optional. Names Whisper often gets wrong, for example application names or technical terms, separated by commas.'
        )}
      >
        <Input
          size='small'
          style={{ width: 260 }}
          disabled={localVoice?.enabled === false}
          placeholder='Chrome, VS Code, Telegram'
          defaultValue={localVoice?.prompt ?? ''}
          onBlur={(event) =>
            void setLocalVoice({
              ...localVoice,
              enabled: localVoice?.enabled !== false,
              size: localVoice?.size ?? 'pho-medium',
              prompt: event.target.value.trim() || undefined,
            })
          }
        />
      </PreferenceRow>
      <PreferenceRow
        label={t('settings.assistant.voiceVocabularyHints', 'Experimental STT vocabulary hints')}
        description={t('settings.assistant.voiceVocabularyHintsDesc', 'Off by default: the latest 49-voice test found worse WER with prompt bias. Enable only for A/B testing.')}
      >
        <Switch
          checked={localVoice?.enableVocabularyHints === true}
          onChange={(enableVocabularyHints) =>
            void setLocalVoice({ ...localVoice, enabled: localVoice?.enabled !== false, size: localVoice?.size ?? 'pho-medium', enableVocabularyHints })
          }
        />
      </PreferenceRow>
      <PreferenceRow
        label={t('settings.assistant.voiceAppVocabulary', 'Learn words from desktop chats')}
        description={t(
          'settings.assistant.voiceAppVocabularyDesc',
          'Optional: learn only vocabulary (not full messages) from your recent desktop chat inputs. Only used when exactly one Telegram user is paired; stored locally and deleted when that user is revoked.'
        )}
      >
        <Switch
          checked={localVoice?.includeAppChatVocabulary === true}
          onChange={(includeAppChatVocabulary) =>
            void setLocalVoice({ ...localVoice, enabled: localVoice?.enabled !== false, size: localVoice?.size ?? 'pho-medium', includeAppChatVocabulary })
          }
        />
      </PreferenceRow>
      {/* Next Steps Guide - show when bot is enabled and no authorized users yet */}
      {pluginStatus?.enabled && pluginStatus?.connected && authorizedUsers.length === 0 && (
        <div className='telegram-next-steps'>
          <SectionHeader title={t('settings.assistant.nextSteps', 'Next Steps')} />
          <div className='telegram-next-steps__content space-y-8px'>
            <p className='m-0'>
              <strong>1.</strong> {t('settings.assistant.step1', 'Open Telegram and search for your bot')}
              {pluginStatus.botUsername && (
                <span className='ml-4px'>
                  <code className='telegram-next-steps__username'>@{pluginStatus.botUsername}</code>
                </span>
              )}
            </p>
            <p className='m-0'>
              <strong>2.</strong>{' '}
              {t('settings.assistant.step2', 'Send any message or click /start to initiate pairing')}
            </p>
            <p className='m-0'>
              <strong>3.</strong>{' '}
              {t(
                'settings.assistant.step3',
                'A pairing request will appear below. Click "Approve" to authorize the user.'
              )}
            </p>
            <p className='m-0'>
              <strong>4.</strong>{' '}
              {t('settings.assistant.step4', 'Once approved, you can start chatting with Gemini through Telegram!')}
            </p>
          </div>
        </div>
      )}

      {/* Pending Pairings - show when bot is enabled and no authorized users yet */}
      {pluginStatus?.enabled && (
        <div className='bg-fill-1 rd-12px pt-16px pr-16px pb-16px pl-0'>
          <SectionHeader
            title={t('settings.assistant.pendingPairings', 'Pending Pairing Requests')}
            action={
                            <Button
                size='mini'
                type='text'
                icon={<Refresh size={14} />}
                loading={pairingLoading}
                onClick={() => { void loadPendingPairings(); void loadPendingVerifications(); }}
              >
                {t('common.refresh', 'Refresh')}
              </Button>
            }
          />

          {/* Manual pairing code verification */}
          <div className='flex items-center justify-between gap-12px mb-16px bg-fill-2 rd-8px p-12px'>
            <div className='flex-1 text-13px text-t-secondary'>
              {t(
                'settings.assistant.manualPairingTip',
                'Duyệt mã ghép cặp trong Telegram; sau đó ứng dụng sẽ hiển thị mã xác minh mới để người dùng nhập trên Telegram:'
              )}
            </div>
            <div className='flex items-center gap-8px'>
              <Input
                placeholder='e.g. 829193'
                value={manualPairingCode}
                onChange={setManualPairingCode}
                onPressEnter={() => handleApprovePairing(manualPairingCode)}
                style={{ width: 140 }}
                maxLength={10}
              />
              <Button
                type='primary'
                size='small'
                loading={manualApproving}
                disabled={!manualPairingCode.trim()}
                onClick={() => handleApprovePairing(manualPairingCode)}
              >
                {t('settings.assistant.approve', 'Approve')}
              </Button>
            </div>
          </div>
          {pairingLoading ? (
            <div className='flex justify-center py-24px'>
              <Spin />
            </div>
          ) : pendingPairings.length === 0 ? (
            <Empty description={t('settings.assistant.noPendingPairings', 'No pending pairing requests')} />
          ) : (
            <div className='flex flex-col gap-12px'>
              {pendingPairings.map((pairing) => (
                <div key={pairing.code} className='flex items-center justify-between bg-fill-2 rd-8px p-12px'>
                  <div className='flex-1'>
                    <div className='flex items-center gap-8px'>
                      <span className='text-14px font-500 text-t-primary'>
                        {pairing.display_name || 'Unknown User'}
                      </span>
                      <Tooltip content={t('settings.assistant.copyCode', 'Copy pairing code')}>
                        <button
                          className='p-4px bg-transparent border-none text-t-tertiary hover:text-t-primary cursor-pointer'
                          onClick={() => copyToClipboard(pairing.code)}
                        >
                          <Copy size={14} />
                        </button>
                      </Tooltip>
                    </div>
                    <div className='text-12px text-t-tertiary mt-4px'>
                      {t('settings.assistant.pairingCode', 'Code')}:{' '}
                      <code className='bg-fill-3 px-4px rd-2px'>{pairing.code}</code>
                      <span className='mx-8px'>|</span>
                      {t('settings.assistant.expiresIn', 'Expires in')}: {getRemainingTime(pairing.expiresAt)}
                    </div>
                  </div>
                  <div className='flex items-center gap-8px'>
                    <Button
                      type='primary'
                      size='small'
                      icon={<CheckOne size={14} />}
                      onClick={() => handleApprovePairing(pairing.code)}
                    >
                      {t('settings.assistant.approve', 'Approve')}
                    </Button>
                    <Button
                      type='secondary'
                      size='small'
                      status='danger'
                      icon={<CloseOne size={14} />}
                      onClick={() => handleRejectPairing(pairing.code)}
                    >
                      {t('settings.assistant.reject', 'Reject')}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

                  {/* Desktop-recoverable OTPs; no code is fetched until the user clicks to reveal it. */}
      {pluginStatus?.enabled && pendingVerifications.length > 0 && (
        <div className='bg-fill-1 rd-12px p-16px'>
          <SectionHeader
            title='Đang chờ xác minh Telegram'
            action={<Button size='mini' type='text' icon={<Refresh size={14} />}
              onClick={() => void loadPendingVerifications()}>{t('common.refresh', 'Refresh')}</Button>}
          />
          <p className='text-12px text-t-tertiary mb-12px'>Đóng hộp thoại không làm mất mã xác minh còn hiệu lực.</p>
          {pendingVerifications.map((pending) => (
            <div key={pending.platformUserId} className='flex items-center justify-between gap-12px bg-fill-2 rd-8px p-12px mb-8px'>
              <div className='flex-1 min-w-0'>
                <div className='text-14px text-t-primary truncate'>{pending.display_name || pending.platformUserId}</div>
                <div className='text-12px text-t-tertiary'>Hết hạn: {formatTime(pending.expiresAt)}</div>
              </div>
              <Button type='outline' size='small' loading={revealingUserId === pending.platformUserId}
                onClick={() => void handleRevealVerification(pending.platformUserId)}>
                Xem lại mã xác minh
              </Button>
            </div>
          ))}
        </div>
      )}

      {/* Authorized Users - show when there are authorized users */}
      {authorizedUsers.length > 0 && (
        <div className='bg-fill-1 rd-12px pt-16px pr-16px pb-16px pl-0'>
          <SectionHeader
            title={t('settings.assistant.authorizedUsers', 'Authorized Users')}
            action={
              <Button
                size='mini'
                type='text'
                icon={<Refresh size={14} />}
                loading={usersLoading}
                onClick={loadAuthorizedUsers}
              >
                {t('common.refresh', 'Refresh')}
              </Button>
            }
          />

          {usersLoading ? (
            <div className='flex justify-center py-24px'>
              <Spin />
            </div>
          ) : authorizedUsers.length === 0 ? (
            <Empty description={t('settings.assistant.noAuthorizedUsers', 'No authorized users yet')} />
          ) : (
            <div className='flex flex-col gap-12px'>
              {authorizedUsers.map((user) => (
                <div key={user.id} className='flex items-center justify-between bg-fill-2 rd-8px p-12px'>
                  <div className='flex-1'>
                    <div className='text-14px font-500 text-t-primary'>{user.display_name || 'Unknown User'}</div>
                    <div className='text-12px text-t-tertiary mt-4px'>
                      {t('settings.assistant.platform', 'Platform')}: {user.platformType}
                      <span className='mx-8px'>|</span>
                      {t('settings.assistant.authorizedAt', 'Authorized')}: {formatTime(user.authorizedAt)}
                    </div>
                  </div>
                  <Tooltip content={t('settings.assistant.revokeAccess', 'Revoke access')}>
                    <Button
                      type='text'
                      status='danger'
                      size='small'
                      icon={<Delete size={16} />}
                      onClick={() => handleRevokeUser(user.id)}
                    />
                  </Tooltip>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default TelegramConfigForm;
