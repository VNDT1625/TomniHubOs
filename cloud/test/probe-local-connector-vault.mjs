// Operator-run, read-only. Prints only the fixed labels and PASS/FAIL.
// Does not call providers, start OAuth, modify the vault, or persist plaintext.
import {loadLocalConnectorVault,resolveProviderCredentials,validClient} from '../src/local-connector-vault.mjs';
import {oauthMcpConfig} from '../src/oauth-mcp.mjs';
import {readFileSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
const targets=[['asana-api','asana-api'],['asana','asana-mcp'],['slack','slack'],['hubspot-mcp','hubspot-mcp']];
let vault;try{vault=loadLocalConnectorVault();}catch{vault={};}
let failed=0;
for(const [id,credentialRef] of targets){
 let ok=false;
 try{
  const [p]=resolveProviderCredentials([{id,credentialRef}],{TOMNY_OAUTH_DPAPI_LOCAL_ENABLED:'true'},()=>vault);
  ok=validClient(p);
  if(id==='asana'||id==='asana-api')ok=ok&&vault['asana-mcp']?.clientId!==vault['asana-api']?.clientId;
 }catch{}
 console.log(credentialRef+': '+(ok?'PASS':'FAIL'));
 if(!ok)failed++;
}
try{
 const providers=readFileSync(new URL('../connectors/local-dpapi-providers.example.json',import.meta.url),'utf8');
 const cfg=oauthMcpConfig({TOMNY_OAUTH_MCP_ENABLED:'true',TOMNY_OAUTH_DPAPI_LOCAL_ENABLED:'true',TOMNY_OAUTH_MCP_ENCRYPTION_KEY:randomBytes(32).toString('base64'),TOMNY_CLOUD_ORIGIN:'https://local-test.invalid',TOMNY_OAUTH_MCP_PROVIDERS:providers},()=>vault);
 if(cfg.providers.size!==3)throw Error('invalid');
 console.log('local provider config: PASS (3/3)');
}catch{console.log('local provider config: FAIL');failed++;}
process.exitCode=failed?1:0;
