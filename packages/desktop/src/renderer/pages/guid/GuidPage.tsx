/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import type { WorkspaceReferenceRequest } from '@/common/chat/workspaceReference';
import { withResponseLanguageDirective } from '@/renderer/services/i18n/responseLanguage';
import { buildDisplayMessage } from '@/renderer/utils/file/messageFiles';
import { emitter } from '@/renderer/utils/emitter';
import { serializeAttachmentReferences } from '@/common/chat/semanticAttachmentReference';
import CommandQueuePanel from '@/renderer/components/chat/CommandQueuePanel';
import { useConversationCommandQueue } from '@/renderer/pages/conversation/platforms/useConversationCommandQueue';

import type { AttachmentQuickView } from '@/common/chat/attachmentQuickView';
import type { SemanticAttachmentReference } from '@/common/chat/semanticAttachmentReference';
import AttachmentInventoryRail from '@/renderer/components/chat/AttachmentInventoryRail';
import type { IMcpServer } from '@/common/config/storage';
import { resolveLocaleKey } from '@/common/utils';

import { useInputFocusRing } from '@/renderer/hooks/chat/useInputFocusRing';
import { useCapabilityAutoSelect } from '@/renderer/hooks/ui/useCapabilityAutoSelect';
import { openExternalUrl, resolveExtensionAssetUrl } from '@/renderer/utils/platform';
import { CUSTOM_AVATAR_IMAGE_MAP } from './constants';
import AgentPillBar from './components/AgentPillBar';
import AssistantSelectionArea from './components/AssistantSelectionArea';
import { AgentPillBarSkeleton } from './components/GuidSkeleton';
import GuidActionRow from './components/GuidActionRow';
import ExecutionTargetSwitch from '@/renderer/components/chat/ExecutionTargetSwitch';
import {readExecutionTarget,writeExecutionTarget,workspaceDraftKey,type ChatExecutionTarget} from '@/renderer/utils/chat/executionTarget';
import GuidInputCard from './components/GuidInputCard';
import SentMessageRecallBar from './components/SentMessageRecallBar';
import GuidModelSelector from './components/GuidModelSelector';
import MentionDropdown, { MentionSelectorBadge } from './components/MentionDropdown';
import QuickActionButtons from './components/QuickActionButtons';
import HubHome from './HubHome';
import FeedbackReportModal from '@/renderer/components/settings/SettingsModal/contents/FeedbackReportModal';
import { useGuidAgentSelection } from './hooks/useGuidAgentSelection';
import { useGuidInput } from './hooks/useGuidInput';
import { useGuidMention } from './hooks/useGuidMention';
import { useGuidModelSelection } from './hooks/useGuidModelSelection';
import { getGuidReasoningEfforts } from './utils/modelUtils';
import { useGuidSend } from './hooks/useGuidSend';
import { useSentMessageRecall, type SentMessageRecallDraft } from './hooks/useSentMessageRecall';
import { useTypewriterPlaceholder } from './hooks/useTypewriterPlaceholder';
import { isTomnyAgentBackend } from '@/common/utils/buildAgentConversationParams';
import { ensureBackendMcpCatalog } from '@/renderer/hooks/mcp/catalog';
import { resolveAgentLogo } from '@/renderer/utils/model/agentLogo';
import { Button, ConfigProvider, Dropdown, Menu, Message, Select } from '@arco-design/web-react';
import { Down, Left, Robot, Write } from '@icon-park/react';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import useSWR, { mutate as swrMutate } from 'swr';
import { fetchRunnableHarnesses, HARNESS_PROFILES_SWR_KEY } from '@/renderer/utils/model/agentTypes';
import type { Assistant } from '@/common/types/agent/assistantTypes';
import { useAssistantSessionApply } from '@/renderer/hooks/assistant/useAssistantSessionApply';
import { dropAppliedPlugins } from '@/common/types/agent/assistant/assistantSessionSelection';
import { buildDefaultToolCandidates } from '@/common/types/agent/assistant/defaultToolCandidates';
import styles from './index.module.css';

