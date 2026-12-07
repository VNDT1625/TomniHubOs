import { useRouter } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { ThemedText } from '../src/components/ui/ThemedText';
import { useThemeColor } from '../src/hooks/useThemeColor';
import { useConnection } from '../src/context/ConnectionContext';
export default function Home() {
  const router=useRouter();
  const {isConfigured,connectionState}=useConnection();
  const background=useThemeColor({},'background');
  const surface=useThemeColor({},'surface');
  const tint=useThemeColor({},'tint');
  return <SafeAreaView style={{flex:1,backgroundColor:background}}>
    <ScrollView contentContainerStyle={styles.content}>
      <ThemedText type="caption">TOMNY • PERSONAL AGENT OS</ThemedText>
      <ThemedText type="title" style={{fontSize:34,lineHeight:42}}>Your workspace.</ThemedText>
      <ThemedText>Choose where to work. Desktop is optional.</ThemedText>
      <Pressable accessibilityRole="button" onPress={()=>router.push('/independent-chat')} style={[styles.hero,{backgroundColor:surface}]}>
        <Ionicons name="sparkles-outline" size={30} color={tint}/>
        <ThemedText type="title">AI Chat</ThemedText>
        <ThemedText>Use your own model API directly on iPhone.</ThemedText>
      </Pressable>
      <Pressable accessibilityRole="button" onPress={()=>router.push('/hub-cloud')} style={[styles.tile,{backgroundColor:surface}]}>
        <Ionicons name="cloud-outline" size={26} color={tint}/>
        <View style={{flex:1,gap:4}}><ThemedText type="subtitle">Hub Cloud</ThemedText><ThemedText type="caption">Account, devices and services</ThemedText></View>
        <Ionicons name="chevron-forward" size={20} color={tint}/>
      </Pressable>
      <Pressable accessibilityRole="button" onPress={()=>isConfigured && connectionState!=='auth_failed' ? router.push('/(tabs)/chat') : router.push('/connect')} style={[styles.tile,{backgroundColor:surface}]}>
        <Ionicons name="desktop-outline" size={26} color={tint}/>
        <View style={{flex:1,gap:4}}><ThemedText type="subtitle">Remote Workspace</ThemedText><ThemedText type="caption">{connectionState==='connected'?'Desktop connected':'Connect to your Desktop'}</ThemedText></View>
        <Ionicons name="chevron-forward" size={20} color={tint}/>
      </Pressable>
    </ScrollView>
  </SafeAreaView>;
}
const styles=StyleSheet.create({content:{padding:24,gap:18},hero:{borderRadius:24,padding:24,gap:14},tile:{borderRadius:18,padding:18,flexDirection:'row',alignItems:'center',gap:14}});
