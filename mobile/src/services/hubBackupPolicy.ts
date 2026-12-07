import {Platform} from 'react-native';
import {requireOptionalNativeModule} from 'expo-modules-core';

type BackupPort={excludeUploadDirectoryFromBackup:()=>Promise<boolean>};
export async function protectUploadStaging(platform=Platform.OS,port?:BackupPort|null){
  if(platform!=='ios')return;
  const native=port===undefined?requireOptionalNativeModule<BackupPort>('TomnyStorage'):port;
  if(!native||!await native.excludeUploadDirectoryFromBackup())throw Error('iOS private upload backup protection unavailable; update the native app');
}
