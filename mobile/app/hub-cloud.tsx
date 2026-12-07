import { useEffect, useRef, useState } from 'react';
import Constants from 'expo-constants';
import { Alert, AppState, Button, Linking, Platform, ScrollView, TextInput, View, StyleSheet } from 'react-native';
import { ThemedText } from '../src/components/ui/ThemedText';
import { useThemeColor } from '../src/hooks/useThemeColor';
import { hubLogin, hubDevices, hubServices, revokeHubDevice, readLocalHubDevice, enrollLocalHubDevice, clearLocalHubDevice, heartbeatHubDevice, hubReleaseCatalog, hubStoreCatalog, hubCloudJobs, hubCloudModels, hubSubmitJob, hubWorkflows, hubWorkflowDetail, hubCreateWorkflow, hubCancelWorkflow, type HubWorkflow, type HubWorkflowStep, type HubContextRef, hubNotices, hubReadNotices, hubRecords, hubSaveRecord, hubPushStatus, hubDisablePush, hubObjects, hubDeleteObject, hubGithubConnector, hubGithubRepos, hubGithubDisconnect, hubWebCenter, type HubObject, type HubGithubConnector, type HubGithubRepo, hubSnapshot, hubAssignments, hubAssignDesktop, hubCancelAssignment, type DeviceAssignment, hubSchedules, hubCreateSchedule, hubDeleteSchedule, type CloudRecordKind, type CloudSchedule, type CloudJob, type CloudNotice, type CloudNote, type HubRelease, type HubCatalogItem, type LocalHubDevice, type HubDevice, type HubServices } from '../src/services/hubCloud';
import {hubHeadlessStatus,hubNewHeadlessIdentity,hubReadPendingHeadless,hubSubmitPersistentHeadless,hubRestoreSession,hubSignOut,hubSessionNeedsRefresh,type HubSession,type PendingHeadless} from '../src/services/hubCloud';
import {registerIosPush} from '../src/services/hubPush';
import {downloadPersistentHubFile,readPendingDownload,discardPendingDownload,pickHubFile,uploadHubFile,readPendingUpload,cleanupOrphanUpload,type PickedHubFile} from '../src/services/hubFiles';
import {createDraftAutosave} from '../src/services/hubDraftAutosave';
import {protectUploadStaging} from '../src/services/hubBackupPolicy';
import {OfflineQueueCard} from '../src/components/OfflineQueueCard';
import {hubOfflineScope,hubOfflineOwner,AndroidEnrollmentUnavailable,type MobileDevicePlatform} from '../src/services/hubCloud';
import {readOfflineSnapshot,readOfflineSection,saveOfflineSection,type OfflineSection} from '../src/services/hubOfflineCache';
import {hubPrefetchTasks,prefetchOffline} from '../src/services/hubPrefetch';
import {applyJobEvent,connectHubJobStream,startJobLiveUpdates,type LiveMode} from '../src/services/hubJobStream';
import {prepareAction,readPendingActions,submitPreparedAction,saveHeadlessDraft,readHeadlessDraft,clearHeadlessDraft,ScheduleReviewRequired,QueueRetryBlocked,acknowledgeScheduleReview,updatePendingAction,cancelPendingAction,type PendingAction,type OfflineAction} from '../src/services/hubOutbox';
import {randomUUID} from 'expo-crypto';
import {hubWithSession,hubIsConnectionError,HubSessionExpired} from '../src/services/hubCloud';
import NetInfo from '@react-native-community/netinfo';
import {useLocalSearchParams} from 'expo-router';
import {parseHubSection,canOpenHubNotice,type HubSection} from '../src/services/hubDeepLink';
export default function HubCloud() {
  const [email,setEmail]=useState('');
  const [password,setPassword]=useState('');
    const [session,setSession]=useState('');
    const [offline,setOffline]=useState(false);
  const scopeRef=useRef('');
  const [pendingActions,setPendingActions]=useState<PendingAction[]>([]);
  const [localScope,setLocalScope]=useState('');
  const platform:MobileDevicePlatform|null=Platform.OS==='ios'||Platform.OS==='android'?Platform.OS:null;
  const [savedUpload,setSavedUpload]=useState<string|null>(null);
  const [pickedFile,setPickedFile]=useState<PickedHubFile|null>(null);
    const [draftSaved,setDraftSaved]=useState(false);
  const [draftSaving,setDraftSaving]=useState(false);
  const [draftError,setDraftError]=useState(false);
  const draftWriter=useRef(createDraftAutosave(saveHeadlessDraft));
  const draftVersion=useRef(0);
  const [savedDownload,setSavedDownload]=useState<HubObject|null>(null);
  const [downloadBytes,setDownloadBytes]=useState(0);
  const [foreground,setForeground]=useState(AppState.currentState==='active');
  const [liveMode,setLiveMode]=useState<LiveMode>('polling');
  const [prefetchStatus,setPrefetchStatus]=useState('');
  const {inbox,section}=useLocalSearchParams<{inbox?:string;section?:string}>();
  const destination=parseHubSection(section);
  const linkKey=(typeof inbox==='string'?inbox:typeof section==='string'?'link':'')+':'+destination;
  const anchors=useRef<Partial<Record<HubSection,number>>>({});
    const openedInbox=useRef<string|null>(null);
  const scrolledInbox=useRef<string|null>(null);
  const scroll=useRef<ScrollView>(null);
    const [devices,setDevices]=useState<HubDevice[]>([]);
  const [local,setLocal]=useState<LocalHubDevice|null>(null);
    const [services,setServices]=useState<HubServices|null>(null);
  const [releases,setReleases]=useState<HubRelease[]>([]);
  const [catalog,setCatalog]=useState<HubCatalogItem[]>([]);
  const [catalogLoaded,setCatalogLoaded]=useState(false);
  const [releasesLoaded,setReleasesLoaded]=useState(false);
    const [jobs,setJobs]=useState<CloudJob[]>([]);
  const [notices,setNotices]=useState<CloudNotice[]>([]);
  const [notes,setNotes]=useState<CloudNote[]>([]);
  const [models,setModels]=useState<{id:string}[]>([]);
    const [prompt,setPrompt]=useState('');
  const [headless,setHeadless]=useState(false);
  const [pendingHeadless,setPendingHeadless]=useState<PendingHeadless|null>(null);
  const [headlessConversation,setHeadlessConversation]=useState<string|undefined>();
  const [context,setContext]=useState<HubContextRef[]>([]);
  const [workflows,setWorkflows]=useState<HubWorkflow[]>([]);
  const [workflowDetails,setWorkflowDetails]=useState<Record<string,HubWorkflowStep[]>>({});
  const [workflowEnabled,setWorkflowEnabled]=useState(false);
  const [workflowTitle,setWorkflowTitle]=useState('');
  const [workflowPrompts,setWorkflowPrompts]=useState(['','','']);
  const [minutes,setMinutes]=useState('10');
    const [note,setNote]=useState('');
    const [recordKind,setRecordKind]=useState<CloudRecordKind>('note');
  const recordKindRef=useRef(recordKind);recordKindRef.current=recordKind;
  const [autoSync,setAutoSync]=useState(false);
  const [targetDevice,setTargetDevice]=useState('');
  const [assignmentTitle,setAssignmentTitle]=useState('');
  const [assignments,setAssignments]=useState<DeviceAssignment[]>([]);
  const [scheduleMessage,setScheduleMessage]=useState('');
  const [schedules,setSchedules]=useState<CloudSchedule[]>([]);
    const [objects,setObjects]=useState<HubObject[]>([]);
  const [github,setGithub]=useState<HubGithubConnector|null>(null);
  const [repos,setRepos]=useState<HubGithubRepo[]>([]);
    const [pushStatus,setPushStatus]=useState<{available:boolean;enabled:boolean}|null>(null);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
    const actionLock=useRef(false);
  const authSession=useRef<HubSession|null>(null);
  const surface=useThemeColor({},'surface'),text=useThemeColor({},'text');
  const field=[styles.field,{backgroundColor:surface,color:text}];
      async function load(access:string) {
    const result=await Promise.all([hubDevices(access),hubServices(),hubReadPendingHeadless(access),hubOfflineScope(access)]);
    const scope=result[3];
    if(scopeRef.current&&scopeRef.current!==scope)clearAccount();
    await loadLocal(scope);
    let saved:LocalHubDevice|null=null;
    if(platform){
      saved=await readLocalHubDevice(access,platform);
      if(saved&&!result[0].some(d=>d.id===saved!.id&&d.platform===platform)){await clearLocalHubDevice(access,platform);saved=null;}
    }
    const push=saved&&platform==='ios'?await hubPushStatus(access,saved.id).catch(()=>null):null;
    setPushStatus(push);setLocal(saved);setDevices(result[0]);setServices(result[1]);setPendingHeadless(result[2]);
    if(result[2])setHeadlessConversation(result[2].identity.conversationId);
  }
  async function loadLocal(scope:string){
    await draftWriter.current.flush(scope).catch(()=>{});
    const [items,draft,upload,download]=await Promise.all([readPendingActions(scope),readHeadlessDraft(scope),readPendingUpload(scope),readPendingDownload(scope)]);
    const snapshot=await readOfflineSnapshot(scope);
    scopeRef.current=scope;setLocalScope(scope);setPendingActions(items);setSavedUpload(upload?.name??null);setSavedDownload(download);setDraftSaved(draft!==null);
    setPrompt(draft??'');
    if(snapshot.devices)setDevices(snapshot.devices as HubDevice[]);
    if(snapshot.services)setServices(snapshot.services as HubServices);
    if(snapshot.jobs)setJobs(snapshot.jobs as CloudJob[]);
    if(snapshot.notices)setNotices(snapshot.notices as CloudNotice[]);
    if(snapshot.models)setModels(snapshot.models as {id:string}[]);
    if(snapshot.headless!==undefined)setHeadless(snapshot.headless===true);
    if(snapshot.workflows)setWorkflows(snapshot.workflows as HubWorkflow[]);
    if(snapshot.workflowEnabled!==undefined)setWorkflowEnabled(snapshot.workflowEnabled===true);
    if(snapshot.schedules)setSchedules(snapshot.schedules as CloudSchedule[]);
    if(snapshot.assignments)setAssignments(snapshot.assignments as DeviceAssignment[]);
    if(snapshot.objects)setObjects(snapshot.objects as HubObject[]);
    if(snapshot.catalog){setCatalog(snapshot.catalog as HubCatalogItem[]);setCatalogLoaded(true);}
    if(snapshot.releases){setReleases(snapshot.releases as HubRelease[]);setReleasesLoaded(true);}
        if(snapshot.notes){setNotes(snapshot.notes as CloudNote[]);setRecordKind('note');}
    if(typeof snapshot.headlessConversation==='string')setHeadlessConversation(snapshot.headlessConversation);
    if(Platform.OS==='ios')await protectUploadStaging().catch(()=>{setError('Update the native iOS app to protect staged uploads from backup.');});
    if(Platform.OS!=='web'&&!upload)await cleanupOrphanUpload(scope).catch(()=>{});
  }
  useEffect(()=>{
    if(!session||!local)return;
    let active=true;
    const beat=async()=>{
      if(AppState.currentState!=='active')return;
      try{await heartbeatHubDevice(local);if(active){const list=await hubDevices(session);if(active)setDevices(list);}}
      catch{/* refresh or re-login to resolve revoked/expired credentials */}
    };
    void beat();
    const timer=setInterval(()=>void beat(),45000);
    const sub=AppState.addEventListener('change',state=>{if(state==='active')void beat();});
    return()=>{active=false;clearInterval(timer);sub.remove();};
  },[session,local?.id,local?.credential]);
    useEffect(()=>{
        if(!session||!autoSync||busy)return;
    let active=true,inFlight=false,version:string|undefined;
    const refresh=async()=>{
      if(inFlight||AppState.currentState!=='active')return;
      inFlight=true;
      try{const data=await hubSnapshot(session,recordKind,version);if(active){version=data.version;if(!data.unchanged&&data.items)setNotes(data.items);}}
      catch{/* keep last known view; manual refresh remains available */}finally{inFlight=false;}
    };
    void refresh();const timer=setInterval(()=>void refresh(),30000);
    const sub=AppState.addEventListener('change',state=>{if(state==='active')void refresh();});
    return()=>{active=false;clearInterval(timer);sub.remove();};
    },[session,recordKind,autoSync,busy]);
      // Persist known, bounded display data after successful online authentication.
  useEffect(()=>{
    if(!session||!localScope||offline||busy)return;
    const snapshot:Partial<Record<OfflineSection,unknown>>={
      devices:devices.map(({id,name,platform,status,lastSeenAt})=>({id,name,platform,status,lastSeenAt,endpoint:null})),
      services:services?{store:services.store,distribution:services.distribution,managedEndpoints:services.managedEndpoints,managedCompute:services.managedCompute}:null,
      jobs:jobs.map(({id,kind,prompt,state,dueAt,result})=>({id,kind,prompt,state,dueAt,result})),
      notices:notices.map(({id,message,created_at,read_at})=>({id,message,created_at,read_at})),
      models:models.map(({id})=>({id})),headless,
      workflows:workflows.map(({id,title,state,model})=>({id,title,state,model})),workflowEnabled,
      schedules:schedules.map(({id,message,interval_minutes,next_at,enabled})=>({id,message,interval_minutes,next_at,enabled})),
      assignments:assignments.map(({id,title,device_id,state,result})=>({id,title,device_id,state,result})),
      objects:objects.map(({id,name,size,state,sha256})=>({id,name,size,state,sha256})),
      ...(catalogLoaded?{catalog:catalog.map(({package_id,version,artifact_digest})=>({package_id,version,artifact_digest}))}:{}),
      ...(releasesLoaded?{releases:releases.map(({id,name,version,channel,platform,url})=>({id,name,version,channel,platform,url}))}:{}),
      ...(recordKind==='note'?{notes:notes.map(({id,kind,revision,content})=>({id,kind,revision,content}))}:{}),
      ...(headlessConversation?{headlessConversation}:{})
    };
    for(const [section,value] of Object.entries(snapshot))void saveOfflineSection(localScope,section as OfflineSection,value).catch(()=>{});
  },[session,localScope,offline,busy,devices,services,jobs,notices,models,headless,workflows,workflowEnabled,schedules,assignments,objects,catalog,catalogLoaded,releases,releasesLoaded,notes,recordKind,headlessConversation]);
    useEffect(()=>{
    const sub=AppState.addEventListener('change',state=>setForeground(state==='active'));
    return()=>sub.remove();
  },[]);
  // Prefetch bounded display data on login/reconnect/foreground and every five minutes.
  useEffect(()=>{
    if(!session||!localScope||offline||!foreground)return;
    let disposed=false,running=false;
    const scope=localScope,token=session;
    const active=()=>!disposed&&scopeRef.current===scope&&authSession.current?.accessToken===token&&!actionLock.current;
    const refresh=async()=>{
      if(running||!active())return;
      running=true;setPrefetchStatus('Preparing offline data…');
      try{
        const summary=await prefetchOffline(scope,hubPrefetchTasks(token),{active,onSection:(section,value)=>{
          if(!active())return;
          switch(section){
            case 'jobs':setJobs(value as CloudJob[]);break;
            case 'notices':setNotices(value as CloudNotice[]);break;
            case 'models':setModels(value as {id:string}[]);break;
            case 'headless':setHeadless(value===true);break;
            case 'workflows':setWorkflows(value as HubWorkflow[]);break;
            case 'workflowEnabled':setWorkflowEnabled(value===true);break;
            case 'schedules':setSchedules(value as CloudSchedule[]);break;
            case 'assignments':setAssignments(value as DeviceAssignment[]);break;
            case 'objects':setObjects(value as HubObject[]);break;
            case 'catalog':setCatalog(value as HubCatalogItem[]);setCatalogLoaded(true);break;
            case 'releases':setReleases(value as HubRelease[]);setReleasesLoaded(true);break;
            case 'notes':case 'memory':case 'knowledge':if(recordKindRef.current===(section==='notes'?'note':section))setNotes(value as CloudNote[]);break;
          }
        }});
        if(active())setPrefetchStatus('Offline data: '+summary.completed.length+' sections refreshed'+(summary.failed.length?' · '+summary.failed.length+' unavailable':''));
      }finally{running=false;}
    };
    void refresh();const timer=setInterval(()=>void refresh(),300000);
    return()=>{disposed=true;clearInterval(timer);};
  },[session,localScope,offline,foreground]);
  // SSE is conversation-scoped; the low-frequency authoritative poll also covers other jobs.
  useEffect(()=>{
    if(!session||!localScope||offline||!foreground){setLiveMode('polling');return;}
    let disposed=false;
    const scope=localScope,token=session;
    const active=()=>!disposed&&scopeRef.current===scope&&authSession.current?.accessToken===token;
    const live=startJobLiveUpdates({
      conversationId:headlessConversation,
      connect:(id,cursor,signal)=>connectHubJobStream(token,id,cursor,signal),
      poll:async()=>{
        if(!active()||actionLock.current)return;
        const [j,n]=await Promise.all([hubCloudJobs(token),hubNotices(token)]);
        if(active()&&!actionLock.current){setJobs(j);setNotices(n);}
      },
      onEvent:event=>{if(active())setJobs(old=>applyJobEvent(old,event));},
      onMode:mode=>{if(active())setLiveMode(mode);},
      onAuth:()=>{if(active())void action(()=>restore(true),false);}
    });
    return()=>{disposed=true;live.stop();};
  },[session,localScope,offline,foreground,headlessConversation]);
  function access(){
    if(!authSession.current)throw new HubSessionExpired();
    return authSession.current.accessToken;
  }
  function updateSession(next:HubSession|null){
    if(!next){clearAccount();return;}
    authSession.current=next;setSession(next.accessToken);
  }
  async function action(fn:()=>Promise<void>,check=true,retrySafe=false) {
    if(actionLock.current)return;actionLock.current=true;setBusy(true);setError('');
    try{
      if(check){if(!authSession.current||offline)throw new HubSessionExpired();await hubWithSession(authSession.current,hubRestoreSession,updateSession,()=>fn(),retrySafe);}
      else await fn();
      if(check)setOffline(false);
    }catch(e){
      if(hubIsConnectionError(e)){setOffline(true);setError('Connection interrupted. Saved Cloud requests can be retried with the same ID.');}
      else if(e instanceof HubSessionExpired)setError('Session expired. Please sign in again.');
      else if(e instanceof ScheduleReviewRequired||e instanceof QueueRetryBlocked||e instanceof AndroidEnrollmentUnavailable)setError(e.message);
      else if(e instanceof Error&&e.message==='Session restored; retry the action explicitly.')setError(e.message);
      else setError('Hub Cloud request failed. Check configuration, connection, secure storage and account session.');
    }finally{actionLock.current=false;setBusy(false);}
  }
    function clearAccount(){
        authSession.current=null;scopeRef.current='';openedInbox.current=null;scrolledInbox.current=null;draftVersion.current++;setLocalScope('');setPrefetchStatus('');setLiveMode('polling');setDownloadBytes(0);setPendingActions([]);setSavedUpload(null);setSavedDownload(null);setPickedFile(null);setDraftSaved(false);setDraftSaving(false);setDraftError(false);
    anchors.current={};setSession('');setLocal(null);setDevices([]);setServices(null);setCatalog([]);setReleases([]);setCatalogLoaded(false);setReleasesLoaded(false);setJobs([]);setNotices([]);setNotes([]);setModels([]);setPrompt('');setHeadless(false);setPendingHeadless(null);setHeadlessConversation(undefined);setNote('');setRecordKind('note');setAutoSync(false);setContext([]);setWorkflows([]);setWorkflowDetails({});setWorkflowEnabled(false);setWorkflowTitle('');setWorkflowPrompts(['','','']);setPushStatus(null);setObjects([]);setGithub(null);setRepos([]);setAssignments([]);setTargetDevice('');setAssignmentTitle('');setSchedules([]);setScheduleMessage('');setMinutes('10');setPassword('');
  }
    async function restore(force=false){
    const previous=authSession.current;
    if(previous&&!force&&!hubSessionNeedsRefresh(previous))return;
    if(!previous&&!scopeRef.current){
      const scope=await hubOfflineOwner();
      if(scope){await loadLocal(scope);setOffline(true);}
    }
    const network=await NetInfo.fetch();
    if(network.isConnected===false||network.isInternetReachable===false){setOffline(true);return;}
    const restored=await hubRestoreSession();
    if(!restored){clearAccount();return;}
    if(!previous)await load(restored.accessToken);
    updateSession(restored);setOffline(false);
  }
  useEffect(()=>{
        const refresh=()=>{if(AppState.currentState==='active')void action(()=>restore(),false);};
    refresh();
    const timer=setInterval(()=>{if((!authSession.current&&scopeRef.current)||(authSession.current&&hubSessionNeedsRefresh(authSession.current)))refresh();},30000);
    const sub=AppState.addEventListener('change',state=>{if(state==='active')refresh();});
    let wasOffline=false;
    const unsubscribe=NetInfo.addEventListener(state=>{
      const disconnected=state.isConnected===false||state.isInternetReachable===false;
            setOffline(disconnected);
      if(disconnected)openedInbox.current=null;
      if(wasOffline&&!disconnected)refresh();
      wasOffline=disconnected;
    });
    return()=>{clearInterval(timer);sub.remove();unsubscribe();};
  },[]);
    async function refreshInbox(){
        const [j,n]=await Promise.all([hubCloudJobs(access()),hubNotices(access())]);
    setJobs(j);setNotices(n);
  }
    function scrollToDestination(){
    if(!canOpenHubNotice(session,localScope,offline,false,!!(inbox||section))||scrolledInbox.current===linkKey)return;
    const y=anchors.current[destination];
    if(y===undefined)return;
    scrolledInbox.current=linkKey;scroll.current?.scrollTo({y,animated:true});
  }
  function rememberSection(name:HubSection,y:number){anchors.current[name]=y;if(name===destination)scrollToDestination();}
  useEffect(()=>{scrollToDestination();},[session,localScope,offline,linkKey]);
  useEffect(()=>{
    if(!canOpenHubNotice(session,localScope,offline,busy,!!(inbox||section))||openedInbox.current===linkKey)return;
    openedInbox.current=linkKey;
    void action(async()=>{
      switch(destination){
        case 'workflows':{const w=await hubWorkflows(access());setWorkflows(w.items);setWorkflowEnabled(w.enabled);break;}
        case 'reminders':setSchedules(await hubSchedules(access()));break;
        case 'assignments':setAssignments(await hubAssignments(access()));break;
        case 'files':setObjects(await hubObjects(access()));break;
        case 'queue':setPendingActions(await readPendingActions(scopeRef.current));break;
        default:await refreshInbox();
      }
    },true,true);
  },[session,localScope,busy,linkKey,offline]);
  useEffect(()=>{
    if(Platform.OS!=='ios'||!session||!local||!pushStatus?.enabled)return;
    let disposed=false,sub:{remove():void}|undefined;
    void import('expo-notifications').then(n=>{
      if(disposed)return;
      sub=n.addPushTokenListener(()=>{
        if(disposed)return;
        const projectId=Constants.easConfig?.projectId||Constants.expoConfig?.extra?.eas?.projectId;
        void action(async()=>setPushStatus(await registerIosPush(access(),local.id,projectId,undefined,true)));
      });
    }).catch(()=>{});
    return()=>{disposed=true;sub?.remove();};
  },[session,local?.id,pushStatus?.enabled]);
    async function finishSaved(p:PendingAction){
        try{await submitPreparedAction(scopeRef.current,access(),p.requestId);}finally{setPendingActions(await readPendingActions(scopeRef.current));}
    switch(p.action.kind){
      case 'headless':setHeadlessConversation(p.action.conversationId);setJobs(await hubCloudJobs(access()));break;
      case 'text':case 'reminder':setJobs(await hubCloudJobs(access()));break;
      case 'workflow':setWorkflows((await hubWorkflows(access())).items);break;
      case 'assignment':setAssignments(await hubAssignments(access()));break;
      case 'schedule':setSchedules(await hubSchedules(access()));break;
    }
  }
  async function queueAction(value:OfflineAction){
        if(!scopeRef.current)throw Error('Sign in first');
    const p=await prepareAction(scopeRef.current,value,randomUUID());
    setPendingActions(await readPendingActions(scopeRef.current));
    if(value.kind==='text'||value.kind==='reminder'||value.kind==='headless'){setPrompt('');setContext([]);await clearDraftAfterSubmit();}
    if(value.kind==='workflow'){setWorkflowTitle('');setWorkflowPrompts(['','','']);}
        if(value.kind==='assignment')setAssignmentTitle('');
    if(value.kind==='schedule')setScheduleMessage('');
        if(!offline&&authSession.current)await hubWithSession(authSession.current,hubRestoreSession,updateSession,()=>finishSaved(p));
  }
    function changeDraft(value:string){
    setPrompt(value);
    const scope=scopeRef.current,version=++draftVersion.current;
    setDraftSaving(true);setDraftError(false);
    void draftWriter.current.save(scope,value).then(()=>{
      if(scopeRef.current===scope&&version===draftVersion.current){setDraftSaved(!!value.trim());setDraftSaving(false);}
    },()=>{
      if(scopeRef.current===scope&&version===draftVersion.current){setDraftSaving(false);setDraftSaved(false);setDraftError(true);}
    });
  }
  async function clearDraftAfterSubmit(){
    draftVersion.current++;
    await draftWriter.current.flush(scopeRef.current).catch(()=>{});
    await clearHeadlessDraft(scopeRef.current);
    setDraftSaved(false);setDraftSaving(false);setDraftError(false);
  }
  async function sendPickedFile(){
    if(!pickedFile&&!savedUpload)return;
    try{await uploadHubFile(scopeRef.current,access(),pickedFile??undefined);setPickedFile(null);}
    finally{const pending=await readPendingUpload(scopeRef.current);setSavedUpload(pending?.name??null);}
    setObjects(await hubObjects(access()));
  }
  async function downloadFile(object:HubObject){
    try{await downloadPersistentHubFile(scopeRef.current,access(),object,undefined,setDownloadBytes);setDownloadBytes(0);}
    finally{setSavedDownload(await readPendingDownload(scopeRef.current));}
  }
  function open(url:string|null|undefined) {
    if(url && /^https:\/\//i.test(url)) void Linking.openURL(url).catch(()=>setError('Unable to open service.'));
  }
  return <ScrollView ref={scroll} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
    <ThemedText type="title">Hub Cloud</ThemedText>
        <ThemedText type="caption">Manage your account and connected devices. Managed endpoints and compute require a deployed service.</ThemedText>
    {offline&&<ThemedText accessibilityRole="alert">Offline / connection unavailable. Reconnect to refresh or retry the saved request.</ThemedText>}
    {!!prefetchStatus&&<ThemedText type="caption">{prefetchStatus}</ThemedText>}
    {!!inbox&&<ThemedText type="caption">Opened from a Cloud notification. Sign in if needed, then refresh the inbox.</ThemedText>}
    {!localScope?<><TextInput style={field} value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" placeholder="Email" placeholderTextColor="#888"/>
    <TextInput style={field} value={password} onChangeText={setPassword} secureTextEntry placeholder="Password" placeholderTextColor="#888"/>
        <Button title="Sign in" disabled={busy||!email.trim()||!password} onPress={()=>void action(async()=>{const next=await hubLogin(email.trim(),password);setPassword('');await load(next.accessToken);authSession.current=next;setSession(next.accessToken);},false)}/>
        <Button title="Restore saved session" disabled={busy} onPress={()=>void action(()=>restore(),false)}/></>:<>
        <Button title={session?'Refresh':'Reconnect Cloud'} disabled={busy} onPress={()=>void action(async()=>{if(!authSession.current||offline)await restore();else await load(access());},false)}/>
    {!session&&<ThemedText type="caption">Local offline view of the last authenticated account. Cloud operations require reconnection; cached information may be stale.</ThemedText>}
        <ThemedText type="subtitle">Devices</ThemedText>
            {platform&&!local&&<Button title={platform==='android'?'Register this Android':'Register this iPhone'} disabled={busy||offline||!session} onPress={()=>void action(async()=>{const enrolled=await enrollLocalHubDevice(access(),platform);setLocal(enrolled);await heartbeatHubDevice(enrolled);await load(access());})}/>}
        {!!local&&<ThemedText type="caption">This mobile device is registered. Online status refreshes while this screen is active.</ThemedText>}
    {devices.length===0&&<ThemedText>No enrolled devices.</ThemedText>}
                {devices.map(d=><View key={d.id} style={[styles.field,{backgroundColor:surface,gap:8}]}><ThemedText type="subtitle">{d.name}</ThemedText><ThemedText>{d.platform} · {d.status}</ThemedText><Button title="Revoke device" color="#b42318" disabled={busy} onPress={()=>Alert.alert('Revoke device?','The device will lose its Hub Cloud credential.',[{text:'Cancel',style:'cancel'},{text:'Revoke',style:'destructive',onPress:()=>void action(async()=>{await revokeHubDevice(access(),d.id);if(local?.id===d.id){if(platform)await clearLocalHubDevice(access(),platform);setLocal(null);}await load(access());})}])}/></View>)}
    <ThemedText type="subtitle">Services</ThemedText>
    <Button title="Store" disabled={!services?.store} onPress={()=>open(services?.store)}/>
        <Button title="Distribution" disabled={!services?.distribution} onPress={()=>open(services?.distribution)}/>
        <Button title="Browse published packages" disabled={busy} onPress={()=>void action(async()=>{setCatalog(await hubStoreCatalog(access()));setCatalogLoaded(true);})}/>
    {catalogLoaded&&catalog.length===0&&<ThemedText>No published packages.</ThemedText>}
    {catalog.slice(0,100).map(item=><View key={item.package_id+'@'+item.version} style={field}><ThemedText>{item.package_id}</ThemedText><ThemedText type="caption">Version {item.version}</ThemedText></View>)}
    <Button title="Check iOS releases" disabled={busy} onPress={()=>void action(async()=>{setReleases(await hubReleaseCatalog());setReleasesLoaded(true);})}/>
    {releasesLoaded&&releases.length===0&&<ThemedText>No iOS releases published.</ThemedText>}
    {releases.map(item=><View key={item.id} style={field}><ThemedText>{item.name} {item.version} · {item.channel}</ThemedText><Button title="Open official store" onPress={()=>{try{const u=new URL(item.url);if(u.protocol==='https:'&&!u.username&&!u.password&&['apps.apple.com','testflight.apple.com'].includes(u.hostname))open(item.url);}catch{setError('Invalid release link.');}}}/></View>)}
                    <View onLayout={e=>rememberSection('jobs',e.nativeEvent.layout.y)}><ThemedText type="subtitle">Cloud jobs &amp; notifications</ThemedText><ThemedText type="caption">{offline?'Offline':liveMode==='live'?'Live updates (SSE)':liveMode==='connecting'?'Connecting live updates…':'Polling updates'}</ThemedText></View>
    <ThemedText type="caption">Works without Desktop when the Cloud worker is deployed. Notifications appear here; iOS push is optional.</ThemedText>
        <Button title="Refresh jobs and models" disabled={busy} onPress={()=>void action(async()=>{const [j,m,n,h]=await Promise.all([hubCloudJobs(access()),hubCloudModels(access()),hubNotices(access()),hubHeadlessStatus(access())]);setJobs(j);setModels(m);setNotices(n);setHeadless(h);})}/>
                                <View onLayout={e=>rememberSection('queue',e.nativeEvent.layout.y)}><ThemedText type="subtitle">Offline queue</ThemedText>{pendingActions.length===0&&!pendingHeadless&&<ThemedText type="caption">No pending actions.</ThemedText>}
                {pendingActions.map(p=><OfflineQueueCard key={p.requestId} pending={p} busy={busy} offline={offline||!session} onUpdate={value=>void action(async()=>{await updatePendingAction(scopeRef.current,p.requestId,value);setPendingActions(await readPendingActions(scopeRef.current));},false)} onCancel={()=>void action(async()=>{await cancelPendingAction(scopeRef.current,p.requestId);setPendingActions(await readPendingActions(scopeRef.current));},false)} onRetry={()=>void action(()=>finishSaved(p))}/>)}
    </View>
        <TextInput style={field} value={prompt} onChangeText={changeDraft} editable={!busy} multiline maxLength={4000} placeholder="Task or reminder" placeholderTextColor="#888"/>
        {draftSaving?<ThemedText type="caption">Saving draft…</ThemedText>:draftError?<ThemedText accessibilityRole="alert">Draft not saved. Edit again to retry secure storage.</ThemedText>:draftSaved?<ThemedText type="caption">Draft automatically saved on this device; nothing was sent.</ThemedText>:null}
    <TextInput style={field} value={minutes} onChangeText={setMinutes} keyboardType="number-pad" placeholder="Minutes until reminder" placeholderTextColor="#888"/>
                                <Button title="Schedule reminder" disabled={busy||!prompt.trim()||!/^\d+$/.test(minutes)||Number(minutes)>43200} onPress={()=>Alert.alert('Save reminder to Cloud?','It will appear in the Cloud notification inbox.',[{text:'Cancel',style:'cancel'},{text:'Save',onPress:()=>void action(async()=>{await queueAction({kind:'reminder',prompt,dueAt:new Date(Date.now()+Number(minutes)*60000).toISOString()});},false)}])}/>
                                <Button title={models.length||offline||!session?'Queue AI text task':'AI text pilot unavailable'} disabled={busy||!prompt.trim()||(!models.length&&!offline&&!!session)} onPress={()=>Alert.alert('Send text to AI provider?','Send '+context.length+' selected records with the prompt. Copies remain in job history. Do not include secrets.',[{text:'Cancel',style:'cancel'},{text:'Submit',onPress:()=>void action(async()=>{await queueAction({kind:'text',prompt,context});},false)}])}/>
                                                                <Button title={pendingHeadless?'Retry same Cloud request':headless?'Run on Cloud Runtime':'Cloud Runtime unavailable'} disabled={busy||((offline||!session)&&!!pendingHeadless)||(!pendingHeadless&&((!headless&&!offline&&!!session)||!prompt.trim()||context.length>0))} onPress={()=>Alert.alert('Run explicit text on Cloud?','This uses the configured model and Cloud allowance, without Desktop or file/tool access. An uncertain request is retried with the same ID.',[{text:'Cancel',style:'cancel'},{text:'Submit',onPress:()=>void action(async()=>{if(!pendingHeadless){await queueAction({kind:'headless',prompt:prompt.trim(),conversationId:headlessConversation??randomUUID()});return;}const pending=pendingHeadless;setPendingHeadless(pending);setHeadlessConversation(pending.identity.conversationId);await hubSubmitPersistentHeadless(access(),pending);setPendingHeadless(null);setPrompt('');await clearDraftAfterSubmit();setJobs(await hubCloudJobs(access()));},!!pendingHeadless)}])}/>
    {!!pendingHeadless&&<ThemedText type="caption">Request outcome not confirmed. The saved request can be retried with the same ID after reopening and restoring or signing in to this account. If secure storage fails, nothing is sent. Do not submit a new copy.</ThemedText>}
    {jobs.map(j=><View key={j.id} style={field}><ThemedText>{j.kind} · {j.state}</ThemedText><ThemedText>{j.prompt}</ThemedText>{!!j.result&&<ThemedText>{j.result}</ThemedText>}</View>)}
            <View onLayout={e=>rememberSection('inbox',e.nativeEvent.layout.y)}><ThemedText type="subtitle">Inbox</ThemedText></View>
        <Button title="Refresh inbox" disabled={busy} onPress={()=>void action(async()=>setNotices(await hubNotices(access())))}/>
        <Button title="Mark all read" disabled={busy} onPress={()=>void action(async()=>{await hubReadNotices(access());setNotices(await hubNotices(access()));})}/>
    {notices.map(n=><View key={n.id} style={field}><ThemedText>{n.read_at?'Read':'Unread'} · {n.message}</ThemedText></View>)}
                <View onLayout={e=>rememberSection('workflows',e.nativeEvent.layout.y)}><ThemedText type="subtitle">Cloud workflows</ThemedText></View>
    <ThemedText type="caption">Two independent text steps, then combine their results.</ThemedText>
        <Button title="Refresh workflows" disabled={busy} onPress={()=>void action(async()=>{const w=await hubWorkflows(access());setWorkflows(w.items);setWorkflowEnabled(w.enabled);})}/>
    <TextInput style={field} value={workflowTitle} onChangeText={setWorkflowTitle} maxLength={120} placeholder="Workflow name" placeholderTextColor="#888"/>
    {workflowPrompts.map((value,i)=><TextInput key={i} style={field} value={value} onChangeText={v=>setWorkflowPrompts(old=>old.map((x,j)=>i===j?v:x))} multiline maxLength={1800} placeholder={['First independent step','Second independent step','Combine both results'][i]} placeholderTextColor="#888"/>)}
                                <Button title="Run workflow" disabled={busy||(!workflowEnabled&&!offline&&!!session)||!workflowTitle.trim()||workflowPrompts.some(v=>!v.trim())} onPress={()=>Alert.alert('Run AI workflow?','All prompts and dependent results go to the configured AI provider.',[{text:'Cancel',style:'cancel'},{text:'Run',onPress:()=>void action(async()=>{await queueAction({kind:'workflow',title:workflowTitle,prompts:[workflowPrompts[0],workflowPrompts[1],workflowPrompts[2]]});},false)}])}/>
    {workflows.map(w=><View key={w.id} style={field}>
      <ThemedText>{w.title} · {w.state}</ThemedText>
            <Button title="View steps" disabled={busy} onPress={()=>void action(async()=>{const d=await hubWorkflowDetail(access(),w.id);setWorkflowDetails(old=>({...old,[w.id]:d.steps}));})}/>
      {workflowDetails[w.id]?.map(s=><View key={s.step_key}><ThemedText>{s.step_key} · {s.state}</ThemedText>{!!s.result&&<ThemedText>{s.result}</ThemedText>}</View>)}
            {w.state==='active'&&<Button title="Cancel remaining steps" disabled={busy} onPress={()=>Alert.alert('Cancel workflow?','A running provider call may still finish.',[{text:'Keep',style:'cancel'},{text:'Cancel workflow',style:'destructive',onPress:()=>void action(async()=>{await hubCancelWorkflow(access(),w.id);setWorkflows((await hubWorkflows(access())).items);setWorkflowDetails({});})}])}/>}
    </View>)}
        <View onLayout={e=>rememberSection('reminders',e.nativeEvent.layout.y)}><ThemedText type="subtitle">Recurring Cloud reminders</ThemedText></View>
    <TextInput style={field} value={scheduleMessage} onChangeText={setScheduleMessage} maxLength={4000} placeholder="Reminder message" placeholderTextColor="#888"/>
                                                                <Button title="Repeat daily (first reminder in 24 hours)" disabled={busy||!scheduleMessage.trim()} onPress={()=>Alert.alert('Create daily Cloud reminder?','Repeats until you delete the schedule.',[{text:'Cancel',style:'cancel'},{text:'Create',onPress:()=>void action(()=>queueAction({kind:'schedule',message:scheduleMessage,intervalMinutes:1440,nextAt:new Date(Date.now()+86400000).toISOString()}),false)}])}/>

        <Button title="Refresh recurring reminders" disabled={busy} onPress={()=>void action(async()=>setSchedules(await hubSchedules(access())))}/>
        {schedules.map(e=><View key={e.id} style={field}><ThemedText>{e.message}</ThemedText><ThemedText type="caption">{e.enabled?'Enabled':'Disabled'} · {new Date(e.next_at).toLocaleString()}</ThemedText><Button title="Stop recurring reminder" disabled={busy} onPress={()=>Alert.alert('Stop this schedule?','Previously completed reminders remain in history.',[{text:'Cancel',style:'cancel'},{text:'Stop',style:'destructive',onPress:()=>void action(async()=>{await hubDeleteSchedule(access(),e.id);setSchedules(await hubSchedules(access()));})}])}/></View>)}
            <View onLayout={e=>rememberSection('assignments',e.nativeEvent.layout.y)}><ThemedText type="subtitle">Desktop assignments</ThemedText></View>
    <ThemedText type="caption">Send a task to a registered Desktop, including offline devices. The recipient must accept and complete it manually.</ThemedText>
    {devices.filter(d=>d.platform==='desktop').map(d=><Button key={d.id} title={(targetDevice===d.id?'• ':'')+d.name+' · '+d.status} disabled={busy} onPress={()=>setTargetDevice(d.id)}/>)}
    <TextInput style={field} value={assignmentTitle} onChangeText={setAssignmentTitle} maxLength={200} placeholder="Task for Desktop" placeholderTextColor="#888"/>
                                <Button title="Send assignment" disabled={busy||!targetDevice||!assignmentTitle.trim()} onPress={()=>Alert.alert('Send task to Desktop?','Requires manual acceptance on the selected device.',[{text:'Cancel',style:'cancel'},{text:'Send',onPress:()=>void action(async()=>{await queueAction({kind:'assignment',deviceId:targetDevice,title:assignmentTitle});},false)}])}/>
        <Button title="Refresh assignments" disabled={busy} onPress={()=>void action(async()=>setAssignments(await hubAssignments(access())))}/>
        {assignments.map(item=><View key={item.id} style={field}><ThemedText>{item.title} · {item.state}</ThemedText>{!!item.result&&<ThemedText>{item.result}</ThemedText>}{['queued','accepted'].includes(item.state)&&<Button title="Cancel assignment" disabled={busy} onPress={()=>Alert.alert('Cancel assignment?','This changes its Cloud status.',[{text:'Keep',style:'cancel'},{text:'Cancel assignment',style:'destructive',onPress:()=>void action(async()=>{await hubCancelAssignment(access(),item.id);setAssignments(await hubAssignments(access()));})}])}/>}</View>)}
    <ThemedText type="subtitle">Cloud workspace</ThemedText>
    <Button title={autoSync?'Pause auto refresh':'Enable automatic Cloud refresh'} disabled={busy} onPress={()=>setAutoSync(v=>!v)}/>
        <View style={{flexDirection:'row',flexWrap:'wrap',gap:8}}>{(['note','memory','knowledge','chat','settings','harness','skill'] as const).map(kind=><Button key={kind} title={kind===recordKind?'• '+kind:kind} disabled={busy} onPress={()=>void action(async()=>{setRecordKind(kind);setNotes([]);if(offline||!session){if(['note','memory','knowledge'].includes(kind)){const data=await readOfflineSection(scopeRef.current,kind==='note'?'notes':kind as 'memory'|'knowledge');if(Array.isArray(data))setNotes(data as CloudNote[]);}return;}const data=await hubRecords(access(),kind);setNotes(data);if(['note','memory','knowledge'].includes(kind))await saveOfflineSection(scopeRef.current,kind==='note'?'notes':kind as 'memory'|'knowledge',data.map(({id,kind,revision,content})=>({id,kind,revision,content})));},false)}/>)}</View>
    <TextInput style={field} value={note} onChangeText={setNote} multiline maxLength={10000} placeholder="Note" placeholderTextColor="#888"/>
        <Button title="Save cloud note" disabled={busy||!note.trim()} onPress={()=>Alert.alert('Save to Cloud?','Do not include credentials.',[{text:'Cancel',style:'cancel'},{text:'Save',onPress:()=>void action(async()=>{await hubSaveRecord(access(),recordKind,note);setNote('');setNotes(await hubRecords(access(),recordKind));})}])}/>
        <Button title="Refresh notes" disabled={busy} onPress={()=>void action(async()=>setNotes(await hubRecords(access(),recordKind)))}/>
        <ThemedText type="caption">{context.length} records selected for AI tasks. Only note, knowledge and memory may be attached.</ThemedText>
    <Button title="Clear AI context" disabled={busy||!context.length} onPress={()=>setContext([])}/>
    {notes.map(n=><View key={n.id} style={field}><ThemedText>{n.content}</ThemedText>{(n.kind==='note'||n.kind==='knowledge'||n.kind==='memory')&&<Button title={context.some(v=>v.id===n.id&&v.kind===n.kind&&v.revision===n.revision)?'Remove from AI task':'Attach to AI task'} disabled={busy} onPress={()=>{const kind=n.kind as HubContextRef['kind'];setContext(old=>{const prior=old.find(v=>v.id===n.id&&v.kind===kind);if(prior?.revision===n.revision)return old.filter(v=>v!==prior);if(prior)return old.map(v=>v===prior?{kind,id:n.id,revision:n.revision}:v);return old.length>=3?old:[...old,{kind,id:n.id,revision:n.revision}];});}}/>}</View>)}
            <View onLayout={e=>rememberSection('files',e.nativeEvent.layout.y)}><ThemedText type="subtitle">Cloud object storage</ThemedText></View>
    <ThemedText type="caption">Private bucket: upload or download verified files directly on this device. Maximum 16 MiB per file.</ThemedText>
        <Button title="Refresh file list" disabled={busy} onPress={()=>void action(async()=>setObjects(await hubObjects(access())))}/>
        {!!savedUpload&&<View style={field}><ThemedText type="caption">Unconfirmed upload: {savedUpload}. Resume saved bytes without selecting again; select the original only if the local copy is unavailable.</ThemedText><Button title="Resume saved upload" disabled={busy||offline||Platform.OS==='web'} onPress={()=>void action(sendPickedFile)}/></View>}
    {!!savedDownload&&<View style={field}><ThemedText type="caption">Pending download: {savedDownload.name} {downloadBytes>0?' · '+Math.floor(downloadBytes/savedDownload.size*100)+'%':''}</ThemedText><Button title="Resume saved download" disabled={busy||offline||Platform.OS==='web'} onPress={()=>void action(()=>downloadFile(savedDownload),true,true)}/><Button title="Cancel saved download" disabled={busy} onPress={()=>void action(async()=>{await discardPendingDownload(scopeRef.current);setSavedDownload(null);},false)}/></View>}
    <Button title="Choose file" disabled={busy||Platform.OS==='web'} onPress={()=>void action(async()=>{const file=await pickHubFile();if(file)setPickedFile(file);},false)}/>
    {!!pickedFile&&<View style={field}><ThemedText>{pickedFile.name} · {Math.ceil(pickedFile.bytes.length/1024)} KiB</ThemedText><Button title={savedUpload?'Resume upload':'Upload selected file'} disabled={busy||offline} onPress={()=>Alert.alert('Upload private Cloud file?','The selected bytes will be sent to your Cloud account.',[{text:'Cancel',style:'cancel'},{text:'Upload',onPress:()=>void action(sendPickedFile)}])}/><Button title="Clear selection" disabled={busy} onPress={()=>setPickedFile(null)}/></View>}
        {objects.map(o=><View key={o.id} style={field}><ThemedText>{o.name}</ThemedText><ThemedText type="caption">{Math.ceil(o.size/1024)} KiB · {o.state}</ThemedText><Button title="Download / Save file" disabled={busy||offline||o.state!=='ready'||Platform.OS==='web'} onPress={()=>void action(()=>downloadFile(o),true,true)}/><Button title="Delete Cloud file" disabled={busy} onPress={()=>Alert.alert('Delete this file?','This removes the file from private Cloud storage.',[{text:'Cancel',style:'cancel'},{text:'Delete',style:'destructive',onPress:()=>void action(async()=>{await hubDeleteObject(access(),o.id);setObjects(await hubObjects(access()));})}])}/></View>)}
    <ThemedText type="subtitle">Cloud connectors</ThemedText>
        <Button title="Refresh GitHub connection" disabled={busy} onPress={()=>void action(async()=>{const c=await hubGithubConnector(access());setGithub(c);setRepos([]);})}/>
    <ThemedText>{github?.connected?'Connected: '+github.login:github?.available?'Not connected':'Check connector availability'}</ThemedText>
    <Button title="Configure GitHub on Cloud web" disabled={busy} onPress={()=>void action(async()=>{await Linking.openURL(hubWebCenter('connectors'));})}/>
        <Button title="View repositories" disabled={busy||!github?.connected||!github.available} onPress={()=>void action(async()=>setRepos(await hubGithubRepos(access())))}/>
    {repos.map(repo=><View key={repo.name} style={field}><ThemedText>{repo.name}</ThemedText><ThemedText type="caption">{repo.private?'Private':'Public'} · {repo.language||'Unknown'}</ThemedText></View>)}
        <Button title="Disconnect GitHub" disabled={busy||!github?.connected} onPress={()=>Alert.alert('Disconnect GitHub?','Cloud removes the saved credential. Revoke the token on GitHub too.',[{text:'Cancel',style:'cancel'},{text:'Disconnect',style:'destructive',onPress:()=>void action(async()=>{await hubGithubDisconnect(access());setRepos([]);setGithub(await hubGithubConnector(access()));})}])}/>
        <ThemedText type="subtitle">iOS push notifications</ThemedText>
    <ThemedText type="caption">Optional, requires the production iOS push setup. Notification text never includes task contents.</ThemedText>
    {Platform.OS==='ios'&&local&&<>
            <Button title="Check push availability" disabled={busy} onPress={()=>void action(async()=>setPushStatus(await hubPushStatus(access(),local.id)))}/>
      <ThemedText>{pushStatus?.enabled?'Enabled':pushStatus?.available?'Available':'Not configured or not checked'}</ThemedText>
      <Button title="Enable push notifications" disabled={busy||!pushStatus?.available||pushStatus.enabled} onPress={()=>Alert.alert('Enable Cloud push?','Allow generic Cloud notifications to this iPhone even when the app is closed.',[{text:'Cancel',style:'cancel'},{text:'Enable',onPress:()=>void action(async()=>{
                const projectId=Constants.easConfig?.projectId||Constants.expoConfig?.extra?.eas?.projectId;
        setPushStatus(await registerIosPush(access(),local.id,projectId));
      })}])}/>
                  <Button title="Refresh push registration" disabled={busy||offline||!pushStatus?.enabled} onPress={()=>void action(async()=>{const projectId=Constants.easConfig?.projectId||Constants.expoConfig?.extra?.eas?.projectId;setPushStatus(await registerIosPush(access(),local.id,projectId,undefined,true));})}/>
      <Button title="Disable push notifications" disabled={busy||!pushStatus?.enabled} onPress={()=>void action(async()=>{await hubDisablePush(access(),local.id);setPushStatus(await hubPushStatus(access(),local.id));})}/>
    </>}
    <ThemedText>Managed endpoints: {services?.managedEndpoints?'Enabled':'Unavailable'}</ThemedText>
    <ThemedText>Managed compute: {services?.managedCompute?'Enabled':'Unavailable'}</ThemedText>
                <Button title="Sign out" disabled={busy} onPress={()=>void action(async()=>{await draftWriter.current.flush(scopeRef.current).catch(()=>{});let pushCleared=true;if(local&&session&&platform==='ios')try{await hubDisablePush(session,local.id);}catch{pushCleared=false;}const revoked=await hubSignOut(session);clearAccount();if(!revoked||!pushCleared)setError('Signed out locally; server session or push revocation could not be confirmed.');},false)}/></>}
    {busy&&<ThemedText>Connecting…</ThemedText>}{!!error&&<ThemedText>{error}</ThemedText>}
  </ScrollView>;
}
const styles=StyleSheet.create({content:{padding:20,gap:16},field:{padding:14,borderRadius:14,minHeight:44}});
