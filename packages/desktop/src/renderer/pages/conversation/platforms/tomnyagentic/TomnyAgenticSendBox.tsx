/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import type { WorkspaceReferenceRequest } from '@/common/chat/workspaceReference';

import { ROUTER9_REASONING_EFFORTS, TOMNI_GATEWAY_PROVIDER_ID } from '@/common/router9';
import { parseError } from '@/common/utils';
import { sendWithOptimisticBubble } from './optimisticSend';
import type { IConversationMcpStatus } from '@/common/config/storage';
import AgentModeSelector from '@/renderer/components/agent/AgentModeSelector';
import ContextUsageIndicator from '@/renderer/components/agent/ContextUsageIndicator';
import { getModelContextLimit } from '@/renderer/utils/model/modelContextLimits';
import CommandQueuePanel from '@/renderer/components/chat/CommandQueuePanel';
import MobileActionSheet, {
  type MobileActionSheetEntry,
  type MobileActionSheetOption,
  useAttachEntry,
} from '@/renderer/components/chat/MobileActionSheet';
import SendBox from '@/renderer/components/chat/SendBox';
import ThoughtDisplay from '@/renderer/components/chat/ThoughtDisplay';
import FileAttachButton from '@/renderer/components/media/FileAttachButton';
import FilePreview from '@/renderer/components/media/FilePreview';
import HorizontalFileList from '@/renderer/components/media/HorizontalFileList';
import { useConversationContextSafe } from '@/renderer/hooks/context/ConversationContext';
import { useLayoutContext } from '@/renderer/hooks/context/LayoutContext';
import { useAutoTitle } from '@/renderer/hooks/chat/useAutoTitle';
import { readChatIntelligencePreference } from '@/renderer/utils/chat/chatIntelligence';
import { getSendBoxDraftHook, type FileOrFolderItem } from '@/renderer/hooks/chat/useSendBoxDraft';
import { createSetUploadFile, useSendBoxFiles } from '@/renderer/hooks/chat/useSendBoxFiles';
import { useSlashCommands } from '@/renderer/hooks/chat/useSlashCommands';
import { useOpenFileSelector } from '@/renderer/hooks/file/useOpenFileSelector';
import { useLatestRef } from '@/renderer/hooks/ui/useLatestRef';
import { useAddOrUpdateMessage, useRemoveMessageByMsgId } from '@/renderer/pages/conversation/Messages/hooks';
import { savePreferredMode } from '@/renderer/pages/guid/hooks/agentSelectionUtils';
import {
  shouldEnqueueConversationCommand,
  useConversationCommandQueue,
  type ConversationCommandQueueItem,
} from '@/renderer/pages/conversation/platforms/useConversationCommandQueue';
import { getConversationOrNull } from '@/renderer/pages/conversation/utils/conversationCache';
import { warmupConversation } from '@/renderer/pages/conversation/utils/warmupConversation';
import { usePreviewContext } from '@/renderer/pages/conversation/Preview';
import {
  expandGoalCommand,
  isGoalOffCommand,
  parseGoalCommand,
  parseGoalVerifyCommand,
} from '@/common/chat/slash/goalCommand';
import { expandBuild0Command } from '@/common/chat/slash/build0Command';
import { detectMediaGenerationKind, expandMediaCommand } from '@/common/chat/mediaGeneration';
import {
  clearGoalMode,
  getGoalMode,
  isGoalModeActive,
  setGoalMode,
  withGoalSteeringDirective,
} from '@/renderer/utils/chat/goalMode';
import { clearGoalVerifyCommand, getGoalVerifyCommand, setGoalVerifyCommand } from '@/renderer/utils/chat/goalVerify';
import { runWorkspaceVerification } from '@/renderer/utils/chat/runWorkspaceVerification';
import { DEFAULT_GOAL_WATCHDOG_CONFIG } from '@/common/chat/slash/goalWatchdog';
import { useGoalRunner } from '@/renderer/hooks/chat/useGoalRunner';
import { useTeamPermission } from '@/renderer/pages/team/hooks/TeamPermissionContext';
import { withTeamTaskDirective } from '@/renderer/pages/team/taskContext';
import { allSupportedExts } from '@/renderer/services/FileService';
import { withResponseLanguageDirective } from '@/renderer/services/i18n/responseLanguage';
import { pipelineBlockedNotice } from '@/renderer/services/i18n/pipelineBlockedNotice';
import { SecurityNoticeChip } from '@/renderer/pages/conversation/securityConfirm/SecurityNoticeChip';
import { useSecurityConfirm } from '@/renderer/pages/conversation/securityConfirm/useSecurityConfirm';
import { iconColors } from '@/renderer/styles/colors';
import { emitter, useAddEventListener } from '@/renderer/utils/emitter';
import { mergeFileSelectionItems } from '@/renderer/utils/file/fileSelection';
import { buildDisplayMessage, collectSelectedFiles } from '@/renderer/utils/file/messageFiles';
import { mergeWithCapabilities, type AgentModeOption } from '@/renderer/utils/model/agentModes';
import AgentSessionDrawer from '@/renderer/components/agent/AgentSessionDrawer';
import { parsePlanSlash } from '@/common/chat/slash/planCommand';
import type {CloudHeadlessJob} from '@/common/types/platform/electron';
import { Button, Message, Modal, Tag, Tooltip } from '@arco-design/web-react';
import { Brain, Lock, MagicHat, Shield, Write } from '@icon-park/react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import ExecutionTargetSwitch from '@/renderer/components/chat/ExecutionTargetSwitch';
import {readExecutionTarget,writeExecutionTarget,canSwitchExecutionTarget,requireLocalExecution,workspaceDraftKey,type ChatExecutionTarget} from '@/renderer/utils/chat/executionTarget';
import { useTomnyAgenticMessage } from './useTomnyAgenticMessage';
import { useTomnyAgenticTurnRecovery } from './useTomnyAgenticTurnRecovery';
import InterruptionRecoveryBanner from './InterruptionRecoveryBanner';
import type { TomnyAgenticModelSelection } from './useTomnyAgenticModelSelection';

