/** Provider-specific runtime settings; never present unwired global knobs as active. */
import React from 'react';
import {Card} from '@arco-design/web-react';
import {useTranslation} from 'react-i18next';
import ExternalImageProviderSettings from './ExternalImageProviderSettings';
import SettingsPageWrapper from './components/SettingsPageWrapper';
import TomnyIdleTimeoutSetting from './components/TomnyIdleTimeoutSetting';
import LocalInferenceSettings from './components/LocalInferenceSettings';
import LocalModelLibrarySettings from './components/LocalModelLibrarySettings';
import DecisionModelSettings from './components/DecisionModelSettings';

const AiConfigSettings: React.FC=()=>{
 const {t}=useTranslation();
 return <SettingsPageWrapper contentClassName='max-w-960px'>
  <div className='settings-stack'>
       <Card title='AI Capabilities' bordered={false} className='settings-flat-section'>
           <div data-tomny-guide='settings.aiconfig.decisionModel'><DecisionModelSettings/></div>
    </Card>
    <ExternalImageProviderSettings/>
    <Card title='Local AI' bordered={false} className='settings-flat-section'>
           <div data-tomny-guide='settings.aiconfig.localModelLibrary'><LocalModelLibrarySettings/></div>
    </Card>
   <Card title={t('settings.aiConfigSettings.inferenceParamsTitle')} bordered={false} className='settings-flat-section'>
    <LocalInferenceSettings/>
   </Card>
   <Card title={t('settings.aiConfigSettings.resilienceTitle')} bordered={false} className='settings-flat-section'>
         <div data-tomny-guide='settings.aiconfig.tomnyIdleTimeoutSeconds'><TomnyIdleTimeoutSetting/></div>
   </Card>
  </div>
 </SettingsPageWrapper>;
};
export default AiConfigSettings;
