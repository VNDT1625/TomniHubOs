// Render a deployment manifest only. This script never calls Google Cloud.
import {pathToFileURL} from 'node:url';
export function cloudRunManifest(env){
 const name=env.TOMNY_RUNTIME_SERVICE_NAME||'tomny-headless-pilot',image=env.TOMNY_RUNTIME_IMAGE,identity=env.TOMNY_RUNTIME_IDENTITY;
 if(!/^[a-z][a-z0-9-]{0,48}$/.test(name)||!/^([a-z0-9-]+-docker\.pkg\.dev)\/[a-z0-9-]+\/[a-z0-9._/-]+@sha256:[a-f0-9]{64}$/.test(image||'')||!(/^[a-z][a-z0-9-]+@[a-z0-9-]+\.iam\.gserviceaccount\.com$/).test(identity||''))throw Error('Pinned image and dedicated runtime service identity required');
 const origin=new URL(env.TOMNY_TEXT_API_ORIGIN);
 if(origin.protocol!=='https:'||origin.username||origin.password||origin.pathname!=='/'||origin.port||origin.search||origin.hash||!(/^[a-zA-Z0-9._:/-]{1,120}$/).test(env.TOMNY_TEXT_MODEL||''))throw Error('Invalid fixed model configuration');
 function secret(name,ref,version){
  if(!/^[a-zA-Z0-9_-]{1,120}$/.test(ref||'')||!(/^[1-9][0-9]*$/).test(version||''))throw Error('Version-pinned secret references required');
  return {name,valueFrom:{secretKeyRef:{name:ref,key:version}}};
 }
 return {apiVersion:'serving.knative.dev/v1',kind:'Service',metadata:{name,annotations:{'run.googleapis.com/ingress':'all','run.googleapis.com/invoker-iam-disabled':'false','run.googleapis.com/minScale':'0','run.googleapis.com/maxScale':'1'}},spec:{template:{metadata:{annotations:{'autoscaling.knative.dev/minScale':'0','autoscaling.knative.dev/maxScale':'1','run.googleapis.com/cpu-throttling':'true','run.googleapis.com/startup-cpu-boost':'false','run.googleapis.com/execution-environment':'gen2'}},spec:{serviceAccountName:identity,containerConcurrency:1,timeoutSeconds:180,containers:[{image,command:['node'],args:[env.TOMNY_RUNTIME_UNIFIED_IMAGE==='true'?'runtime/service.mjs':'service.mjs'],ports:[{containerPort:8090}],resources:{limits:{cpu:'2',memory:'2Gi'}},env:[{name:'TOMNY_RUNTIME_SERVICE_ENABLED',value:'true'},{name:'TOMNY_TEXT_API_ORIGIN',value:origin.origin},{name:'TOMNY_TEXT_MODEL',value:env.TOMNY_TEXT_MODEL},{name:'TOMNY_TEXT_REPORT_USAGE',value:env.TOMNY_TEXT_REPORT_USAGE==='true'?'true':'false'},secret('TOMNY_HEADLESS_SERVICE_KEY',env.TOMNY_RUNTIME_AUTH_SECRET,env.TOMNY_RUNTIME_AUTH_SECRET_VERSION),secret('TOMNY_TEXT_API_KEY',env.TOMNY_RUNTIME_MODEL_SECRET,env.TOMNY_RUNTIME_MODEL_SECRET_VERSION)]}]}},traffic:[{latestRevision:true,percent:100}]}};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)console.log(JSON.stringify(cloudRunManifest(process.env),null,2));
