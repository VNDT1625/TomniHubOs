import { ExpoConfig, ConfigContext } from 'expo/config';

import VERSION from './versions/version.json';

export default ({ config }: ConfigContext): ExpoConfig => {
  return {
    ...config,
    name: 'Tomny Mobile',
    slug: 'tomny-mobile',
    version: VERSION.version,
    orientation: 'portrait',
    icon: './assets/images/icon.png',
    scheme: 'tomny-mobile',
    userInterfaceStyle: 'automatic',
    ios: {
      supportsTablet: true,
            bundleIdentifier: process.env.TOMNY_IOS_BUNDLE_IDENTIFIER || 'ai.resopod.tomny',
      buildNumber: String(VERSION.buildNumber),
      infoPlist: {
        ITSAppUsesNonExemptEncryption: false,
                NSCameraUsageDescription: 'Tomny needs camera access to scan QR codes for server login.',
        NSLocalNetworkUsageDescription: 'Connect to your own Tomny Desktop on your local network.',
        NSAppTransportSecurity: { NSAllowsLocalNetworking: true },
      },
    },
    android: {
      adaptiveIcon: {
        foregroundImage: './assets/images/icon.png',
        backgroundColor: '#000000',
      },
            package: process.env.TOMNY_ANDROID_PACKAGE || 'ai.resopod.tomny',
            allowBackup: false,
      ...(process.env.TOMNY_ANDROID_GOOGLE_SERVICES_FILE ? {googleServicesFile:process.env.TOMNY_ANDROID_GOOGLE_SERVICES_FILE}:{}),
      permissions: ['android.permission.INTERNET','android.permission.ACCESS_NETWORK_STATE','android.permission.CAMERA','android.permission.POST_NOTIFICATIONS','android.permission.VIBRATE'],
      blockedPermissions: ['android.permission.RECORD_AUDIO','android.permission.READ_EXTERNAL_STORAGE','android.permission.WRITE_EXTERNAL_STORAGE'],
      versionCode: VERSION.buildNumber,
    },
    web: {
      output: 'static',
      favicon: './assets/images/icon.png',
    },
        plugins: ['expo-router', ['expo-secure-store',{configureAndroidBackup:true}], 'expo-dev-client', ['expo-camera',{recordAudioAndroid:false}], ['expo-notifications',{defaultChannel:'tomny-cloud',icon:'./assets/images/notification-icon.png',color:'#8D38FF'}]],
    experiments: {
      typedRoutes: true,
    },
    extra: {
            ...(process.env.TOMNY_EAS_PROJECT_ID ? { eas: { projectId: process.env.TOMNY_EAS_PROJECT_ID } } : {}),
    },
  };
};
