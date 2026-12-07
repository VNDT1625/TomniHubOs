import { DarkTheme, DefaultTheme, ThemeProvider } from '@react-navigation/native';
import { Stack, usePathname, useRootNavigationState, useRouter } from 'expo-router';
import {useEffect,useRef,useState} from 'react';
import {Platform,AppState} from 'react-native';
import {hubPushTap,createHubTapQueue,isHubNotice} from '../src/services/hubPush';
import {ensureHubNotificationChannel,hubNoticeRoute} from '../src/services/hubDeepLink';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useColorScheme } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import 'react-native-reanimated';

import { ConnectionProvider } from '../src/context/ConnectionContext';
import { WebSocketProvider } from '../src/context/WebSocketContext';
import { ConversationProvider } from '../src/context/ConversationContext';
import { WorkspaceProvider } from '../src/context/WorkspaceContext';
import { FilesTabProvider } from '../src/context/FilesTabContext';
import { initI18n } from '../src/i18n';

// Prevent splash screen from auto-hiding until routing is ready
SplashScreen.preventAutoHideAsync();

// Initialize i18n early
initI18n();

function HubNotificationRouter(){
  const router=useRouter(),path=usePathname(),nav=useRootNavigationState();
  const [pending,setPending]=useState<string|null>(null);
    const queue=useRef(createHubTapQueue());
  useEffect(()=>{
    if(Platform.OS!=='ios'&&Platform.OS!=='android')return;
    let disposed=false,subscription:{remove():void}|undefined,appState:{remove():void}|undefined;
    void import('expo-notifications').then(async n=>{
            if(disposed)return;
      await ensureHubNotificationChannel(Platform.OS,n).catch(()=>{});
      if(disposed)return;
      n.setNotificationHandler({handleNotification:async notification=>{
        const show=isHubNotice(notification.request.content);
        return {shouldShowBanner:show,shouldShowList:show,shouldPlaySound:show,shouldSetBadge:false};
      }});
      const receive=(response:Parameters<typeof hubPushTap>[0])=>{
        if(!disposed&&queue.current.receive(response,n.DEFAULT_ACTION_IDENTIFIER))setPending(queue.current.peek());
      };
      const inspect=async()=>{try{receive(await n.getLastNotificationResponseAsync());}catch{}};
      subscription=n.addNotificationResponseReceivedListener(receive);
      appState=AppState.addEventListener('change',state=>{if(state==='active')void inspect();});
      await inspect();
    }).catch(()=>{});
    return()=>{disposed=true;subscription?.remove();appState?.remove();};
  },[]);
  useEffect(()=>{
    if(!pending||!nav?.key||path==='/')return;
    router.navigate(hubNoticeRoute(pending,queue.current.section(pending)));
    setPending(queue.current.acknowledge(pending));
    // Clear only after routing, and never clear a newer native response.
    void import('expo-notifications').then(async n=>{
      const current=await n.getLastNotificationResponseAsync();
      if(hubPushTap(current,n.DEFAULT_ACTION_IDENTIFIER)===pending)await n.clearLastNotificationResponseAsync();
    }).catch(()=>{});
  },[pending,nav?.key,path,router]);
  return null;
}

export default function RootLayout() {
  const colorScheme = useColorScheme();

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
      <ConnectionProvider>
        <WebSocketProvider>
          <ConversationProvider>
            <WorkspaceProvider>
              <FilesTabProvider>
                <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
                  <Stack screenOptions={{ headerShown: false }}>
                    <Stack.Screen name='index' />
                                        <Stack.Screen name='home' />
                    <Stack.Screen name='independent-chat' options={{ headerShown: true, title: 'AI Chat' }} />
                    <Stack.Screen name='hub-cloud' options={{ headerShown: true, title: 'Hub Cloud' }} />
                    <Stack.Screen name='connect' options={{ headerShown: true, title: 'Remote Workspace' }} />
                    <Stack.Screen name='(tabs)' />
                    <Stack.Screen
                      name='file-preview'
                      options={{
                        headerShown: true,
                        headerTitle: '',
                        headerBackTitle: '',
                        animation: 'slide_from_right',
                      }}
                    />
                  </Stack>
                                    <HubNotificationRouter />
                  <StatusBar style='auto' />
                </ThemeProvider>
              </FilesTabProvider>
            </WorkspaceProvider>
          </ConversationProvider>
        </WebSocketProvider>
      </ConnectionProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
