// Operator-run, read-only. Prints only the fixed labels and PASS/FAIL.
// Does not call providers, start OAuth, modify the vault, or persist plaintext.
import {loadLocalConnectorVault,resolveProviderCredentials,validClient} from '../src/local-connector-vault.mjs';
import {validBotToken} from '../src/oauth-provider-strategies.mjs';
import {validShopDomain} from '../src/oauth-read-providers.mjs';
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
  const declared=JSON.parse(readFileSync(new URL('../connectors/local-dpapi-providers.example.json',import.meta.url),'utf8'));
  if(!declared.some(p=>p.id==='hubspot-mcp'))declared.push({id:'hubspot-mcp',credentialRef:'hubspot-mcp',authorize:'https://mcp.hubspot.com/oauth/authorize/user',token:'https://mcp.hubspot.com/oauth/v3/token',resource:'https://mcp.hubspot.com/',scopes:[],tools:['get_user_details']});
  const configured=declared.filter(row=>row.credentialRef===undefined||(row.id==='telegram'?validBotToken(vault[row.credentialRef]?.botToken):row.id==='shopify'?validClient(vault[row.credentialRef])&&validShopDomain(vault[row.credentialRef]?.shopDomain):validClient(vault[row.credentialRef])));
  const cfg=oauthMcpConfig({TOMNY_OAUTH_MCP_ENABLED:'true',TOMNY_OAUTH_DPAPI_LOCAL_ENABLED:'true',TOMNY_OAUTH_MCP_ENCRYPTION_KEY:randomBytes(32).toString('base64'),TOMNY_CLOUD_ORIGIN:'https://local-test.invalid',TOMNY_OAUTH_MCP_PROVIDERS:JSON.stringify(configured)},()=>vault);
  const expected=['asana','asana-api','slack','hubspot-mcp'];
  if(cfg.providers.size!==expected.length||expected.some(id=>!cfg.providers.has(id)))throw Error('invalid');
  console.log('local provider config: PASS (4/4)');
}catch{console.log('local provider config: FAIL');failed++;}
process.exitCode=failed?1:0;
