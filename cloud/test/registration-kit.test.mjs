import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import {oauthMcpConfig,authorization} from '../src/oauth-mcp.mjs';
const ids=['discord','trello','telegram'];
const rows=JSON.parse(readFileSync(new URL('../connectors/local-dpapi-providers.example.json',import.meta.url),'utf8')).filter(x=>ids.includes(x.id));
const bot='12345:'+randomBytes(32).toString('base64url');
const vault=Object.fromEntries(ids.map(id=>[id,id==='telegram'?{botToken:bot}:{clientId:'fixture-'+id,clientSecret:randomBytes(32).toString('base64url')}]));
const cfg=()=>oauthMcpConfig({TOMNY_OAUTH_MCP_ENABLED:'true',TOMNY_OAUTH_DPAPI_LOCAL_ENABLED:'true',TOMNY_OAUTH_MCP_ENCRYPTION_KEY:randomBytes(32).toString('base64'),TOMNY_CLOUD_ORIGIN:'https://omni-mcp.xyz',TOMNY_OAUTH_MCP_PROVIDERS:JSON.stringify(rows)},()=>vault);
test('registration example requests minimal Discord read scopes and tools',()=>{
 const p=cfg().providers.get('discord');
 assert.deepEqual(p.scopes,['identify','guilds']);assert.deepEqual(p.tools,['get_me','list_guilds']);
 const url=new URL(authorization(p,'fixture-state','fixture-verifier'));
 assert.equal(url.searchParams.get('scope'),'identify guilds');
 assert.equal(url.searchParams.get('redirect_uri'),'https://omni-mcp.xyz/v1/oauth-mcp/callback');
});
test('Trello example matches confidential client and Telegram remains bot-token only',()=>{
 const c=cfg(),p=c.providers.get('trello'),b=c.providers.get('telegram');
 assert.deepEqual(p.scopes,['read:member:trello','read:board:trello','read:organization:trello','offline_access']);
 assert.deepEqual(p.tools,['get_me','list_boards','list_lists','list_cards','list_workspaces']);
 assert.equal(p.mode,'trello-rest');assert.equal(new URL(authorization(p,'fixture-state','fixture-verifier')).searchParams.get('redirect_uri'),'https://omni-mcp.xyz/v1/oauth-mcp/callback');
 assert.equal(b.mode,'telegram-bot');assert.deepEqual(b.scopes,[]);assert.equal(b.botToken,bot);
 assert.equal(rows.find(x=>x.id==='telegram').authorize,undefined);
});
