// Local Windows developer broker only. DPAPI CurrentUser is not a portable cloud secret store.
// Decrypted material crosses a private child-process pipe, never a file or a command-line argument.
import {spawnSync} from 'node:child_process';
import {validBotToken} from './oauth-provider-strategies.mjs';
import {validShopDomain} from './oauth-read-providers.mjs';
const refs={asana:'asana-mcp','asana-api':'asana-api',slack:'slack','hubspot-mcp':'hubspot-mcp','google-cloud':'google-cloud','microsoft-enterprise':'microsoft-enterprise',box:'box',hubspot:'hubspot',discord:'discord',trello:'trello',telegram:'telegram',outlook:'outlook',onedrive:'onedrive',dropbox:'dropbox',notion:'notion',zoom:'zoom',figma:'figma',canva:'canva',shopify:'shopify'};
// D-067 is a local Windows registration lane, not a plaintext or cloud credential lane.
export const D067_REDIRECT='https://omni-mcp.xyz/v1/oauth-mcp/callback';
const d067Origin=new URL(D067_REDIRECT).origin;
const d067=new Set(['outlook','onedrive','dropbox','notion']);
const d067Fields=new Set(['id','credentialRef','authorize','token','resource','scopes','tools']);
const readSource=String.raw`
$ErrorActionPreference='Stop'
try {
 Add-Type -AssemblyName System.Security
 $p=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'TomnyPublisher\connector-clients-v1.dpapi'
 $raw=[IO.File]::ReadAllBytes($p)
 if($raw.Length -gt 1048576){throw 'invalid'}
 $bytes=[Security.Cryptography.ProtectedData]::Unprotect($raw,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
 $vault=[Text.Encoding]::UTF8.GetString($bytes)|ConvertFrom-Json
 if($vault.version -ne 1){throw 'invalid'}
 $out=[ordered]@{}
    foreach($name in @('asana-api','asana-mcp','slack','hubspot-mcp','google-cloud','microsoft-enterprise','box','hubspot','discord','trello','telegram','outlook','onedrive','dropbox','notion','zoom','figma','canva','shopify')){
   $e=$vault.entries.PSObject.Properties[$name]
   if($null -ne $e){if($name -eq 'telegram'){$out[$name]=@{botToken=$e.Value.botToken}}elseif($name -eq 'shopify'){$out[$name]=@{clientId=$e.Value.clientId;clientSecret=$e.Value.clientSecret;shopDomain=$e.Value.shopDomain}}else{$out[$name]=@{clientId=$e.Value.clientId;clientSecret=$e.Value.clientSecret}}}
 }
 [Console]::OutputEncoding=[Text.Encoding]::UTF8
 [Console]::Write(($out|ConvertTo-Json -Compress -Depth 3))
} catch {exit 1}
`;
export function validClient(entry){
 return !!entry&&typeof entry.clientId==='string'&&entry.clientId.length>0&&entry.clientId.length<=512&&!/\s/.test(entry.clientId)&&typeof entry.clientSecret==='string'&&entry.clientSecret.length>=12&&entry.clientSecret.length<=1024&&!/\s/.test(entry.clientSecret);
}
export function loadLocalConnectorVault(){
 if(process.platform!=='win32')throw Error('Local connector vault requires Windows');
 const ps=spawnSync('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(readSource,'utf16le').toString('base64')],{windowsHide:true,encoding:'utf8',timeout:10000,maxBuffer:65536});
 if(ps.status!==0||ps.error)throw Error('Local connector vault unavailable');
 let v;try{v=JSON.parse(ps.stdout);}catch{throw Error('Invalid local connector vault');}
 if(!v||typeof v!=='object'||Array.isArray(v))throw Error('Invalid local connector vault');
 return v;
}
export function resolveProviderCredentials(rows,env,loader=loadLocalConnectorVault){
 if(!Array.isArray(rows))throw Error('Invalid provider configuration');
 let vault;
 return rows.map(row=>{
  if(!row||typeof row!=='object')throw Error('Invalid provider configuration');
     if(d067.has(row.id)){
    if(row.credentialRef!==row.id||Object.keys(row).some(k=>!d067Fields.has(k))||env.TOMNY_OAUTH_DPAPI_LOCAL_ENABLED!=='true'||![d067Origin,d067Origin+'/'].includes(env.TOMNY_CLOUD_ORIGIN))throw Error('D-067 requires local DPAPI registration and the pinned callback');
   }
   if(row.credentialRef===undefined)return row;
    if(env.TOMNY_OAUTH_DPAPI_LOCAL_ENABLED!=='true'||!Object.hasOwn(refs,row.id)||refs[row.id]!==row.credentialRef||row.clientId!==undefined||row.clientSecret!==undefined||row.botToken!==undefined||row.shopDomain!==undefined)throw Error('Invalid local connector credential reference');
  vault??=loader();
  const c=Object.hasOwn(vault,row.credentialRef)?vault[row.credentialRef]:null;
            if(row.id==='telegram'){if(!validBotToken(c?.botToken))throw Error('Local connector credentials unavailable');return {...row,botToken:c.botToken};}
  if(!validClient(c))throw Error('Local connector credentials unavailable');
  if(row.id==='shopify'){if(!validShopDomain(c.shopDomain))throw Error('Local connector credentials unavailable');return {...row,clientId:c.clientId,clientSecret:c.clientSecret,shopDomain:c.shopDomain};}
  return {...row,clientId:c.clientId,clientSecret:c.clientSecret};
 });
}
