import {test} from 'node:test';
import assert from 'node:assert/strict';
import {snapshotVersion,syncRoute} from '../src/sync.mjs';
import {inboxInput,inboxDecision,assignmentRoute,deviceInboxRoute} from '../src/device-inbox.mjs';
const owner='11111111-1111-1111-1111-111111111111',device='22222222-2222-2222-2222-222222222222',id='33333333-3333-3333-3333-333333333333';
test('snapshot changes on updates and deletion, not timestamp alone',()=>{
 const row={id,kind:'note',revision:1,content:'hello'};
 assert.equal(snapshotVersion([row]),snapshotVersion([{...row,updated_at:'other'}]));
 assert.notEqual(snapshotVersion([row]),snapshotVersion([]));
 assert.notEqual(snapshotVersion([row]),snapshotVersion([{...row,revision:2}]));
});
test('snapshot scoped by account and kind; unchanged response omits content',async()=>{
 const row={id,kind:'note',revision:1,content:'hello'};
 let result;
 const common={path:'/v1/workspace/snapshot',method:'GET',owner,db:{query:async(sql,params)=>{assert.deepEqual(params,[owner,'note']);return {rows:[row]};}},res:{},send:(r,s,v)=>{result=v;}};
 await syncRoute({...common,req:{url:'/v1/workspace/snapshot?kind=note'}});
 assert.deepEqual(result.items,[row]);
 await syncRoute({...common,req:{url:'/v1/workspace/snapshot?kind=note&known='+result.version}});
 assert.equal(result.unchanged,true);assert.equal(result.items,undefined);
 await assert.rejects(syncRoute({...common,req:{url:'/v1/workspace/snapshot?kind=secrets'}}),{status:400});
});
test('inbox transition requires explicit acceptance and result',()=>{
 assert.equal(inboxInput({deviceId:device,requestId:id,title:' task '}).title,'task');
 assert.throws(()=>inboxInput({deviceId:device,title:'task'}),{status:400});
 assert.equal(inboxDecision('queued','accept').state,'accepted');
 assert.equal(inboxDecision('queued','decline').state,'declined');
 assert.equal(inboxDecision('accepted','complete',' done ').result,'done');
 for(const [state,action,result] of [['queued','complete','done'],['accepted','complete',''],['cancelled','accept'],['completed','accept']])assert.throws(()=>inboxDecision(state,action,result),{status:409});
});
test('assignment cannot target device outside owner account',async()=>{
 const c={query:async(sql,params)=>{if(sql.includes('advisory'))return {};if(sql.includes('request_id=$2'))return {rowCount:0};assert.ok(sql.includes('owner_id=$1'));assert.deepEqual(params,[owner,device]);return {rowCount:0};}};
 await assert.rejects(assignmentRoute({path:'/v1/device-assignments',method:'POST',owner,body:async()=>({deviceId:device,requestId:id,title:'task'}),transaction:fn=>fn(c)}),{status:404});
});
test('device credential must be active and bound to target, then scopes inbox by owner and device',async()=>{
 const common={path:'/v1/agent-connect/devices/'+device+'/inbox',method:'GET',credential:'a'.repeat(43),res:{},send:(r,s,v)=>assert.equal(v.items.length,1)};
 await assert.rejects(deviceInboxRoute({...common,transaction:fn=>fn({query:async()=>({rowCount:0})})}),{status:401});
 const calls=[];
 await deviceInboxRoute({...common,transaction:fn=>fn({query:async(sql,params)=>{calls.push({sql,params});return calls.length===1?{rowCount:1,rows:[{owner_id:owner}]}:{rows:[{id,title:'task',state:'queued'}]};}})});
 assert.equal(calls[0].params[0],device);assert.equal(calls[0].params[1].length,64);
 assert.deepEqual(calls[1].params,[owner,device]);
});
