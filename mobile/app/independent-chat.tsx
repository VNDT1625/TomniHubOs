import { useState } from 'react';
import { ActivityIndicator, Button, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { ThemedText } from '../src/components/ui/ThemedText';
import { useThemeColor } from '../src/hooks/useThemeColor';
import { independentReply, type IndependentMessage } from '../src/services/independentChat';
export default function IndependentChat() {
  const [base,setBase]=useState('https://api.openai.com/v1');
  const [model,setModel]=useState('');
  const [apiKey,setApiKey]=useState('');
  const [draft,setDraft]=useState('');
  const [messages,setMessages]=useState<IndependentMessage[]>([]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const background=useThemeColor({},'background');
  const surface=useThemeColor({},'surface');
  const text=useThemeColor({},'text');
  const field=[styles.field,{backgroundColor:surface,color:text}];
  async function send() {
    if(busy||!draft.trim()) return;
    const next:IndependentMessage[]=[...messages,{role:'user',content:draft.trim()}];
    setBusy(true);setError('');
    try {
      const reply=await independentReply(base,apiKey,model,next);
      setMessages([...next,{role:'assistant',content:reply}]);setDraft('');
    } catch {setError('Model request failed. Check your URL, model, API key and balance.');}
    finally {setBusy(false);}
  }
  return <KeyboardAvoidingView style={{flex:1,backgroundColor:background}} behavior={Platform.OS==='ios'?'padding':undefined}>
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <ThemedText type="title">Independent AI</ThemedText>
      <ThemedText type="caption">Direct model connection. API key and chat history are kept in this screen only. Your provider may charge for requests.</ThemedText>
      <TextInput style={field} value={base} onChangeText={setBase} autoCapitalize="none" autoCorrect={false} editable={!busy} accessibilityLabel="Model API URL"/>
      <TextInput style={field} value={model} onChangeText={setModel} autoCapitalize="none" autoCorrect={false} placeholder="Model ID" placeholderTextColor="#888" editable={!busy}/>
      <TextInput style={field} value={apiKey} onChangeText={setApiKey} secureTextEntry autoCapitalize="none" placeholder="API key" placeholderTextColor="#888" editable={!busy}/>
      <Button title="New conversation" disabled={busy} onPress={()=>{setMessages([]);setError('');}}/>
      {messages.map((m,i)=><View key={i} style={[styles.message,{backgroundColor:surface}]}><ThemedText type="caption">{m.role==='user'?'You':'Assistant'}</ThemedText><ThemedText selectable>{m.content}</ThemedText></View>)}
      {busy&&<ActivityIndicator/>}{!!error&&<ThemedText>{error}</ThemedText>}
    </ScrollView>
    <View style={styles.composer}><TextInput style={field} multiline value={draft} onChangeText={setDraft} placeholder="Message" placeholderTextColor="#888" editable={!busy}/><Button title="Send" onPress={()=>void send()} disabled={busy||!draft.trim()||!apiKey.trim()||!model.trim()}/></View>
  </KeyboardAvoidingView>;
}
const styles=StyleSheet.create({content:{padding:18,gap:12},field:{padding:14,borderRadius:14,minHeight:44},message:{padding:16,borderRadius:16,gap:8},composer:{padding:16,gap:6}});