const useTomnyAgenticSendBoxDraft = getSendBoxDraftHook('tomnyagentic', {
  _type: 'tomnyagentic',
  atPath: [],
  content: '',
  uploadFile: [],
});

const EMPTY_AT_PATH: Array<string | FileOrFolderItem> = [];
const EMPTY_UPLOAD_FILES: string[] = [];

const useSendBoxDraft = (conversation_id: string) => {
  const { data, mutate } = useTomnyAgenticSendBoxDraft(conversation_id);

  const atPath = data?.atPath ?? EMPTY_AT_PATH;
  const uploadFile = data?.uploadFile ?? EMPTY_UPLOAD_FILES;
  const content = data?.content ?? '';

  const setAtPath = useCallback(
    (nextAtPath: Array<string | FileOrFolderItem>) => {
      mutate((prev) => ({ ...prev, atPath: nextAtPath }));
    },
    [data, mutate]
  );

  const setUploadFile = createSetUploadFile(mutate, data);

  const setContent = useCallback(
    (nextContent: string) => {
      mutate((prev) => ({ ...prev, content: nextContent }));
    },
    [data, mutate]
  );

  return {
    atPath,
    uploadFile,
    setAtPath,
    setUploadFile,
    content,
    setContent,
  };
};

const TomnyAgenticSendBox: React.FC<{
  conversation_id: string;
  modelSelection: TomnyAgenticModelSelection;
  session_mode?: string;
  agent_name?: string;
}> = ({ conversation_id, modelSelection, session_mode, agent_name }) => {
  const [workspacePath, setWorkspacePath] = useState('');
  const [dynamicModes, setDynamicModes] = useState<AgentModeOption[]>([]);
  const [currentMode, setCurrentMode] = useState<string | undefined>(session_mode);
  const [isMobileSheetOpen, setIsMobileSheetOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<'save' | 'context' | 'secret' | 'plan'>('save');

  const openDrawer = useCallback((tab: 'save' | 'context' | 'secret' | 'plan') => {
    setDrawerTab(tab);
    setDrawerOpen(true);
  }, []);
  const layout = useLayoutContext();
  const isMobile = Boolean(layout?.isMobile);
  const conversationContext = useConversationContextSafe();
  const loadedSkills = conversationContext?.loadedSkills ?? [];
  const loadedMcpStatuses =
    conversationContext?.loadedMcpStatuses ??
    (conversationContext?.loadedMcpServers ?? []).map<IConversationMcpStatus>((name) => ({
      id: name,
      name,
      status: 'loaded',
    }));
    const { t } = useTranslation();
  const [,refreshExecutionTarget]=useState(0);
  const executionTarget=readExecutionTarget(window.localStorage,conversation_id);
  const submissionRef=useRef(false);
  useEffect(()=>{
    const refresh=()=>refreshExecutionTarget(v=>v+1);
    window.addEventListener('storage',refresh);
    return ()=>window.removeEventListener('storage',refresh);
  },[]);
  const workspaceUnavailable=t('conversation.executionTarget.unavailable',{defaultValue:'Cloud Workspace is not ready. Your draft is preserved; no local execution or compute charge.'});
    const [cloudJobs,setCloudJobs]=useState<CloudHeadlessJob[]>([]);
  const [cloudConfigured,setCloudConfigured]=useState(false);
  const [cloudSubmitting,setCloudSubmitting]=useState(false);
  const cloudAccountRef=useRef<string|undefined>(undefined);
  const cloudGeneration=useRef(0);
  const cloudRequestRef=useRef<{conversationId:string;accountId:string;prompt:string;id:string}|null>(null);
  const refreshCloud=useCallback(async()=>{
    const api=window.electronAPI?.accountSession;
    const gen=cloudGeneration.current;
    if(!api?.cloudHeadless)return;
    try{
      const account=await api.getStatus();
      if(gen!==cloudGeneration.current)return;
      const accountId=account.phase==='authenticated'?account.accountId:undefined;
      if(accountId!==cloudAccountRef.current){cloudAccountRef.current=accountId;setCloudJobs([]);setCloudConfigured(false);cloudRequestRef.current=null;}
      if(!accountId)return;
      const [status,list]=await Promise.all([api.cloudHeadless({action:'status',conversationId:conversation_id}),api.cloudHeadless({action:'list',conversationId:conversation_id})]);
      const after=await api.getStatus();
      if(gen!==cloudGeneration.current||after.phase!=='authenticated'||after.accountId!==accountId)return;
      setCloudConfigured(status.configured===true);setCloudJobs(Array.isArray(list.items)?list.items:[]);
    }catch{if(gen===cloudGeneration.current){setCloudConfigured(false);setCloudJobs([]);}}
  },[conversation_id]);
  useEffect(()=>{
    cloudGeneration.current++;setCloudConfigured(false);setCloudJobs([]);setCloudSubmitting(false);cloudRequestRef.current=null;
    if(executionTarget!=='workspace')return;
    void refreshCloud();
    const timer=window.setInterval(():void=>{void refreshCloud();},5000);
    return ()=>{cloudGeneration.current++;window.clearInterval(timer);};
  },[conversation_id,executionTarget,refreshCloud]);
  const beforeLocalSubmit=()=>{
    if(readExecutionTarget(window.localStorage,conversation_id)==='local')return true;
    if(!cloudConfigured){Message.warning(workspaceUnavailable);return false;}
    if(cloudSubmitting||cloudJobs.some(j=>j.state==='queued'||j.state==='running'))return false;
    if(uploadFile.length||atPath.length){Message.warning(t('conversation.executionTarget.noFiles',{defaultValue:'Workspace text pilot does not accept attachments.'}));return false;}
    if(!content.trim()||content.length>4000)return false;
    const prompt=content,gen=cloudGeneration.current;
    Modal.confirm({title:t('conversation.executionTarget.confirmTitle',{defaultValue:'Send text to Cloud Workspace?'}),content:t('conversation.executionTarget.confirmBody',{defaultValue:'The operator-funded text pilot sends this draft to the configured AI provider. No local files, shell, or paid Compute. Review sensitive information before sending.'}),onOk:async()=>{
      if(gen!==cloudGeneration.current||submissionRef.current||readExecutionTarget(window.localStorage,conversation_id)!=='workspace')return;
      const api=window.electronAPI?.accountSession;
      if(!api?.cloudHeadless)return;
      submissionRef.current=true;setCloudSubmitting(true);
      try{
        const account=await api.getStatus();
        if(account.phase!=='authenticated'||!account.accountId||account.accountId!==cloudAccountRef.current||gen!==cloudGeneration.current)throw Error('Account changed');
        const previous=cloudRequestRef.current;
        const requestId=previous?.conversationId===conversation_id&&previous.accountId===account.accountId&&previous.prompt===prompt?previous.id:crypto.randomUUID();
        cloudRequestRef.current={conversationId:conversation_id,accountId:account.accountId,prompt,id:requestId};
        const receipt=await api.cloudHeadless({action:'submit',conversationId:conversation_id,requestId,prompt,confirm:true});
        if(!receipt.id)throw Error('Cloud receipt missing');
        if(gen===cloudGeneration.current){cloudRequestRef.current=null;if(contentRef.current===prompt)setContent('');await refreshCloud();}
      }catch{if(gen===cloudGeneration.current)Message.error(t('conversation.executionTarget.submitFailed',{defaultValue:'Workspace request failed or was blocked. Draft retained. Retry uses the same request ID.'}));}
      finally{submissionRef.current=false;if(gen===cloudGeneration.current)setCloudSubmitting(false);}
    }});
    return false;
  };
  const { checkAndUpdateTitle } = useAutoTitle();
  const { current_model } = modelSelection;
  const teamPermission = useTeamPermission();
  const propagateMode = teamPermission?.propagateMode;

  const { thought, running, hasHydratedRunningState, setActiveMsgId, setWaitingResponse, resetState, tokenUsage } =
    useTomnyAgenticMessage(conversation_id, {
      onConfigChanged: (capabilities) => {
        const modes = (capabilities as { modes?: string[] })?.modes;
        if (modes && modes.length > 0) {
          setDynamicModes(mergeWithCapabilities('tomnyagentic', modes));
        }
      },
    });

  const contextLimit = useMemo(() => getModelContextLimit(current_model?.use_model), [current_model?.use_model]);

    const { atPath, uploadFile, setAtPath, setUploadFile, content, setContent } = useSendBoxDraft(conversation_id);
  useEffect(()=>{
    if(executionTarget!=='workspace')return;
    const key=workspaceDraftKey(conversation_id),draft=sessionStorage.getItem(key);
    if(draft!==null){setContent(draft);sessionStorage.removeItem(key);}
  },[conversation_id,executionTarget,setContent]);

  const handleContentChange = useCallback(
    (val: string) => {
            if (val && teamPermission && readExecutionTarget(window.localStorage,conversation_id)==='local') teamPermission.warmupSession();
      setContent(val);
    },
        [teamPermission, setContent, conversation_id]

  );

  const [agentWarmed, setAgentWarmed] = useState(false);

  useEffect(() => {
    void getConversationOrNull(conversation_id).then((res) => {
      if (!res?.extra?.workspace) return;
      setWorkspacePath(res.extra.workspace);
    });
  }, [conversation_id]);

  useEffect(() => {
        if (!conversation_id || executionTarget==='workspace') return;
    if (teamPermission) {
      void teamPermission
        .warmupSession()
        .then(() => warmupConversation(conversation_id))
        .then(() => {
          setAgentWarmed(true);
        })
        .catch(() => {});
      return;
    }
    setAgentWarmed(false);
    void warmupConversation(conversation_id)
      .then(() => {
        setAgentWarmed(true);
      })
      .catch(() => {});
    }, [conversation_id, teamPermission, executionTarget]);

  const slash_commands = useSlashCommands(conversation_id, {
    conversation_type: 'tomnyagentic',
    agentStatus: agentWarmed ? 'active' : null,
  });

  const addOrUpdateMessage = useAddOrUpdateMessage();
  const removeMessageByMsgId = useRemoveMessageByMsgId();
  const { setSendBoxHandler } = usePreviewContext();
  const isBusy = running;

  const setContentRef = useLatestRef(setContent);
  const contentRef = useLatestRef(content);
  const atPathRef = useLatestRef(atPath);
  // Bumped after each send so the notice chip re-reads the run that just finished.
  const [noticeVersion, setNoticeVersion] = useState(0);
  // A held send (accuracy plan AP-16) opens the confirmation dialog. Main sends the held text once a choice arrives.
  const securityConfirm = useSecurityConfirm({
    conversationId: conversation_id,
    onNotice: (key) => Message.warning(t(key)),
    onResumed: (held) => {
      if (contentRef.current === held) setContentRef.current('');
      emitter.emit('chat.history.refresh');
      setNoticeVersion((version) => version + 1);
    },
  });
  const [goalModeActive, setGoalModeActive] = useState<boolean>(() => isGoalModeActive(conversation_id));
  // Re-sync Goal Mode flag when switching conversations.
  useEffect(() => {
    setGoalModeActive(isGoalModeActive(conversation_id));
  }, [conversation_id]);

  // Register handler for adding text from preview panel to sendbox
  useEffect(() => {
    const handler = (text: string) => {
      const new_content = content ? `${content}\n${text}` : text;
      setContentRef.current(new_content);
    };
    setSendBoxHandler(handler);
  }, [setSendBoxHandler, content]);

  // Listen for sendbox.fill event to append text to sendbox
  useAddEventListener(
    'sendbox.fill',
    (text: string) => {
      const prev = contentRef.current;
      setContentRef.current(prev ? `${prev}${text}` : text);
    },
    []
  );

  // Shared file handling logic
  const { handleFilesAdded, clearFiles } = useSendBoxFiles({
    atPath,
    uploadFile,
    setAtPath,
    setUploadFile,
  });

  const executeCommand = useCallback(
    async ({
      input,
      files,
      workspace_references,
    }: Pick<ConversationCommandQueueItem, 'input' | 'files'> & {
      workspace_references?: WorkspaceReferenceRequest[];
    }) => {
            requireLocalExecution(readExecutionTarget(window.localStorage,conversation_id));
      submissionRef.current=true;
      // Allow execution without model - pipeline will handle tool routing or prompt for model connection
      // Model check will be performed by the chat pipeline stage (ToolRouterStage + ModelRoutingStage)

      // The id the main process will persist the user message under (`loading_id`). The bubble is drawn with it
      // before anything is awaited, so the pipeline, a model that is still starting and the team warm-up never
      // delay the message, and the stream and history still line up with this row.
      const userMessageId = crypto.randomUUID();
      let msg_id: string | null = null;
      try {
        const displayMessage = buildDisplayMessage(input, files, workspacePath);
        // Goal commands (/goal, /goal-all) expand into a full autonomous instruction
        // sent to the agent, while the bubble keeps showing the raw `/goal ...` text.
        // They also activate persistent Goal Mode for this conversation, so the
        // mandatory-pipeline steering is re-injected on EVERY subsequent turn.
        const goalExpansion = expandGoalCommand(input);
        if (goalExpansion) {
          const parsedGoal = parseGoalCommand(input);
          if (parsedGoal) {
            setGoalMode(conversation_id, parsedGoal.variant, parsedGoal.requirement);
            setGoalModeActive(true);
          }
        }
        const commandExpansion = goalExpansion ?? expandBuild0Command(input) ?? expandMediaCommand(input);
        const baseModelMessage = commandExpansion
          ? buildDisplayMessage(commandExpansion, files, workspacePath)
          : displayMessage;
        // Package-specific IDE planning is intentionally not a base-chat concern.
        const guardedMessage = baseModelMessage;
        // Goal Mode steering: bind every ordinary turn to the mandatory pipeline.
        const steeredMessage = withGoalSteeringDirective(guardedMessage, conversation_id);
        // Keep the pinned Team task contract out of the visible user bubble.
        const taskBoundMessage = withTeamTaskDirective(steeredMessage, conversation_id);
        // Keep the UI-language directive out of the visible user bubble while
        // still sending it to Tomny CLI. Tool output and codebases are commonly
        // English, so the agent cannot reliably infer the user's language.
        const modelInput = withResponseLanguageDirective(taskBoundMessage, conversation_id);

                setWaitingResponse(true);
        if (detectMediaGenerationKind(input)) {
          window.dispatchEvent(new CustomEvent('tomni:media-turn', {
            detail: { conversationId: conversation_id, active: true },
          }));
        }
                const metadataEligible = !input.trimStart().startsWith('/') && !detectMediaGenerationKind(input);
        if (!metadataEligible) void checkAndUpdateTitle(conversation_id, input);
        const res = await sendWithOptimisticBubble({
          userMessageId,
          // Compose mode lets composeMessageWithIndex de-dup by msg_id, so the row the history reload brings in for
          // this same id replaces the bubble instead of doubling it.
          showBubble: () =>
            addOrUpdateMessage({
              id: userMessageId,
              msg_id: userMessageId,
              type: 'text',
              position: 'right',
              conversation_id,
              content: {
                content: displayMessage,
              },
              created_at: Date.now(),
            }),
          removeBubble: removeMessageByMsgId,
          beforeSend: teamPermission ? () => teamPermission.warmupSession() : undefined,
          send: (loadingId) =>
            ipcBridge.conversation.sendMessage.invoke({
              input: displayMessage,
                            model_input: modelInput,
              ...(metadataEligible ? { chat_intelligence: { ...(readChatIntelligencePreference('autoTitle') ? { titleIfNamed: t('conversation.welcome.newConversation') } : {}), followUps: readChatIntelligencePreference('followUps') } } : {}),
              conversation_id,
              files,
              workspace_references,
              loading_id: loadingId,
            }),
        });
        msg_id = res.msg_id;
        setActiveMsgId(msg_id);
        setNoticeVersion((version) => version + 1);
        emitter.emit('chat.history.refresh');
        if (files.length > 0) {
          emitter.emit('tomnyagentic.workspace.refresh');
        }
            } catch (error) {
        setWaitingResponse(false);
        window.dispatchEvent(new CustomEvent('tomni:media-turn', {
          detail: { conversationId: conversation_id, active: false },
        }));
        setContentRef.current(input);
        if (msg_id && msg_id !== userMessageId) removeMessageByMsgId(msg_id);
        // A held send opens the confirmation dialog instead of an error. The draft is already back in the box.
        if (securityConfirm.handleSendError(error, input)) throw error;
        const blocked = pipelineBlockedNotice(error);
        Message.error({
          content: blocked ? t(blocked) : parseError(error) || t('common.unknownError'),
          duration: blocked ? 8000 : 6000,
        });
                throw error;
      } finally { submissionRef.current=false; }
    },
    [
      addOrUpdateMessage,
      checkAndUpdateTitle,
      teamPermission,
      conversation_id,
      current_model?.use_model,
      setActiveMsgId,
      removeMessageByMsgId,
      setWaitingResponse,
      workspacePath,
      securityConfirm.handleSendError,
    ]
  );

  const {
    items: queuedCommands,
    isPaused: isQueuePaused,
    isInteractionLocked: isQueueInteractionLocked,
    hasPendingCommands,
    enqueue,
    sendNow,
    remove,
    clear,
    reorder,
    pause,
    resume,
    lockInteraction,
    unlockInteraction,
    resetActiveExecution,
  } = useConversationCommandQueue({
    conversation_id: conversation_id,
        enabled: executionTarget==='local',
    isBusy,
    isHydrated: hasHydratedRunningState,
    onExecute: executeCommand,
  });

  // Handle initial message from Guid page — allow execution without model check
  useEffect(() => {
    if (!conversation_id) return;

    const storageKey = `tomnyagentic_initial_message_${conversation_id}`;
    const processedKey = `tomnyagentic_initial_processed_${conversation_id}`;

    const processInitialMessage = async () => {
      if (sessionStorage.getItem(processedKey)) return;
      const storedMessage = sessionStorage.getItem(storageKey);
            if (!storedMessage || readExecutionTarget(window.localStorage,conversation_id)==='workspace') return;

      sessionStorage.setItem(processedKey, '1');

      try {
        const {
          input,
          files: initialFiles,
          workspace_references,
        } = JSON.parse(storedMessage) as {
          input: string;
          files?: string[];
          workspace_references?: WorkspaceReferenceRequest[];
        };
        await executeCommand({ input, files: initialFiles || [], workspace_references });
        sessionStorage.removeItem(storageKey);
      } catch (error) {
        console.error('[TomnyAgenticSendBox] Failed to send initial message:', error);
        sessionStorage.removeItem(processedKey);
        sessionStorage.removeItem(storageKey);
      }
    };

    void processInitialMessage();
    }, [conversation_id, executeCommand, executionTarget]);

    const onSendHandler = async (message: string) => {
    if(!beforeLocalSubmit()){setContent(message);return;}

    // `/goal verify <cmd>` / `/goal verify off` — configure independent verification.
    const verifyControl = parseGoalVerifyCommand(message);
    if (verifyControl) {
      if (verifyControl.kind === 'clear') {
        clearGoalVerifyCommand(conversation_id);
        Message.info(t('conversation.goalCommand.verifyOff'));
      } else {
        setGoalVerifyCommand(conversation_id, verifyControl.command);
        Message.info(t('conversation.goalCommand.verifySet'));
      }
      clearFiles();
      emitter.emit('tomnyagentic.selected.file.clear');
      return;
    }
    // `/goal off` is a control command: turn Goal Mode off without sending a turn.
    if (isGoalOffCommand(message)) {
      clearGoalMode(conversation_id);
      setGoalModeActive(false);
      clearFiles();
      emitter.emit('tomnyagentic.selected.file.clear');
      Message.info(t('conversation.goalCommand.modeOff'));
      return;
    }

    const filesToSend = collectSelectedFiles(uploadFile, atPath);
    clearFiles();
    emitter.emit('tomnyagentic.selected.file.clear');

    if (
      shouldEnqueueConversationCommand({
        enabled: true,
        isBusy,
        hasPendingCommands,
      })
    ) {
      enqueue({ input: message, files: filesToSend });
      return;
    }

        if (parsePlanSlash(message) !== null) openDrawer('plan');
    await executeCommand({ input: message, files: filesToSend });
  };

  const handleEditQueuedCommand = useCallback(
    (item: ConversationCommandQueueItem) => {
      remove(item.id);
      setContent(item.input);
      setUploadFile(Array.from(new Set(item.files)));
      setAtPath([]);
      emitter.emit('tomnyagentic.selected.file.clear');
    },
    [remove, setAtPath, setContent, setUploadFile]
  );

  const appendSelectedFiles = useCallback(
    (files: string[]) => {
      setUploadFile((prev) => [...prev, ...files]);
    },
    [setUploadFile]
  );
  const { openFileSelector, onSlashBuiltinCommand } = useOpenFileSelector({
    onFilesSelected: appendSelectedFiles,
  });

  const { entries: attachEntries, hiddenFileInput: attachHiddenInput } = useAttachEntry({
    openFileSelector,
    onLocalFilesAdded: handleFilesAdded,
    dividerBefore: true,
  });

  // Mode switching for the mobile action sheet — mirrors AgentModeSelector's
  // setMode call so the bottom-sheet path stays in lockstep with the desktop dropdown.
  const handleSheetModeChange = useCallback(
    async (mode: string) => {
      if (mode === currentMode) return;
      try {
        await ipcBridge.acpConversation.setMode.invoke({ conversation_id, mode });
        setCurrentMode(mode);
        void savePreferredMode('tomnyagentic', mode);
        propagateMode?.(mode);
        Message.success('Mode switched');
      } catch (error) {
        console.error('[TomnyAgenticSendBox] Failed to switch mode via sheet:', error);
        Message.error('Switch failed');
      }
    },
    [conversation_id, currentMode, propagateMode]
  );

  // Sync currentMode from backend when the sheet first opens / conversation switches
  useEffect(() => {
    if (!conversation_id) return;
    let cancelled = false;
    void ipcBridge.acpConversation.getMode
      .invoke({ conversation_id })
      .then((result) => {
        if (cancelled || !result) return;
        if (result.initialized !== false) {
          setCurrentMode(result.mode);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [conversation_id]);

  const handleSheetModelSelect = useCallback(
    (value: string) => {
      // value format: `${providerId}::${modelName}`
      const [providerId, modelName] = value.split('::');
      const provider = modelSelection.providers.find((p) => p.id === providerId);
      if (!provider || !modelName) return;
      void modelSelection.handleSelectModel(provider, modelName);
    },
    [modelSelection]
  );

  const sheetEntries = useMemo<MobileActionSheetEntry[]>(() => {
    if (!isMobile) return [];

    const availableModes: AgentModeOption[] =
      dynamicModes.length > 0
        ? dynamicModes
        : [
            { value: 'default', label: 'Default' },
            { value: 'auto_edit', label: 'Auto-Accept Edits' },
            { value: 'yolo', label: 'YOLO' },
          ];
    const modeOptions: MobileActionSheetOption[] = availableModes.map((mode) => ({
      key: mode.value,
      label: t(`agentMode.${mode.value}`, { defaultValue: mode.label }),
      description: mode.description,
      active: currentMode === mode.value,
    }));

    const modelOptions: MobileActionSheetOption[] = modelSelection.providers.flatMap((provider) =>
      modelSelection.getAvailableModels(provider).map((modelName) => ({
        key: `${provider.id}::${modelName}`,
        label: modelName,
        description: provider.name,
        active:
          modelSelection.current_model?.id === provider.id && modelSelection.current_model?.use_model === modelName,
      }))
    );

    const currentModeLabel =
      modeOptions.find((opt) => opt.active)?.label ?? t('agentMode.default', { defaultValue: 'Default' });
    const currentModelLabel = modelSelection.current_model?.use_model || t('conversation.welcome.selectModel');

    const reasoningOptions: MobileActionSheetOption[] = [
      {
        key: 'auto',
        label: t('settings.router9.reasoning.auto'),
        active: !modelSelection.current_model?.reasoning_effort,
      },
      ...ROUTER9_REASONING_EFFORTS.map((effort) => ({
        key: effort,
        label: t(`settings.router9.reasoning.${effort}`),
        active: modelSelection.current_model?.reasoning_effort === effort,
      })),
    ];

    const entries: MobileActionSheetEntry[] = [
      {
        key: 'model',
        icon: <Brain theme='outline' size='16' />,
        label: t('common.model', { defaultValue: 'Model' }),
        meta: currentModelLabel,
        submenu: {
          title: t('common.model', { defaultValue: 'Model' }),
          options: modelOptions,
          onSelect: handleSheetModelSelect,
          emptyText: t('conversation.welcome.selectModel'),
        },
      },
      {
        key: 'permission',
        icon: <Shield theme='outline' size='16' />,
        label: t('agentMode.permission', { defaultValue: 'Permission' }),
        meta: currentModeLabel,
        submenu: {
          title: t('agentMode.permission', { defaultValue: 'Permission' }),
          options: modeOptions,
          onSelect: (key) => void handleSheetModeChange(key),
        },
      },
      ...attachEntries,
    ];

    if (modelSelection.current_model?.id === TOMNI_GATEWAY_PROVIDER_ID) {
      entries.splice(1, 0, {
        key: 'reasoning',
        icon: <Brain theme='outline' size='16' />,
        label: t('settings.router9.reasoningLabel'),
        meta: t(`settings.router9.reasoning.${modelSelection.current_model.reasoning_effort ?? 'auto'}`),
        submenu: {
          title: t('settings.router9.reasoningLabel'),
          options: reasoningOptions,
          onSelect: (key) =>
            void modelSelection.handleSelectReasoning(ROUTER9_REASONING_EFFORTS.find((effort) => effort === key)),
        },
      });
    }

    if (loadedSkills.length > 0) {
      const skillOptions: MobileActionSheetOption[] = loadedSkills.map((name) => ({
        key: name,
        label: `/${name}`,
      }));
      entries.push({
        key: 'skills',
        icon: <MagicHat theme='outline' size='16' />,
        label: t('common.skills', { defaultValue: 'Skills' }),
        variant: 'muted',
        submenu: {
          title: t('common.skills', { defaultValue: 'Skills' }),
          selectable: false,
          options: skillOptions,
          onSelect: (name) => {
            setContent(`/${name} `);
          },
        },
      });
    }

    if (loadedMcpStatuses.length > 0) {
      const mcpOptions: MobileActionSheetOption[] = loadedMcpStatuses.map((item) => ({
        key: item.id,
        label: item.name,
        description:
          item.status === 'loaded'
            ? undefined
            : item.reason
              ? `${t(`conversation.mcp.status.${item.status}` as const)} · ${item.reason}`
              : t(`conversation.mcp.status.${item.status}` as const),
      }));
      entries.push({
        key: 'mcp',
        icon: <Shield theme='outline' size='16' />,
        label: t('conversation.mcp.loaded', { defaultValue: 'Loaded MCP' }),
        variant: 'muted',
        submenu: {
          title: t('conversation.mcp.loaded', { defaultValue: 'Loaded MCP' }),
          selectable: false,
          options: mcpOptions,
          onSelect: () => undefined,
        },
      });
    }

    return entries;
  }, [
    attachEntries,
    currentMode,
    dynamicModes,
    handleSheetModeChange,
    handleSheetModelSelect,
    isMobile,
    loadedMcpStatuses,
    loadedSkills,
    modelSelection,
    setContent,
    t,
  ]);

  useAddEventListener('tomnyagentic.selected.file', setAtPath);
  useAddEventListener('tomnyagentic.selected.file.append', (selectedItems: Array<string | FileOrFolderItem>) => {
    const merged = mergeFileSelectionItems(atPathRef.current, selectedItems);
    if (merged !== atPathRef.current) {
      setAtPath(merged as Array<string | FileOrFolderItem>);
    }
  });

  // Stop conversation handler
  const notifyUserStopRef = useRef<(() => void) | null>(null);
  const handleStop = async (): Promise<void> => {
    // Tell the recovery loop this is a deliberate user cancel so it never tries
    // to silently resume the turn we are about to stop.
    notifyUserStopRef.current?.();
    // Best-effort cancel: swallow rejections so they don't bubble up as
    // unhandled rejections. UI state is still reset via finally.
    try {
      await ipcBridge.conversation.stop.invoke({ conversation_id });
    } catch (error) {
      console.warn('[TomnyAgenticSendBox] stop request failed', error);
        } finally {
      resetState();
      window.dispatchEvent(new CustomEvent('tomni:media-turn', {
        detail: { conversationId: conversation_id, active: false },
      }));
      resetActiveExecution('stop');
    }
  };

  const handleSendQueuedCommandNow = useCallback(
    async (commandId: string): Promise<void> => {
      await sendNow(commandId, handleStop);
    },
    [handleStop, sendNow]
  );

  // Renderer-driven Goal run orchestrator: hard compliance enforcement (status
  // marker gating) + hang recovery (stall watchdog). Active only while Goal Mode
  // is on. Drives the agent through the mandatory pipeline by code and only
  // accepts completion when the agent reports done with tests passing.
  useGoalRunner({
    conversation_id,
    running: isBusy,
        goalModeActive: goalModeActive && executionTarget==='local',
    getResumePayload: () => {
      const mode = getGoalMode(conversation_id);
      if (!mode) return null;
      return { input: `/${mode.variant} ${mode.requirement}`, files: [] };
    },
    onStall: handleStop,
    send: (payload) => executeCommand(payload),
    verify: async () => {
      const cmd = getGoalVerifyCommand(conversation_id);
      if (!cmd) return null;
      Message.info(t('conversation.goalCommand.verifyRunning'));
      const result = await runWorkspaceVerification(workspacePath, cmd);
      return { passed: result.passed, output: result.output };
    },
    onAccept: () => {
      clearGoalMode(conversation_id);
      setGoalModeActive(false);
      Message.success(t('conversation.goalCommand.done'));
    },
    onHalt: (reason) => {
      clearGoalMode(conversation_id);
      setGoalModeActive(false);
      if (reason === 'blocked') {
        Message.warning(t('conversation.goalCommand.blocked'));
      } else {
        Message.warning(t('conversation.goalCommand.maxTurns'));
      }
    },
    onNotice: (kind) => {
      if (kind === 'resume') {
        Message.info(
          t('conversation.goalCommand.autoResumeNotice', { count: 1, max: DEFAULT_GOAL_WATCHDOG_CONFIG.maxResumes })
        );
      } else if (kind === 'verify-fail') {
        Message.warning(t('conversation.goalCommand.verifyFailed'));
      } else {
        Message.info(t('conversation.goalCommand.enforcing'));
      }
    },
  });

  // Silent resume after an unintentional interruption (network/API-key/backend
  // crash): re-send a minimal "continue" turn on the same conversation WITHOUT
  // rendering a user bubble, so the agent picks up where it left off. The
  // backend retains the conversation context, so a short continue instruction is
  // enough. Mirrors executeCommand's request flow but skips the optimistic
  // right-side bubble (the user did not type anything).
    const silentResume = useCallback(async (): Promise<void> => {
    requireLocalExecution(readExecutionTarget(window.localStorage,conversation_id));

    // Allow silent resume without model - pipeline will handle
    const continueInstruction =
      'Hãy tiếp tục công việc đang dở từ chỗ bị gián đoạn. / Continue the unfinished work from where it was interrupted.';
    const modelInput = continueInstruction;
    setWaitingResponse(true);
    try {
      const res = await ipcBridge.conversation.sendMessage.invoke({
        input: modelInput,
        conversation_id,
        files: [],
      });
      setActiveMsgId(res.msg_id);
      emitter.emit('chat.history.refresh');
    } catch (error) {
      setWaitingResponse(false);
      throw error;
    }
  }, [conversation_id, setActiveMsgId, setWaitingResponse]);

  // Silent interruption recovery for ordinary turns. Disabled while Goal Mode is
  // active because useGoalRunner already drives its own stall watchdog and
  // compliance loop — running both would double-resume.
  const { notifyUserStop, recovery, cancelRecovery, retryRecoveryNow } = useTomnyAgenticTurnRecovery({
    conversation_id,
    running: isBusy,
    isHydrated: hasHydratedRunningState,
    resume: () => silentResume(),
    getResumePayload: () => (goalModeActive || executionTarget==='workspace' ? null : { input: '', files: [] }),
  });
    notifyUserStopRef.current = notifyUserStop;
  const targetLocked=()=>!canSwitchExecutionTarget({
    hydrated:hasHydratedRunningState,running:isBusy||cloudSubmitting||cloudJobs.some(j=>j.state==='queued'||j.state==='running'),queued:hasPendingCommands||isQueueInteractionLocked,
    recovering:Boolean(recovery),confirming:Boolean(securityConfirm.dialog),goalActive:goalModeActive,submitting:submissionRef.current,
  });
  const changeExecutionTarget=(target:ChatExecutionTarget)=>{
    if(target===executionTarget||targetLocked())return;
    try{writeExecutionTarget(window.localStorage,conversation_id,target);refreshExecutionTarget(v=>v+1);}
    catch{Message.error(t('common.unknownError'));}
  };
    const targetControl=<ExecutionTargetSwitch value={executionTarget} disabled={targetLocked()} onChange={changeExecutionTarget}/>;

  return (
    <div className='max-w-800px w-full mx-auto flex flex-col mt-auto mb-16px'>
      <CommandQueuePanel
        items={queuedCommands}
        paused={isQueuePaused}
        interactionLocked={isQueueInteractionLocked}
        onPause={pause}
        onResume={resume}
        onInteractionLock={lockInteraction}
        onInteractionUnlock={unlockInteraction}
        onEdit={handleEditQueuedCommand}
        onSendNow={(commandId) => void handleSendQueuedCommandNow(commandId)}
        onReorder={reorder}
        onRemove={remove}
        onClear={clear}
      />
      <ThoughtDisplay thought={thought} running={running} onStop={handleStop} />
      <InterruptionRecoveryBanner recovery={recovery} onCancel={cancelRecovery} onRetryNow={retryRecoveryNow} />

      {goalModeActive && (
        <div className='flex justify-center mb-8px'>
          <Tag
            color='arcoblue'
            bordered
            closable
            icon={<MagicHat theme='outline' size='12' />}
            onClose={() => {
              clearGoalMode(conversation_id);
              setGoalModeActive(false);
              Message.info(t('conversation.goalCommand.modeOff'));
            }}
          >
            {t('conversation.goalCommand.modeBadge')}
          </Tag>
        </div>
      )}

            {executionTarget==='workspace'&&<div className='text-12px text-t-secondary px-8px pb-6px'>
        <div role='status'>{cloudConfigured?t('conversation.executionTarget.pilot',{defaultValue:'Cloud Workspace · Operator-funded text pilot · No paid Compute'}):workspaceUnavailable}</div>
        <Button type='text' size='mini' onClick={()=>void refreshCloud()}>{t('conversation.executionTarget.refresh',{defaultValue:'Refresh Cloud jobs'})}</Button>
        <div className='max-h-240px overflow-auto'>
          {cloudJobs.map(job=><div key={job.id} className='b-1 b-solid b-border-2 rd-8px p-8px my-4px'>
            <div>{job.state} · {job.model||'Tomny'}</div><div className='whitespace-pre-wrap break-words'>{job.prompt}</div>
            {job.result&&<div className='whitespace-pre-wrap break-words mt-8px text-t-primary'>{job.result}</div>}
            {job.state==='queued'&&<Button size='mini' onClick={()=>{Modal.confirm({title:t('conversation.executionTarget.cancel',{defaultValue:'Cancel queued Workspace job?'}),onOk:async()=>{try{await window.electronAPI?.accountSession?.cloudHeadless?.({action:'cancel',conversationId:conversation_id,jobId:job.id});await refreshCloud();}catch{Message.warning(t('conversation.executionTarget.cancelFailed',{defaultValue:'Job already started or could not be cancelled.'}));}}});}}>{t('common.cancel',{defaultValue:'Cancel'})}</Button>}
          </div>)}
        </div>
      </div>}
      {conversation_id && <SecurityNoticeChip conversationId={conversation_id} version={noticeVersion} />}
      <SendBox
                data-testid='tomnyagentic-sendbox'
        beforeSubmit={beforeLocalSubmit}
        executionTargetControl={targetControl}
        onMobilePlusClick={isMobile ? () => setIsMobileSheetOpen(true) : undefined}
        value={content}
        onChange={handleContentChange}
        selectedWorkspaceItems={atPath}
        onSelectedWorkspaceItemsChange={(items) => {
          emitter.emit('tomnyagentic.selected.file', items);
          setAtPath(items);
        }}
        loading={isBusy}
        disabled={false}
        placeholder={t('acp.sendbox.placeholder', {
          backend: agent_name || 'Tomny Agentic',
          defaultValue: `Send message to {{backend}}...`,
        })}
        onStop={handleStop}
        className='z-10'
        onFilesAdded={handleFilesAdded}
        hasPendingAttachments={uploadFile.length > 0 || atPath.length > 0}
        supportedExts={allSupportedExts}
        defaultMultiLine={!isMobile}
        lockMultiLine={!isMobile}
        tools={
          <FileAttachButton
            openFileSelector={openFileSelector}
            onLocalFilesAdded={handleFilesAdded}
            loadedMcpStatuses={loadedMcpStatuses}
          />
        }
        rightTools={
                    <div className='flex items-center gap-6px'>
            <Tooltip content='Plan'>
              <Button type='text' shape='circle' size='small' icon={<Write theme='outline' size='14' />} onClick={() => openDrawer('plan')} aria-label='Plan' data-testid='open-plan-tab' />
            </Tooltip>
            <Tooltip content={t('ide.memory.tabs.save', { defaultValue: 'Notes & Memory' })}>
              <Button
                type='text'
                shape='circle'
                size='small'
                icon={<Write theme='outline' size='14' fill='currentColor' />}
                onClick={() => openDrawer('save')}
                aria-label={t('ide.memory.tabs.save', { defaultValue: 'Notes & Memory' })}
              />
            </Tooltip>
            <Tooltip content={t('ide.memory.tabs.context', { defaultValue: 'Context Inspector' })}>
              <Button
                type='text'
                shape='circle'
                size='small'
                icon={<Brain theme='outline' size='14' fill='currentColor' />}
                onClick={() => openDrawer('context')}
                aria-label={t('ide.memory.tabs.context', { defaultValue: 'Context Inspector' })}
              />
            </Tooltip>
            <Tooltip content={t('ide.memory.tabs.secret', { defaultValue: 'Repository Secrets' })}>
              <Button
                type='text'
                shape='circle'
                size='small'
                icon={<Lock theme='outline' size='14' fill='currentColor' />}
                onClick={() => openDrawer('secret')}
                aria-label={t('ide.memory.tabs.secret', { defaultValue: 'Repository Secrets' })}
              />
            </Tooltip>
            <ContextUsageIndicator tokenUsage={tokenUsage} context_limit={contextLimit} size={22} />
            <AgentModeSelector
              backend='tomnyagentic'
              conversation_id={conversation_id}
              compact
              initialMode={session_mode}
              dynamicModes={dynamicModes}
              compactLeadingIcon={<Shield theme='outline' size='14' fill={iconColors.secondary} />}
              modeLabelFormatter={(mode) => t(`agentMode.${mode.value}`, { defaultValue: mode.label })}
              compactLabelPrefix={t('agentMode.permission')}
              hideCompactLabelPrefixOnMobile
              onModeChanged={propagateMode}
            />
          </div>
        }
        prefix={
          <>
            {uploadFile.length > 0 && (
              <HorizontalFileList>
                {uploadFile.map((path) => (
                  <FilePreview
                    key={path}
                    data-testid={`tomnyagentic-file-tag-${uploadFile.indexOf(path)}`}
                    path={path}
                    onRemove={() => setUploadFile(uploadFile.filter((v) => v !== path))}
                  />
                ))}
              </HorizontalFileList>
            )}
            {atPath.some((item) => (typeof item === 'string' ? false : !item.isFile)) && (
              <div className='flex flex-wrap items-center gap-8px mb-8px'>
                {atPath.map((item) => {
                  if (typeof item === 'string') return null;
                  if (!item.isFile) {
                    const folderIndex = atPath.filter((v) => typeof v !== 'string' && !v.isFile).indexOf(item);
                    return (
                      <Tag
                        key={item.path}
                        data-testid={`tomnyagentic-folder-tag-${folderIndex}`}
                        color='blue'
                        closable
                        onClose={() => {
                          const newAtPath = atPath.filter((v) => (typeof v === 'string' ? true : v.path !== item.path));
                          emitter.emit('tomnyagentic.selected.file', newAtPath);
                          setAtPath(newAtPath);
                        }}
                      >
                        {item.name}
                      </Tag>
                    );
                  }
                  return null;
                })}
              </div>
            )}
          </>
        }
        onSend={onSendHandler}
        slash_commands={slash_commands}
        onSlashBuiltinCommand={onSlashBuiltinCommand}
        enableGoal
        allowSendWhileLoading
      />
      {isMobile && (
        <>
          <MobileActionSheet
            open={isMobileSheetOpen}
            onClose={() => setIsMobileSheetOpen(false)}
            title={t('common.more', { defaultValue: 'More' })}
            entries={sheetEntries}
          />
          {attachHiddenInput}
        </>
      )}

      {securityConfirm.dialog}
      <AgentSessionDrawer
        visible={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        initialTab={drawerTab}
        conversationId={conversation_id}
        conversationType='tomnyagentic'
        repository={workspacePath}
      />
    </div>
  );
};

export default TomnyAgenticSendBox;
