import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {verifyCreditGrant,ledgerBalance,reserveAcceptedCredit,settleVerifiedCredit} from '../src/credit-authority.mjs';
import {domainPlan,cloudflareDomainAdapter} from '../src/managed-domain-provider.mjs';
const owner='11111111-1111-1111-1111-111111111111',device='22222222-2222-2222-2222-222222222222';
test('Credit mint requires dedicated signed claims, rejects Store payment purpose and tampering',()=>{
 const {publicKey,privateKey}=generateKeyPairSync('ed25519'),pem=publicKey.export({type:'spki',format:'pem'});
 const event={version:1,purpose:'tomny-credit-mint',accountId:owner,eventId:'mint-1',sourceReference:'payment-1',source:'purchased',amountMinor:100,issuedAt:new Date(Date.now()-1000).toISOString(),expiresAt:new Date(Date.now()+60000).toISOString()};
 const envelope=v=>{const payload=JSON.stringify(v);return {payload,signature:sign(null,Buffer.from(payload),privateKey).toString('base64')};};
 assert.equal(verifyCreditGrant(envelope(event),pem).amountMinor,100);
 assert.throws(()=>verifyCreditGrant(envelope({...event,purpose:'store-payment'}),pem),{status:400});
 assert.throws(()=>verifyCreditGrant({...envelope(event),payload:JSON.stringify({...event,amountMinor:999})},pem),{status:403});
 assert.throws(()=>ledgerBalance({available_minor:'-1',reserved_minor:'0'}),{status:503});
});
test('reservation requires exact accepted quote and atomic sufficient funds',async()=>{
 const q={quoteId:'q',accountId:owner,runId:'r',targetId:'cpu',maxCreditMinor:100,rateCardVersion:'v1',policyVersion:'v1',acceptedAt:new Date(Date.now()-1000).toISOString(),expiresAt:new Date(Date.now()+60000).toISOString()};
 await assert.rejects(reserveAcceptedCredit({quote:q,reservationId:'hold',resolveAcceptedQuote:async()=>({...q,maxCreditMinor:200}),transaction:fn=>fn({})}),{status:403});
 const calls=[];const c={query:async(sql)=>{calls.push(sql);return {rowCount:sql.startsWith('SELECT * FROM hub_credit_accounts')?1:0,rows:[]};}};
 await assert.rejects(reserveAcceptedCredit({quote:q,reservationId:'hold',resolveAcceptedQuote:async()=>q,transaction:fn=>fn(c)}),{status:409});
 assert.ok(calls.some(sql=>sql.includes('available_minor>=$2')));assert.ok(!calls.some(sql=>sql.includes('INSERT INTO hub_credit_holds')));
});
test('settlement requires cleanup evidence and cannot exceed reservation',async()=>{
 const receipt={receiptId:'settle-1',reservationId:'hold',accountId:owner,chargedMinor:101,cleanupVerified:true};
 await assert.rejects(settleVerifiedCredit({receiptId:'settle-1',resolveTerminalReceipt:async()=>({...receipt,cleanupVerified:false}),transaction:fn=>fn({})}),{status:403});
 const c={query:async(sql)=>({rowCount:1,rows:[{maximum_minor:'100',state:'reserved'}]})};
 await assert.rejects(settleVerifiedCredit({receiptId:'settle-1',resolveTerminalReceipt:async()=>receipt,transaction:fn=>fn(c)}),{status:409});
});
test('managed domain deterministic hostname and Access-gated fixed ingress',()=>{
 const plan=domainPlan({deviceId:device,suffix:'connect.example.com',accessTeam:'test',accessAudience:'a'.repeat(64)});
 assert.equal(plan.hostname,'d-'+device.replaceAll('-','')+'.connect.example.com');
 assert.equal(plan.config.ingress[0].originRequest.access.required,true);
 assert.equal(plan.config.ingress[1].service,'http_status:404');
});
test('Cloudflare adapter rejects unverified admission, then journals and checks Access before DNS',async()=>{
 const calls=[],journal=[];const admission={deviceId:device,entitlementVerified:true,gatewayAuthenticationVerified:true,accessPolicyVerified:true,accessTeam:'test',accessAudience:'a'.repeat(64)};
 const plan=domainPlan({...admission,suffix:'connect.example.com'});
 const adapter=cloudflareDomainAdapter({accountId:'a'.repeat(32),zoneId:'b'.repeat(32),apiKey:'test-only',suffix:'connect.example.com',request:async(url,o)=>{
 calls.push({url,method:o.method});assert.equal(o.redirect,'error');
 const result=url.endsWith('/cfd_tunnel')?{id:device}:url.endsWith('/configurations')?{config:plan.config}:{id:'c'.repeat(32),name:plan.hostname,content:device+'.cfargotunnel.com',proxied:true};
 return Response.json({success:true,result});
 }});
 await assert.rejects(adapter.provision({admission:{...admission,gatewayAuthenticationVerified:false},journal:async()=>{}}),{status:403});assert.equal(calls.length,0);
 const result=await adapter.provision({admission,journal:async e=>journal.push(e)});
 assert.equal(result.phase,'offline');assert.equal(calls.length,4);
 assert.deepEqual(journal.map(x=>x.phase),['creating_tunnel','tunnel_created','creating_dns','offline']);
});
