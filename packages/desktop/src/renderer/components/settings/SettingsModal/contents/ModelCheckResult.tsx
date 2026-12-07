import React from 'react';
import type {ProviderModelTestNativeResult} from '@/common/types/platform/electron';
import type {IProvider} from '@/common/config/storage';
import {PROVIDER_FAILURES,type PublicProviderFailure} from '@/common/models/providerExecutionError';
import {useTranslation} from 'react-i18next';
const hints:Record<string,string>={
 MODEL_TEST_BUSY:'Another test is running or was just started. Retry after 10 seconds.',
 MODEL_TEST_ACCOUNT_REQUIRED:'Sign in to Tomny and verify your account before testing.',
 MODEL_TEST_CANCELLED:'The test was cancelled or the account changed.',
 MODEL_TEST_UNTRUSTED:'The window is not authorized to test models.',
 MODEL_TEST_INVALID_REQUEST:'Invalid saved provider or model ID.',
 MODEL_TEST_UNAVAILABLE:'The saved provider/model is unavailable or disabled.',
 MODEL_TEST_DENIED:'Tomny security policy denied the request.',
 MODEL_TEST_NO_RESPONSE:'The selected model did not return a usable response.',
 MODEL_TEST_FAILED:'The model test failed inside Tomny.',
 MODEL_TEST_IPC_TIMEOUT:'Tomny did not return the test result within 35 seconds.',
 MODEL_TEST_IPC_UNAVAILABLE:'The model test service is unavailable. Restart Tomny.',
};
export function modelTestFailureText(code:string,upstreamStatus?:number){
 return (typeof upstreamStatus==='number'?'HTTP '+upstreamStatus+' · ':'')+code+': '+(Object.hasOwn(PROVIDER_FAILURES,code)?PROVIDER_FAILURES[code as PublicProviderFailure]:Object.hasOwn(hints,code)?hints[code]:'Unknown model test failure.');
}
export type ModelCheckObservation={result:ProviderModelTestNativeResult;latency:number;checkedAt:number;saveError?:boolean};
type SavedHealth=NonNullable<IProvider['model_health']>[string];
export function ModelCheckResult({loading,queued,observation,saved}:{loading:boolean;queued?:boolean;observation?:ModelCheckObservation;saved?:SavedHealth}){
 const {t}=useTranslation();
 if(!loading&&!observation&&saved?.verification!=='inference')return null;
 const success=observation?observation.result.ok:saved?.status==='healthy';
 const testResult=observation?.result;
 const detail=testResult&&testResult.ok===false?modelTestFailureText(testResult.code,testResult.upstreamStatus):saved?.error;
 const latency=observation?.latency??saved?.latency;
 return <div role='status' aria-live='polite' className='px-8px pb-10px text-12px break-words'>
  {loading?<span className='text-t-secondary'>{queued?t('settings.modelTestQueued',{defaultValue:'Queued — waiting for the previous test…'}):t('settings.modelTestRunning',{defaultValue:'Checking model…'})}</span>:<>
    <strong className={success?'text-success':'text-danger'}>{success?t('settings.modelTestPassed',{defaultValue:'Connection successful'}):t('settings.modelTestFailed',{defaultValue:'Connection test failed'})}{typeof latency==='number'?' · '+latency+' ms':''}</strong>
    {!success&&detail&&<div className='text-t-secondary mt-4px'>{detail}</div>}
    {observation?.saveError&&<div className='text-warning'>{t('settings.modelTestSaveWarning',{defaultValue:'Result received, but could not save test history.'})}</div>}
  </>}
 </div>;
}