const GuidPage: React.FC = () => {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const guidContainerRef = useRef<HTMLDivElement>(null);
  const focusComposer = useCallback(() => {
    window.requestAnimationFrame(() => {
      guidContainerRef.current?.querySelector<HTMLElement>('[data-testid=guid-input]')?.focus();
    });
  }, []);

  const openAssistantDetailsRef = useRef<(() => void) | null>(null);
  const descriptionTextRef = useRef<HTMLDivElement>(null);
  const { activeBorderColor, inactiveBorderColor, activeShadow } = useInputFocusRing();

  const localeKey = resolveLocaleKey(i18n.language);
  const [showFeedbackModal, setShowFeedbackModal] = useState(false);
  // Open external link
  const openLink = useCallback(async (url: string) => {
    try {
      await openExternalUrl(url);
    } catch (error) {
      console.error('Failed to open external link:', error);
    }
  }, []);

  // --- Skills state ---
  // All available skills (builtin auto-injected + user-imported custom) merged
  // into one catalog for the action-row menu. Auto-injected skills default to
  // checked; the rest are opt-in per conversation (or pre-checked when the
  // active assistant declares them in `enabled_skills`).
  const [allSkills, setAllSkills] = useState<Array<{ name: string; description: string; isAuto: boolean }>>([]);
  const [guidDisabledBuiltinSkills, setGuidDisabledBuiltinSkills] = useState<string[] | undefined>(undefined);
    const [guidEnabledSkills, setGuidEnabledSkills] = useState<string[] | undefined>(undefined);
  const [appliedPluginScopes, setAppliedPluginScopes] = useState<string[]>([]);
  const [availableMcpServers, setAvailableMcpServers] = useState<IMcpServer[]>([]);
  // Readiness flags: an assistant's plugins and skills are planned only after the catalogs have loaded.
  const [skillCatalogReady, setSkillCatalogReady] = useState(false);
  const [mcpCatalogReady, setMcpCatalogReady] = useState(false);
  const [guidSelectedMcpServerIds, setGuidSelectedMcpServerIds] = useState<string[] | undefined>(undefined);
  // Default tool ids the applied assistant attaches to this chat (session scope; capped and filtered by the planner).
  const [guidAssistantToolIds, setGuidAssistantToolIds] = useState<string[]>([]);

  const loadSkillCatalog = useCallback(() => {
    Promise.all([ipcBridge.fs.listBuiltinAutoSkills.invoke(), ipcBridge.fs.listAvailableSkills.invoke()])
      .then(([autoSkills, availableSkills]) => {
        const autoNames = new Set(autoSkills.map((s) => s.name));
        const merged: Array<{ name: string; description: string; isAuto: boolean }> = [
          ...autoSkills.map((s) => ({ name: s.name, description: s.description, isAuto: true })),
          ...availableSkills
            .filter((s) => !autoNames.has(s.name))
            .map((s) => ({ name: s.name, description: s.description, isAuto: false })),
        ];
        setAllSkills(merged);
        setSkillCatalogReady(true);
      })
      .catch(() => {
        setAllSkills([]);
        setSkillCatalogReady(true);
      });
  }, []);

  const loadMcpCatalog = useCallback(() => {
    void ensureBackendMcpCatalog()
      .then(({ allServers }) => {
        setAvailableMcpServers(allServers);
        setMcpCatalogReady(true);
        // A server the user switched on in Settings is ticked for a new chat; built-in ones stay opt-in
        // (Super), so a chat does not load every internal tool by default.
        setGuidSelectedMcpServerIds(
          (prev) =>
            prev ?? allServers.filter((server) => server.enabled && server.builtin !== true).map((server) => server.id)
        );
      })
      .catch((error) => {
        console.error('[GuidPage] Failed to load MCP catalog:', error);
        setAvailableMcpServers([]);
        setMcpCatalogReady(true);
        setGuidSelectedMcpServerIds((prev) => prev ?? []);
      });
  }, []);

  useEffect(() => {
    loadSkillCatalog();
    loadMcpCatalog();
  }, [loadSkillCatalog, loadMcpCatalog]);

  // A plugin turned on or off (Settings, or the attach menu) changes the servers and skills a chat can attach.
  useEffect(() => {
    const refresh = () => {
      loadSkillCatalog();
      loadMcpCatalog();
    };
    window.addEventListener('tomni-packages-changed', refresh);
        return () => window.removeEventListener('tomni-packages-changed', refresh);
    }, [loadSkillCatalog, loadMcpCatalog]);
  useEffect(()=>{window.addEventListener('tomni-connectors-changed',loadMcpCatalog);return()=>window.removeEventListener('tomni-connectors-changed',loadMcpCatalog);},[loadMcpCatalog]);

  const handleToggleSkill = useCallback((skillName: string, isAuto: boolean) => {
    if (isAuto) {
      setGuidDisabledBuiltinSkills((prev) => {
        const list = prev ?? [];
        return list.includes(skillName) ? list.filter((s) => s !== skillName) : [...list, skillName];
      });
    } else {
      setGuidEnabledSkills((prev) => {
        const list = prev ?? [];
        return list.includes(skillName) ? list.filter((s) => s !== skillName) : [...list, skillName];
      });
    }
  }, []);

  const handleToggleMcpServer = useCallback((serverId: string) => {
    setGuidSelectedMcpServerIds((prev) => {
      const current = prev ?? [];
      return current.includes(serverId) ? current.filter((id) => id !== serverId) : [...current, serverId];
    });
  }, []);

  // --- Hooks ---
  // Only tomnyagentic uses this provider-based model picker now (Gemini runs as a
  // regular ACP backend with its own model selector).
  const modelSelection = useGuidModelSelection('tomnyagentic');

  const navState = location.state as { resetAssistant?: boolean; selectedAgentKey?: string } | null;
  const resetAssistantRequested = navState?.resetAssistant === true;
  const preselectAgentKey = navState?.selectedAgentKey;
    const guidInput = useGuidInput({
    locationState: location.state as { workspace?: string } | null,
  });
  const agentSelection = useGuidAgentSelection({
    modelList: modelSelection.modelList,
    isGoogleAuth: modelSelection.isGoogleAuth,
    localeKey,
    resetAssistant: resetAssistantRequested,
    preselectAgentKey,
    locationKey: location.key,
    workspace: guidInput.dir,
  });

  const { capabilityMode, autoSelect, onToggleAutoSelect } = useCapabilityAutoSelect();

  const attachmentQuickViews = useMemo<Readonly<Record<string, (offset?: number, search?: string, copyAll?: boolean) => Promise<AttachmentQuickView>>>>(() => {
    const nativeSelections = Object.entries(guidInput.attachmentQuickViewIds).map(([path, attachmentId]) => [
      path,
            (offset?: number, search?: string, copyAll?: boolean) => ipcBridge.fs.attachmentQuickView.invoke({ attachment_id: attachmentId, ...(offset !== undefined ? { offset } : {}), ...(search !== undefined ? { search } : {}), ...(copyAll ? { copyAll: true } : {}) }),
    ] as const);
    const explorerSelections = Object.entries(guidInput.workspaceQuickViewRequests).map(([attachmentKey, request]) => [
      attachmentKey,
            (offset?: number, search?: string, copyAll?: boolean) => window.electronAPI?.explorer?.quickView({ ...request, ...(offset !== undefined ? { offset } : {}), ...(search !== undefined ? { search } : {}), ...(copyAll ? { copyAll: true } : {}) }).then((result) => {
        if (result?.ok === true) return result.data;
        throw new Error(result && 'code' in result ? result.code : 'EXPLORER_QUICK_VIEW_UNAVAILABLE');
      }) ?? Promise.reject(new Error('EXPLORER_QUICK_VIEW_UNAVAILABLE')),
    ] as const);
    return Object.fromEntries([...nativeSelections, ...explorerSelections]);
  }, [guidInput.attachmentQuickViewIds, guidInput.workspaceQuickViewRequests]);

  const removeAttachmentInventoryReference = useCallback(
    (reference: SemanticAttachmentReference) => {
      if (reference.source === 'workspace') {
        guidInput.handleRemoveWorkspaceReference(reference.referencePath);
        return;
      }
      guidInput.handleRemoveFile(reference.attachmentKey);
    },
    [guidInput.handleRemoveFile, guidInput.handleRemoveWorkspaceReference]
  );

    const [attachmentInventoryExpanded, setAttachmentInventoryExpanded] = useState(false);
  const attachmentInventoryNode = (
    <AttachmentInventoryRail
            references={guidInput.attachmentReferences}
      expanded={attachmentInventoryExpanded}
      onRemoveReference={removeAttachmentInventoryReference}
      quickViews={attachmentQuickViews}
    />
  );

  // Set by selecting a live agent tile on Home: the next send continues that conversation
  // instead of creating a second tile for the same command.
  const [replyConversationId, setReplyConversationId] = useState<string | undefined>(undefined);
  const [replyConversationRunning, setReplyConversationRunning] = useState(false);

  // Queued items carry the display message (attachments already serialized). Recall restores
  // the raw composer draft, so each queued command remembers it until it is dispatched.
  const queuedRecallDraftsRef = useRef(new Map<string, SentMessageRecallDraft>());

  const restoreRecallDraft = useCallback(
    (draft: SentMessageRecallDraft) => {
      guidInput.setInput(draft.input);
      guidInput.setFiles(draft.files);
      guidInput.setWorkspaceReferences(draft.workspaceReferences);
      focusComposer();
    },
    [focusComposer, guidInput]
  );

  const sentMessageRecall = useSentMessageRecall({ onRestoreDraft: restoreRecallDraft });


  useEffect(() => {
    if (!replyConversationId) {
      setReplyConversationRunning(false);
      return;
    }
    let cancelled = false;
    const refresh = async (): Promise<void> => {
      const conversation = await ipcBridge.conversation.get.invoke({ id: replyConversationId }).catch((): undefined => undefined);
      if (!cancelled) setReplyConversationRunning(conversation?.status === 'running');
    };
    void refresh();
    const interval = window.setInterval((): void => void refresh(), 1_500);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [replyConversationId]);

  const mention = useGuidMention({
    availableAgents: agentSelection.availableAgents,
    customAgentAvatarMap: agentSelection.customAgentAvatarMap,
    selectedAgentKey: agentSelection.selectedAgentKey,
    setSelectedAgentKey: agentSelection.setSelectedAgentKey,
    setInput: guidInput.setInput,
    selectedAgentInfo: agentSelection.selectedAgentInfo,
  });

    const [harnessChoice, setHarnessChoice] = useState('default');
  const { data: harnessProfiles, error: harnessLoadError } = useSWR(HARNESS_PROFILES_SWR_KEY, fetchRunnableHarnesses);
  useEffect(() => {
    const refresh = () => { void swrMutate(HARNESS_PROFILES_SWR_KEY); };
    window.addEventListener('tomni-packages-changed', refresh);
    return () => window.removeEventListener('tomni-packages-changed', refresh);
  }, []);
  const chosenHarness = harnessProfiles?.find(profile => profile.id === harnessChoice);
  const missingHarness = harnessChoice !== 'auto' && harnessChoice !== 'default' && !chosenHarness;
  const showHarnessSelector = !replyConversationId && isTomnyAgentBackend(agentSelection.currentEffectiveAgentInfo.agent_type);
  const send = useGuidSend({
    // Input state
    input: guidInput.input,
    setInput: guidInput.setInput,
    files: guidInput.files,
    setFiles: guidInput.setFiles,
    attachmentReferences: guidInput.attachmentReferences,
    workspaceReferences: guidInput.workspaceReferences,
    setWorkspaceReferences: guidInput.setWorkspaceReferences,
    dir: guidInput.dir,
    setDir: guidInput.setDir,
    setLoading: guidInput.setLoading,
    loading: guidInput.loading,

    // Agent state
    selectedAgent: agentSelection.selectedAgent,
    selectedAgentKey: agentSelection.selectedAgentKey,
        selectedAgentInfo: agentSelection.selectedAgentInfo,
    harnessChoice: showHarnessSelector ? harnessChoice : 'default',
    harnessSelection: showHarnessSelector && chosenHarness ? { id: chosenHarness.id, revision: chosenHarness.revision } : undefined,
    is_presetAgent: agentSelection.is_presetAgent,
    selectedMode: agentSelection.selectedMode,
    selectedAcpModel: agentSelection.selectedAcpModel,
    currentAcpCachedModelInfo: agentSelection.currentAcpCachedModelInfo,
    current_model: modelSelection.current_model,

    // Agent helpers
    findAgentByKey: agentSelection.findAgentByKey,
    getEffectiveAgentType: agentSelection.getEffectiveAgentType,
    resolvePresetRulesAndSkills: agentSelection.resolvePresetRulesAndSkills,
    resolveEnabledSkills: agentSelection.resolveEnabledSkills,
    resolveDisabledBuiltinSkills: agentSelection.resolveDisabledBuiltinSkills,
    guidDisabledBuiltinSkills,
        guidEnabledSkills,
    appliedPluginScopes,
    availableMcpServers,
    selectedMcpServerIds: guidSelectedMcpServerIds,
    assistantDefaultToolIds: guidAssistantToolIds,
    capabilityMode,
    currentEffectiveAgentInfo: agentSelection.currentEffectiveAgentInfo,
    isGoogleAuth: modelSelection.isGoogleAuth,

    // Mention state reset
    setMentionOpen: mention.setMentionOpen,
    setMentionQuery: mention.setMentionQuery,
    setMentionSelectorOpen: mention.setMentionSelectorOpen,
    setMentionActiveIndex: mention.setMentionActiveIndex,

    // Navigation
    navigate,
    continueConversationId: replyConversationId,
    onConversationMessageSent: ({ conversationId, messageId }) => {
      sentMessageRecall.arm({
        conversationId,
        messageId,
        agentName: agentSelection.selectedAgentInfo?.name || agentSelection.currentEffectiveAgentInfo.agent_type,
        draft: {
          input: guidInput.input,
          files: [...guidInput.files],
          workspaceReferences: [...guidInput.workspaceReferences],
        },
      });
    },
    t,
  });

  const executeQueuedHomeMessage = useCallback(
    async (item: { id: string; input: string; model_input?: string; files: string[]; workspace_references?: WorkspaceReferenceRequest[] }) => {
            if (!replyConversationId) throw new Error('HOME_QUEUE_CONVERSATION_UNAVAILABLE');
      if(readExecutionTarget(window.localStorage,replyConversationId)==='workspace')throw Error('CLOUD_WORKSPACE_LOCAL_QUEUE_BLOCKED');
      const userMessageId = crypto.randomUUID();
      const result = await ipcBridge.conversation.sendMessage.invoke({
        conversation_id: replyConversationId,
        loading_id: userMessageId,
        input: item.input,
        model_input: item.model_input,
        files: item.files,
        workspace_references: item.workspace_references,
      });
      if (!result?.msg_id) throw new Error('HOME_SEND_NOT_ACCEPTED');
      const draft = queuedRecallDraftsRef.current.get(item.id);
      queuedRecallDraftsRef.current.delete(item.id);
      if (draft) {
        sentMessageRecall.arm({
          conversationId: replyConversationId,
          messageId: result.msg_id || userMessageId,
          agentName: agentSelection.selectedAgentInfo?.name || agentSelection.currentEffectiveAgentInfo.agent_type,
          draft,
        });
      }
      setReplyConversationRunning(true);
      emitter.emit('chat.history.refresh');
    },
    [agentSelection.currentEffectiveAgentInfo.agent_type, agentSelection.selectedAgentInfo?.name, replyConversationId, sentMessageRecall]
  );

  const homeQueue = useConversationCommandQueue({
    conversation_id: replyConversationId ?? '__home-no-agent__',
    enabled: Boolean(replyConversationId),
    isBusy: replyConversationRunning,
    onExecute: executeQueuedHomeMessage,
  });

    const [newChatTarget,setNewChatTarget]=useState<ChatExecutionTarget>('local');
  const [,refreshTarget]=useState(0);
  const homeTarget=replyConversationId?readExecutionTarget(window.localStorage,replyConversationId):newChatTarget;
  const workspaceOpening=useRef(false);
  const homeTargetLocked=guidInput.loading||replyConversationRunning||homeQueue.items.length>0||homeQueue.isInteractionLocked;
  const changeHomeTarget=(target:ChatExecutionTarget)=>{
    if(homeTargetLocked||workspaceOpening.current)return;
    if(replyConversationId){writeExecutionTarget(window.localStorage,replyConversationId,target);refreshTarget(v=>v+1);}
    else setNewChatTarget(target);
  };
  const openWorkspaceFromHome=async()=>{
    if(homeTargetLocked||workspaceOpening.current)return;
    if(!isTomnyAgentBackend(agentSelection.currentEffectiveAgentInfo.agent_type)){Message.warning(t('conversation.executionTarget.tomnyOnly',{defaultValue:'Workspace currently supports Tomny Agent only.'}));return;}
    if(guidInput.files.length||guidInput.attachmentReferences.length||guidInput.workspaceReferences.length||guidInput.dir){Message.warning(t('conversation.executionTarget.noFiles',{defaultValue:'Workspace text pilot does not accept local files or folders.'}));return;}
    const draft=guidInput.input;
    if(!draft.trim()||draft.length>4000)return;
    workspaceOpening.current=true;guidInput.setLoading(true);
    try{
      const existing=replyConversationId?await ipcBridge.conversation.get.invoke({id:replyConversationId}):undefined;
      if(replyConversationId&&(!existing||existing.type!=='tomnyagentic'||existing.status==='running'))throw Error('Conversation not idle');
      const conversation=existing??await ipcBridge.conversation.create.invoke({type:'tomnyagentic',name:'Cloud Workspace',model:modelSelection.current_model,extra:{workspace:'',custom_workspace:false,default_files:[],selected_mcp_server_ids:[],selected_session_mcp_servers:[],assistant_default_tools:[],applied_plugin_scopes:[]}});
      if(!conversation?.id)throw Error('Workspace conversation unavailable');
      writeExecutionTarget(window.localStorage,conversation.id,'workspace');
      sessionStorage.setItem(workspaceDraftKey(conversation.id),draft);
      emitter.emit('chat.history.refresh');
      await navigate('/conversation/'+conversation.id);
      guidInput.setInput(current=>current===draft?'':current);
    }catch{Message.error(t('conversation.executionTarget.openFailed',{defaultValue:'Could not open Workspace. Draft retained.'}));}
    finally{workspaceOpening.current=false;guidInput.setLoading(false);}
  };
  const sendFromHomeComposer = useCallback(() => {
    if(homeTarget==='workspace'){void openWorkspaceFromHome();return;}
    if(replyConversationId&&readExecutionTarget(window.localStorage,replyConversationId)==='workspace'){Message.warning(t('conversation.executionTarget.unavailable'));return;}
    if (!replyConversationId || !replyConversationRunning) {
      send.sendMessageHandler();
      return;
    }
    const displayInput = serializeAttachmentReferences(guidInput.input, guidInput.attachmentReferences, 'display');
    const modelInput = serializeAttachmentReferences(guidInput.input, guidInput.attachmentReferences, 'model');
    const input = buildDisplayMessage(displayInput, guidInput.files, guidInput.dir);
    const model_input = withResponseLanguageDirective(
      buildDisplayMessage(modelInput, guidInput.files, guidInput.dir),
      replyConversationId
    );
    const queued = homeQueue.enqueue({
      input,
      model_input,
      files: guidInput.files,
      workspace_references: guidInput.workspaceReferences,
    });
    if (!queued) return;
    queuedRecallDraftsRef.current.set(queued.id, {
      input: guidInput.input,
      files: [...guidInput.files],
      workspaceReferences: [...guidInput.workspaceReferences],
    });
    guidInput.setInput('');
    guidInput.setFiles([]);
    guidInput.setWorkspaceReferences([]);
  }, [
    guidInput,
    homeQueue,
    replyConversationId,
    replyConversationRunning,
        send.sendMessageHandler,
    homeTarget,
    openWorkspaceFromHome,
    t,
  ]);

  // --- Coordinated handlers (depend on multiple hooks) ---
  const handleHubPromptSelect = useCallback(
    (prompt: string) => {
      guidInput.setInput(prompt);
      focusComposer();
    },
    [focusComposer, guidInput.setInput]
  );

  const handleInputChange = useCallback(
    (value: string) => {
      guidInput.setInput(value);
      const match = value.match(mention.mentionMatchRegex);
      // Typing @ opens the agent list; Enter or a click picks the agent.
      if (match) {
        mention.setMentionQuery(match[1]);
        mention.setMentionOpen(true);
      } else {
        mention.setMentionQuery(null);
        mention.setMentionOpen(false);
      }
    },
    [mention.mentionMatchRegex, guidInput.setInput, mention.setMentionQuery, mention.setMentionOpen]
  );

  const handleInputKeyDown = useCallback(
    (event: React.KeyboardEvent) => {
      if (
        (mention.mentionOpen || mention.mentionSelectorOpen) &&
        (event.key === 'ArrowDown' || event.key === 'ArrowUp')
      ) {
        event.preventDefault();
        if (mention.filteredMentionOptions.length === 0) return;
        mention.setMentionActiveIndex((prev) => {
          if (event.key === 'ArrowDown') {
            return (prev + 1) % mention.filteredMentionOptions.length;
          }
          return (prev - 1 + mention.filteredMentionOptions.length) % mention.filteredMentionOptions.length;
        });
        return;
      }
      if ((mention.mentionOpen || mention.mentionSelectorOpen) && event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        if (mention.filteredMentionOptions.length > 0) {
          const query = mention.mentionQuery?.toLowerCase();
          const exactMatch = query
            ? mention.filteredMentionOptions.find(
                (option) => option.label.toLowerCase() === query || option.tokens.has(query)
              )
            : undefined;
          const selected =
            exactMatch ||
            mention.filteredMentionOptions[mention.mentionActiveIndex] ||
            mention.filteredMentionOptions[0];
          if (selected) {
            mention.selectMentionAgent(selected.key);
            return;
          }
        }
        mention.setMentionOpen(false);
        mention.setMentionQuery(null);
        mention.setMentionSelectorOpen(false);
        mention.setMentionActiveIndex(0);
        return;
      }
      if (mention.mentionOpen && (event.key === 'Backspace' || event.key === 'Delete') && !mention.mentionQuery) {
        mention.setMentionOpen(false);
        mention.setMentionQuery(null);
        mention.setMentionActiveIndex(0);
        return;
      }
      if (
        !mention.mentionOpen &&
        mention.mentionSelectorVisible &&
        !guidInput.input.trim() &&
        (event.key === 'Backspace' || event.key === 'Delete')
      ) {
        event.preventDefault();
        mention.setMentionSelectorVisible(false);
        mention.setMentionSelectorOpen(false);
        mention.setMentionActiveIndex(0);
        return;
      }
      if ((mention.mentionOpen || mention.mentionSelectorOpen) && event.key === 'Escape') {
        event.preventDefault();
        mention.setMentionOpen(false);
        mention.setMentionQuery(null);
        mention.setMentionSelectorOpen(false);
        mention.setMentionActiveIndex(0);
        return;
      }
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        if (!guidInput.input.trim()) return;
        sendFromHomeComposer();
      }
    },
    [mention, guidInput.input, sendFromHomeComposer]
  );

  const handleSelectAgentFromPillBar = useCallback(
    (key: string) => {
      agentSelection.setSelectedAgentKey(key);
      mention.setMentionOpen(false);
      mention.setMentionQuery(null);
      mention.setMentionSelectorOpen(false);
      mention.setMentionActiveIndex(0);
    },
    [
      agentSelection.setSelectedAgentKey,
      mention.setMentionOpen,
      mention.setMentionQuery,
      mention.setMentionSelectorOpen,
      mention.setMentionActiveIndex,
    ]
  );

  const handleSelectAssistant = useCallback(
    (assistantId: string) => {
      agentSelection.setSelectedAgentKey(assistantId);
      mention.setMentionOpen(false);
      mention.setMentionQuery(null);
      mention.setMentionSelectorOpen(false);
      mention.setMentionActiveIndex(0);
    },
    [
      agentSelection.setSelectedAgentKey,
      mention.setMentionOpen,
      mention.setMentionQuery,
      mention.setMentionSelectorOpen,
      mention.setMentionActiveIndex,
    ]
  );

  // Typewriter placeholder
  const typewriterPlaceholder = useTypewriterPlaceholder(t('conversation.welcome.placeholder'));
  const selectedAssistantRecord = useMemo(() => {
    if (!agentSelection.is_presetAgent || !agentSelection.selectedAgentInfo?.custom_agent_id) return undefined;
    const selectedId = agentSelection.selectedAgentInfo.custom_agent_id;
    const strippedId = selectedId.replace(/^builtin-/, '');
    const candidates = new Set([selectedId, `builtin-${strippedId}`, strippedId]);
    return agentSelection.assistants.find((item) => candidates.has(item.id));
  }, [agentSelection.assistants, agentSelection.is_presetAgent, agentSelection.selectedAgentInfo?.custom_agent_id]);

  // Sync disabledBuiltinSkills + enabledSkills from preset assistant config
  useEffect(() => {
    if (agentSelection.is_presetAgent && selectedAssistantRecord) {
      setGuidDisabledBuiltinSkills(selectedAssistantRecord.disabled_builtin_skills ?? []);
      setGuidEnabledSkills(selectedAssistantRecord.enabled_skills ?? []);
    } else {
      setGuidDisabledBuiltinSkills(undefined);
      setGuidEnabledSkills(undefined);
    }
  }, [agentSelection.is_presetAgent, selectedAssistantRecord]);

  // Plugins this chat received from the applied assistant; clearing the assistant removes exactly these.
  const appliedPluginIdsRef = useRef<string[]>([]);
  const openCreateAssistantRef = useRef<(() => void) | null>(null);

  // Apply the selected assistant to this chat: its skills, plugins and hook notices, session scope only.
  useAssistantSessionApply({
    assistant: agentSelection.is_presetAgent ? selectedAssistantRecord : undefined,
    plugins: availableMcpServers.map((server) => ({ id: server.id, enabled: server.enabled })),
    skillNames: allSkills.map((skill) => skill.name),
    tools: buildDefaultToolCandidates(availableMcpServers),
    ready: skillCatalogReady && mcpCatalogReady,
    onApply: (plan) => {
      appliedPluginIdsRef.current = plan.pluginIds;
      setGuidAssistantToolIds(plan.toolIds);
      setGuidEnabledSkills(plan.skills);
      // Keep built-in servers (Super browser control) the user may have turned on; replace the rest with the plan.
      setGuidSelectedMcpServerIds((prev) => [
        ...(prev ?? []).filter((id) =>
          availableMcpServers.some((server) => server.id === id && server.builtin === true)
        ),
        ...plan.pluginIds,
      ]);
    },
  });

  /** Deselects the assistant for this chat and removes only the skills and plugins it had applied (session scope). */
  const handleClearAssistant = useCallback(() => {
    const applied = appliedPluginIdsRef.current;
    appliedPluginIdsRef.current = [];
    setGuidSelectedMcpServerIds((prev) => dropAppliedPlugins(prev ?? [], applied));
    setGuidEnabledSkills(undefined);
    setGuidDisabledBuiltinSkills(undefined);
    setGuidAssistantToolIds([]);
    agentSelection.setSelectedAgentKey(agentSelection.defaultAgentKey);
  }, [agentSelection.defaultAgentKey, agentSelection.setSelectedAgentKey]);

  const assistantPickerProps = {
    assistants: agentSelection.assistants,
    selectedAssistantId: selectedAssistantRecord?.id,
    localeKey,
    onSelectAssistant: (assistantId: string) => handleSelectAssistant(`custom:${assistantId}`),
    onCreateAssistant: () => openCreateAssistantRef.current?.(),
    onClearAssistant: handleClearAssistant,
  };

  const heroTitle = useMemo(() => {
    if (!agentSelection.is_presetAgent) return t('conversation.welcome.title');
    const i18nName = selectedAssistantRecord?.name_i18n?.[localeKey];
    if (i18nName) return i18nName;
    return mention.selectedAgentLabel || t('conversation.welcome.title');
  }, [agentSelection.is_presetAgent, selectedAssistantRecord, localeKey, mention.selectedAgentLabel, t]);
  const selectedAssistantDescription = useMemo(() => {
    return selectedAssistantRecord?.description_i18n?.[localeKey] || selectedAssistantRecord?.description || '';
  }, [selectedAssistantRecord, localeKey]);
  const selectedAssistantAvatar = useMemo(() => {
    if (!agentSelection.is_presetAgent) return null;
    const selectedId = agentSelection.selectedAgentInfo?.custom_agent_id;
    const strippedId = selectedId?.replace(/^builtin-/, '');
    const candidates = new Set(selectedId && strippedId ? [selectedId, `builtin-${strippedId}`, strippedId] : []);
    const selectedAssistant = agentSelection.assistants.find((item) => candidates.has(item.id));
    const avatarValue = selectedAssistant?.avatar?.trim() || agentSelection.selectedAgentInfo?.avatar?.trim();
    if (!avatarValue) return { kind: 'icon' as const };
    const mappedAvatar = CUSTOM_AVATAR_IMAGE_MAP[avatarValue];
    const resolvedAvatar = resolveExtensionAssetUrl(avatarValue);
    const avatarImage = mappedAvatar || resolvedAvatar;
    const isImageAvatar = Boolean(
      avatarImage &&
      (/\.(svg|png|jpe?g|webp|gif)$/i.test(avatarImage) || /^(https?:|file:\/\/|data:|\/)/i.test(avatarImage))
    );
    if (isImageAvatar && avatarImage) {
      return { kind: 'image' as const, value: avatarImage };
    }
    return { kind: 'emoji' as const, value: avatarValue };
  }, [
    agentSelection.assistants,
    agentSelection.is_presetAgent,
    agentSelection.selectedAgentInfo?.avatar,
    agentSelection.selectedAgentInfo?.custom_agent_id,
  ]);
  const [isDescriptionExpanded, setIsDescriptionExpanded] = useState(false);
  const [canExpandDescription, setCanExpandDescription] = useState(false);

  // Reset guid-local UI state before paint so same-route navigations do not
  // briefly show the previous draft or preset assistant layout.
  useLayoutEffect(() => {
        const realtimeDraft = (location.state as { realtimeDraft?: unknown } | null)?.realtimeDraft;
    // The Hub keeps send/approval ownership; Realtime can only supply an editable draft.
    guidInput.setInput(typeof realtimeDraft === 'string' ? realtimeDraft.slice(0, 6000) : '');
    guidInput.setFiles([]);
    guidInput.setWorkspaceReferences([]);
    guidInput.setLoading(false);
    if (!(location.state as { workspace?: string } | null)?.workspace) {
      guidInput.setDir('');
    }
    setReplyConversationId(undefined);
    setIsDescriptionExpanded(false);
  }, [guidInput.setDir, guidInput.setFiles, guidInput.setInput, guidInput.setLoading, location.key, location.state]);

  // Clear resetAssistant from location.state after the hook has consumed it,
  // so that re-renders don't re-trigger the reset logic.
  //
  // Must go through React Router's navigate — raw window.history.replaceState
  // with `location.pathname` would write the HashRouter virtual path (e.g.
  // '/guid') into the browser's real URL and strip the leading '#'. On the
  // next hard reload, the browser would then request '/guid' directly from
  // the dev server (which has no SPA fallback) and 404.
  useEffect(() => {
    if (!resetAssistantRequested && !preselectAgentKey) return;
    navigate(`${location.pathname}${location.search}${location.hash}`, { replace: true, state: null });
  }, [resetAssistantRequested, preselectAgentKey, location.pathname, location.search, location.hash, navigate]);

  useEffect(() => {
    const node = descriptionTextRef.current;
    if (!node || !agentSelection.is_presetAgent || !selectedAssistantDescription) {
      setCanExpandDescription(false);
      return;
    }

    const checkExpandable = () => {
      // In line-clamp mode, scrollWidth/scrollHeight can be unreliable in some engines.
      // Measure the natural multi-line height via an off-screen clone.
      const clone = node.cloneNode(true) as HTMLDivElement;
      const computed = window.getComputedStyle(node);
      clone.style.position = 'absolute';
      clone.style.visibility = 'hidden';
      clone.style.pointerEvents = 'none';
      clone.style.zIndex = '-1';
      clone.style.left = '-99999px';
      clone.style.top = '0';
      clone.style.width = `${node.clientWidth}px`;
      clone.style.display = 'block';
      clone.style.overflow = 'visible';
      clone.style.whiteSpace = 'normal';
      clone.style.webkitLineClamp = 'unset';
      clone.style.webkitBoxOrient = 'unset';
      clone.style.lineHeight = computed.lineHeight;
      clone.style.fontSize = computed.fontSize;
      clone.style.fontWeight = computed.fontWeight;
      clone.style.letterSpacing = computed.letterSpacing;
      clone.style.fontFamily = computed.fontFamily;
      document.body.appendChild(clone);

      const expandedHeight = clone.scrollHeight;
      document.body.removeChild(clone);
      const lineHeight = Number.parseFloat(computed.lineHeight) || 20;
      const canExpand = expandedHeight > lineHeight + 1;
      setCanExpandDescription(canExpand);
      if (!canExpand) {
        setIsDescriptionExpanded(false);
      }
    };

    checkExpandable();

    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => checkExpandable());
    observer.observe(node);
    return () => observer.disconnect();
  }, [agentSelection.is_presetAgent, selectedAssistantDescription]);

  const currentPresetAgentType = selectedAssistantRecord?.preset_agent_type || 'gemini';
  // Mirrors AssistantEditDrawer's Main Agent options — detected execution
  // engines from AgentPillBar's data source, so avatars resolve the same way.
  const presetAgentSwitcherItems = useMemo(() => {
    if (!agentSelection.availableAgents) return [];
    return agentSelection.availableAgents
      .filter((a) => !a.is_preset && a.agent_type !== 'remote')
      .map((a) => {
        const key = a.backend || a.agent_type;
        const extensionAvatar = a.isExtension ? resolveExtensionAssetUrl(a.avatar) : undefined;
        const logo =
          extensionAvatar ||
          resolveAgentLogo({
            icon: a.icon,
            backend: a.backend || a.agent_type,
            custom_agent_id: a.custom_agent_id,
            isExtension: a.isExtension,
          });
        return {
          key,
          label: a.name,
          logo,
          isCurrent: key === currentPresetAgentType,
          isExtension: a.isExtension,
        };
      });
  }, [agentSelection.availableAgents, currentPresetAgentType]);

  const cliAgentSwitcherItems = useMemo(() => {
    const availableItems = (agentSelection.availableAgents ?? [])
      .filter((agent) => !agent.is_preset && agent.agent_type !== 'remote')
      .map((agent) => {
        const key = agentSelection.getAgentKey(agent);
        const extensionAvatar = agent.isExtension ? resolveExtensionAssetUrl(agent.avatar) : undefined;
        return {
          key,
          label: agent.name,
          logo:
            extensionAvatar ||
            resolveAgentLogo({
              icon: agent.icon,
              backend: agent.backend || agent.agent_type,
              custom_agent_id: agent.custom_agent_id,
              isExtension: agent.isExtension,
            }),
          isCurrent: key === agentSelection.selectedAgentKey,
        };
      });

    if (availableItems.length > 0) return availableItems;

    const fallbackBackend =
      agentSelection.selectedAgent ||
      agentSelection.currentEffectiveAgentInfo.agent_type ||
      agentSelection.selectedAgentKey;
    if (!fallbackBackend) return [];

    return [
      {
        key: agentSelection.selectedAgentKey || fallbackBackend,
        label:
          agentSelection.selectedAgentInfo?.name ||
          (isTomnyAgentBackend(fallbackBackend) ? 'Tomny Agentic' : fallbackBackend),
        logo: resolveAgentLogo({ backend: fallbackBackend }),
        isCurrent: true,
      },
    ];
  }, [
    agentSelection.availableAgents,
    agentSelection.currentEffectiveAgentInfo.agent_type,
    agentSelection.getAgentKey,
    agentSelection.selectedAgent,
    agentSelection.selectedAgentInfo?.name,
    agentSelection.selectedAgentKey,
  ]);

  const effectiveAgentRecord = useMemo(() => {
    return agentSelection.availableAgents?.find(
      (agent) =>
        !agent.is_preset && (agent.backend || agent.agent_type) === agentSelection.currentEffectiveAgentInfo.agent_type
    );
  }, [agentSelection.availableAgents, agentSelection.currentEffectiveAgentInfo.agent_type]);

  const effectiveAgentLogo = useMemo(
    () =>
      resolveAgentLogo({
        icon: effectiveAgentRecord?.icon,
        backend: effectiveAgentRecord?.backend || agentSelection.currentEffectiveAgentInfo.agent_type,
        custom_agent_id: effectiveAgentRecord?.custom_agent_id,
        isExtension: effectiveAgentRecord?.isExtension,
      }),
    [effectiveAgentRecord, agentSelection.currentEffectiveAgentInfo.agent_type]
  );

  const activeCapabilityCount = useMemo(() => {
    const disabledBuiltinSkills = new Set(guidDisabledBuiltinSkills ?? []);
    const enabledCustomSkills = new Set(guidEnabledSkills ?? []);
    const enabledSkillCount = allSkills.filter((skill) =>
      skill.isAuto ? !disabledBuiltinSkills.has(skill.name) : enabledCustomSkills.has(skill.name)
    ).length;
    return enabledSkillCount + (guidSelectedMcpServerIds?.length ?? 0);
  }, [allSkills, guidDisabledBuiltinSkills, guidEnabledSkills, guidSelectedMcpServerIds]);
  const selectedAgentName =
    effectiveAgentRecord?.name ||
    agentSelection.currentEffectiveAgentInfo.agent_type ||
    t('guid.hubHome.status.automatic');

  const handlePresetAgentTypeSwitch = useCallback(
    async (nextType: string) => {
      // Only preset assistants (is_preset=true) expose `custom_agent_id` here, so this id is
      // always backed by the `/api/assistants` store. ACP custom agents are a separate store
      // (`ipcBridge.acpConversation.updateCustomAgent`) and do not carry `preset_agent_type`.
      // See commit 13858579d on main for the legacy single-store fix that this split already covers.
      const assistantId = agentSelection.selectedAgentInfo?.custom_agent_id;
      if (!assistantId || nextType === currentPresetAgentType) return;
      try {
        // Optimistically patch the shared `assistants.list` SWR cache so the hero
        // avatar/logo reflect the new preset_agent_type on the same frame as the
        // click. Without this, downstream memos (selectedAssistantRecord →
        // currentEffectiveAgentInfo → effectiveAgentLogo) lag a network roundtrip
        // behind the user action.
        await swrMutate(
          'assistants.list',
          (prev: Assistant[] | undefined) =>
            prev?.map((a) => (a.id === assistantId ? { ...a, preset_agent_type: nextType } : a)),
          { revalidate: false }
        );
        await ipcBridge.assistants.update.invoke({ id: assistantId, preset_agent_type: nextType });
        await Promise.all([swrMutate('assistants.list'), agentSelection.refreshCustomAgents()]);
        const agent_name =
          agentSelection.availableAgents?.find((a) => (a.backend || a.agent_type) === nextType)?.name || nextType;
        Message.success(t('guid.switchedToAgent', { agent: agent_name }));
      } catch (error) {
        console.error('[GuidPage] Failed to switch preset agent type:', error);
        Message.error(t('common.failed', { defaultValue: 'Failed' }));
      }
    },
    [agentSelection, currentPresetAgentType, t]
  );

  // Resolve the effective agent type once — covers both direct selection and preset assistants
  const effectiveAgentType = agentSelection.is_presetAgent
    ? agentSelection.currentEffectiveAgentInfo.agent_type
    : agentSelection.selectedAgent;

  // Agents that use configured model providers instead of ACP probe-based models.
  // Only tomnyagentic now — Gemini runs as a regular ACP backend with ACP-cached models.
  const isGeminiMode =
    isTomnyAgentBackend(effectiveAgentType) &&
    (!agentSelection.is_presetAgent || agentSelection.currentEffectiveAgentInfo.isAvailable);

  

  // Build the mention dropdown node
  const mentionDropdownNode = (
    <MentionDropdown
      menuRef={mention.mentionMenuRef}
      options={mention.filteredMentionOptions}
      selectedKey={mention.mentionMenuSelectedKey}
      onSelect={mention.selectMentionAgent}
    />
  );

  // Build the model selector node
  const modelSelectorNode = (
    <GuidModelSelector
      isGeminiMode={isGeminiMode}
      modelList={modelSelection.modelList}
      current_model={modelSelection.current_model}
      setCurrentModel={modelSelection.setCurrentModel}
      currentAcpCachedModelInfo={agentSelection.currentAcpCachedModelInfo}
      cliModelStatus={agentSelection.cliModelStatus}
      refreshCliModels={agentSelection.refreshCliModels}
      selectedAcpModel={agentSelection.selectedAcpModel}
      setSelectedAcpModel={agentSelection.setSelectedAcpModel}
    />
  );

  // Build the action row
  const actionRowNode = (
    <GuidActionRow
            executionTargetNode={agentSelection.is_presetAgent ? <ExecutionTargetSwitch value={homeTarget} disabled={homeTargetLocked} onChange={changeHomeTarget}/> : undefined}
      assistantPicker={assistantPickerProps}
            variant={agentSelection.is_presetAgent ? 'default' : 'hub'}
      workspacePickerInFooter={!agentSelection.is_presetAgent}
      onSelectWorkspace={(dir) => guidInput.setDir(dir)}
            files={guidInput.files}
      attachmentCount={guidInput.attachmentReferences.length}
            attachmentExpanded={attachmentInventoryExpanded}
      onToggleAttachments={() => setAttachmentInventoryExpanded((value) => !value)}
            reasoningEfforts={isGeminiMode ? getGuidReasoningEfforts(modelSelection.current_model) : []}
      reasoningEffort={isGeminiMode ? modelSelection.current_model?.reasoning_effort : undefined}
      onReasoningEffortChange={(effort) => {
        void modelSelection.setReasoningEffort(effort).catch((error) => console.error('Failed to set reasoning effort:', error));
      }}
      onFilesUploaded={guidInput.handleFilesUploaded}
            modelSelectorNode={modelSelectorNode}
      harnessSelectorNode={showHarnessSelector ? <div className='tomny-harness-chat-selector' title={t('settings.harnessCenter.autoSelectionHint')}>
        <Select size='small' value={harnessChoice} disabled={guidInput.loading} aria-label={t('settings.harnessCenter.selector')} onChange={setHarnessChoice}
          options={[
            { label: t('settings.harnessCenter.defaultProfile'), value: 'default' },
            { label: t('settings.harnessCenter.autoHarness'), value: 'auto' },
            ...(harnessProfiles ?? []).map(profile => ({ label: profile.name, value: profile.id })),
            ...(missingHarness ? [{ label: t('settings.harnessCenter.unavailableSelection'), value: harnessChoice }] : []),
          ]} />
        {harnessLoadError && <span role='status' className='text-11px text-t-secondary'>{t('settings.harnessCenter.loadFailed')}</span>}
      </div> : undefined}
      selectedAgent={agentSelection.selectedAgent}
      effectiveModeAgent={agentSelection.currentEffectiveAgentInfo.agent_type}
      selectedMode={agentSelection.selectedMode}
      onModeSelect={agentSelection.setSelectedMode}
      is_presetAgent={agentSelection.is_presetAgent}
      selectedAgentInfo={agentSelection.selectedAgentInfo}
      assistants={agentSelection.assistants}
      localeKey={localeKey}
      onClosePresetTag={() => agentSelection.setSelectedAgentKey(agentSelection.defaultAgentKey)}
      agentLogo={effectiveAgentLogo}
      agentSwitcherItems={agentSelection.is_presetAgent ? presetAgentSwitcherItems : cliAgentSwitcherItems}
      onAgentSwitch={(key) => {
        if (agentSelection.is_presetAgent) {
          handlePresetAgentTypeSwitch(key).catch((err) => console.error('Failed to switch agent type:', err));
          return;
        }
        agentSelection.setSelectedAgentKey(key);
      }}
      allSkills={allSkills}
      disabledBuiltinSkills={guidDisabledBuiltinSkills ?? []}
      enabledSkills={guidEnabledSkills ?? []}
            onToggleSkill={handleToggleSkill}
      appliedPluginScopes={appliedPluginScopes}
      onTogglePluginScope={(scope, enabled) => setAppliedPluginScopes(current => enabled ? [...new Set([...current, scope])] : current.filter(item => item !== scope))}
      mcpServers={availableMcpServers}
      selectedMcpServerIds={guidSelectedMcpServerIds ?? []}
      onToggleMcpServer={handleToggleMcpServer}
      autoSelect={autoSelect}
            onToggleAutoSelect={onToggleAutoSelect}
      hidePresetTag
      loading={guidInput.loading}
            isButtonDisabled={homeTarget==='workspace'?(homeTargetLocked||!guidInput.input.trim()):send.isButtonDisabled || (showHarnessSelector && missingHarness)}
       onSend={sendFromHomeComposer}
    />
  );

  if (!agentSelection.is_presetAgent) {
    return (
      <ConfigProvider getPopupContainer={() => guidContainerRef.current || document.body}>
        <div ref={guidContainerRef} className='size-full min-h-0 overflow-hidden'>
          <HubHome
             composer={
               <>
                 <CommandQueuePanel
                   items={homeQueue.items}
                   paused={homeQueue.isPaused}
                   interactionLocked={homeQueue.isInteractionLocked}
                   onPause={homeQueue.pause}
                   onResume={homeQueue.resume}
                   onInteractionLock={homeQueue.lockInteraction}
                   onInteractionUnlock={homeQueue.unlockInteraction}
                   onReorder={homeQueue.reorder}
                   onRemove={homeQueue.remove}
                   onClear={homeQueue.clear}
                   onSendNow={(commandId) =>
                     void homeQueue.sendNow(commandId, async () => {
                       if (replyConversationId) await ipcBridge.conversation.stop.invoke({ conversation_id: replyConversationId });
                     })
                   }
                 />
                 {sentMessageRecall.target ? (
                   <SentMessageRecallBar
                     agentName={sentMessageRecall.target.agentName}
                     secondsLeft={sentMessageRecall.secondsLeft}
                     busy={sentMessageRecall.isRecalling}
                     onRecall={() => void sentMessageRecall.recall()}
                     onDismiss={sentMessageRecall.dismiss}
                   />
                 ) : null}
                 <GuidInputCard
                variant='hub'
                input={guidInput.input}
                onInputChange={handleInputChange}
                onAttachmentCaretChange={guidInput.setAttachmentCaret}
                attachmentCaret={guidInput.attachmentCaret}
                onRemoveAttachmentReference={guidInput.removeAttachmentReference}
                onKeyDown={handleInputKeyDown}
                onPaste={guidInput.onPaste}
                onFocus={guidInput.handleTextareaFocus}
                onBlur={guidInput.handleTextareaBlur}
                placeholder={`${mention.selectedAgentLabel}, ${typewriterPlaceholder || t('conversation.welcome.placeholder')}`}
                isInputActive={guidInput.isInputFocused}
                isFileDragging={guidInput.isFileDragging}
                activeBorderColor={activeBorderColor}
                inactiveBorderColor={inactiveBorderColor}
                activeShadow={activeShadow}
                dragHandlers={guidInput.dragHandlers}
                mentionOpen={mention.mentionOpen}
                mentionSelectorBadge={
                  <MentionSelectorBadge
                    visible={mention.mentionSelectorVisible}
                    open={mention.mentionSelectorOpen}
                    onOpenChange={mention.setMentionSelectorOpen}
                    agentLabel={mention.selectedAgentLabel}
                    mentionMenu={mentionDropdownNode}
                    onResetQuery={() => mention.setMentionQuery(null)}
                 />
                 }
 
                mentionDropdown={mentionDropdownNode}
                attachmentReferences={guidInput.attachmentReferences}
                quickViews={attachmentQuickViews}
                actionRow={actionRowNode}
                workspaceDir={guidInput.dir}
                onSelectWorkspace={(dir) => guidInput.setDir(dir)}
                onClearWorkspace={() => guidInput.setDir('')}
              />
               </>
             }
             onNavigate={(path, state) => navigate(path, state ? { state } : undefined)}
             onFocusComposer={focusComposer}
            onPromptSelect={handleHubPromptSelect}
            agentCount={agentSelection.availableAgents?.length}
            capabilityCount={activeCapabilityCount}
            selectedAgentName={selectedAgentName}
            executionTargetNode={<ExecutionTargetSwitch value={homeTarget} disabled={homeTargetLocked} onChange={changeHomeTarget}/>}
            workspaceName={guidInput.dir}
            attachmentCount={guidInput.attachmentReferences.length}
            attachmentInventory={attachmentInventoryNode}
            onFocusDirectory={guidInput.setDir}
            assistants={agentSelection.assistants}
            onSelectAssistant={handleSelectAssistant}
            onSelectActivity={(item) => {
              // Selecting a tile retargets the composer at that agent: its folder becomes the
              // workspace shown on the chat input bar, and the next send continues its
              // conversation rather than minting a new agent tile for the same command.
               setReplyConversationId(item?.kind === 'agent' ? item.sourceId : undefined);
               setReplyConversationRunning(item?.kind === 'agent' && item.status === 'running');
              if (item?.workspace) guidInput.setDir(item.workspace);
            }}
          />
        </div>
      </ConfigProvider>
    );
  }
  return (
    <ConfigProvider getPopupContainer={() => guidContainerRef.current || document.body}>
      <div ref={guidContainerRef} className={styles.guidContainer}>
        <div className={styles.guidLayout}>
          <div className={styles.heroHeader}>
            <div className={styles.heroHeaderControls}>
              <div className={styles.heroHeaderLeft}>
                <Button
                  size='mini'
                  type='text'
                  shape='circle'
                  icon={<Left theme='outline' size={18} fill='currentColor' />}
                  className={styles.heroBackButton}
                  onClick={() => {
                    agentSelection.setSelectedAgentKey(agentSelection.defaultAgentKey);
                    guidInput.setInput('');
                    setIsDescriptionExpanded(false);
                  }}
                  aria-label={t('common.back')}
                />
                <p className={`${styles.heroTitle} text-2xl font-semibold mb-0 text-0`}>
                  <span className={styles.heroTitleInlineIcon} aria-hidden='true'>
                    {selectedAssistantAvatar?.kind === 'image' ? (
                      <img
                        src={selectedAssistantAvatar.value}
                        alt=''
                        width={28}
                        height={28}
                        style={{ objectFit: 'contain' }}
                      />
                    ) : selectedAssistantAvatar?.kind === 'emoji' ? (
                      <span className={styles.heroTitleEmoji}>{selectedAssistantAvatar.value}</span>
                    ) : (
                      <Robot theme='outline' size={26} fill='currentColor' />
                    )}
                  </span>
                  <span>{heroTitle}</span>
                </p>
                <Button
                  size='mini'
                  type='text'
                  icon={<Write theme='outline' size={16} fill='currentColor' />}
                  className={styles.heroTitleEdit}
                  onClick={() => openAssistantDetailsRef.current?.()}
                  aria-label={t('settings.editAssistant', { defaultValue: 'Assistant Details' })}
                />
              </div>
              <div className={styles.heroHeaderRight}>
                <Dropdown
                  trigger='click'
                  position='bl'
                  droplist={
                    <Menu
                      onClickMenuItem={(key) => {
                        handlePresetAgentTypeSwitch(String(key)).catch((err) =>
                          console.error('Failed to switch agent type:', err)
                        );
                      }}
                    >
                      {presetAgentSwitcherItems.map((item) => (
                        <Menu.Item key={item.key}>
                          <div className='flex items-center justify-between gap-12px min-w-120px'>
                            <span className='flex items-center gap-6px'>
                              {item.logo ? (
                                <img
                                  src={item.logo}
                                  alt=''
                                  width={16}
                                  height={16}
                                  style={{ objectFit: 'contain', flexShrink: 0 }}
                                />
                              ) : (
                                <Robot theme='outline' size={16} fill='currentColor' style={{ flexShrink: 0 }} />
                              )}
                              {item.label}
                              {item.isExtension ? (
                                <span className='text-11px px-4px py-1px rd-4px bg-[rgb(var(--arcoblue-1))] text-[rgb(var(--arcoblue-6))]'>
                                  ext
                                </span>
                              ) : null}
                            </span>
                            {item.isCurrent ? <span>✓</span> : null}
                          </div>
                        </Menu.Item>
                      ))}
                    </Menu>
                  }
                >
                  <Button size='mini' type='text' className={styles.heroAgentSwitchButton}>
                    <span className='inline-flex items-center gap-4px'>
                      {effectiveAgentLogo ? (
                        <img
                          src={effectiveAgentLogo}
                          alt=''
                          width={20}
                          height={20}
                          className={styles.heroAgentSwitchIcon}
                        />
                      ) : (
                        <Robot theme='outline' size={20} fill='currentColor' />
                      )}
                      <Down theme='outline' size={16} fill='currentColor' />
                    </span>
                  </Button>
                </Dropdown>
              </div>
            </div>
          </div>

          {agentSelection.is_presetAgent && selectedAssistantDescription ? (
            <div
              className={`${styles.heroSubtitle} ${isDescriptionExpanded ? styles.heroSubtitleExpanded : ''}`}
              onClick={() => {
                if (!canExpandDescription) return;
                setIsDescriptionExpanded((v) => !v);
              }}
            >
              <div
                ref={descriptionTextRef}
                className={`${styles.heroSubtitleText} ${isDescriptionExpanded ? styles.heroSubtitleTextExpanded : ''}`}
              >
                {selectedAssistantDescription}
              </div>
              {canExpandDescription ? (
                <Button
                  size='mini'
                  type='secondary'
                  shape='circle'
                  icon={<Down theme='outline' size={12} fill='currentColor' />}
                  className={`${styles.heroSubtitleToggle} ${isDescriptionExpanded ? styles.heroSubtitleToggleExpanded : ''}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setIsDescriptionExpanded((v) => !v);
                  }}
                  aria-label={
                    isDescriptionExpanded
                      ? t('common.collapse', { defaultValue: 'Collapse' })
                      : t('common.expand', { defaultValue: 'Expand' })
                  }
                />
              ) : null}
            </div>
          ) : agentSelection.availableAgents === undefined ? (
            <AgentPillBarSkeleton />
          ) : agentSelection.availableAgents.length > 0 ? (
            <AgentPillBar
              availableAgents={agentSelection.availableAgents}
              selectedAgentKey={agentSelection.selectedAgentKey}
              getAgentKey={agentSelection.getAgentKey}
              onSelectAgent={handleSelectAgentFromPillBar}
              suppressSelectionAnimation={resetAssistantRequested}
            />
          ) : null}

          {sentMessageRecall.target ? (
            <SentMessageRecallBar
              agentName={sentMessageRecall.target.agentName}
              secondsLeft={sentMessageRecall.secondsLeft}
              busy={sentMessageRecall.isRecalling}
              onRecall={() => void sentMessageRecall.recall()}
              onDismiss={sentMessageRecall.dismiss}
            />
          ) : null}
          <GuidInputCard
            input={guidInput.input}
            onInputChange={handleInputChange}
            onKeyDown={handleInputKeyDown}
            onAttachmentCaretChange={guidInput.setAttachmentCaret}
                attachmentCaret={guidInput.attachmentCaret}
            onRemoveAttachmentReference={guidInput.removeAttachmentReference}
            onPaste={guidInput.onPaste}
            onFocus={guidInput.handleTextareaFocus}
            onBlur={guidInput.handleTextareaBlur}
            placeholder={`${mention.selectedAgentLabel}, ${typewriterPlaceholder || t('conversation.welcome.placeholder')}`}
            isInputActive={guidInput.isInputFocused}
            isFileDragging={guidInput.isFileDragging}
            activeBorderColor={activeBorderColor}
            inactiveBorderColor={inactiveBorderColor}
            activeShadow={activeShadow}
            dragHandlers={guidInput.dragHandlers}
            mentionOpen={mention.mentionOpen}
            mentionSelectorBadge={
              <MentionSelectorBadge
                visible={mention.mentionSelectorVisible}
                open={mention.mentionSelectorOpen}
                onOpenChange={mention.setMentionSelectorOpen}
                agentLabel={mention.selectedAgentLabel}
                mentionMenu={mentionDropdownNode}
                onResetQuery={() => mention.setMentionQuery(null)}
              />
            }
            mentionDropdown={mentionDropdownNode}
            attachmentReferences={guidInput.attachmentReferences}
            quickViews={attachmentQuickViews}
            actionRow={actionRowNode}
            workspaceDir={guidInput.dir}
            onSelectWorkspace={(dir) => guidInput.setDir(dir)}
            onClearWorkspace={() => guidInput.setDir('')}
          />

          <AssistantSelectionArea
            is_presetAgent={agentSelection.is_presetAgent}
            selectedAgentInfo={agentSelection.selectedAgentInfo}
            assistants={agentSelection.assistants}
            localeKey={localeKey}
            currentEffectiveAgentInfo={agentSelection.currentEffectiveAgentInfo}
            onSelectAssistant={handleSelectAssistant}
            onSetInput={guidInput.setInput}
            onFocusInput={guidInput.handleTextareaFocus}
            onRegisterOpenCreate={(openCreate) => {
              openCreateAssistantRef.current = openCreate;
            }}
            onRegisterOpenDetails={(openDetails) => {
              openAssistantDetailsRef.current = openDetails;
            }}
          />
        </div>

        <QuickActionButtons
          onOpenLink={openLink}
          onOpenBugReport={() => setShowFeedbackModal(true)}
          inactiveBorderColor={inactiveBorderColor}
          activeShadow={activeShadow}
        />
        <FeedbackReportModal visible={showFeedbackModal} onCancel={() => setShowFeedbackModal(false)} />
      </div>
    </ConfigProvider>
  );
};

export default GuidPage;
