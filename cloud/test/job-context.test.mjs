import {test} from 'node:test';
import assert from 'node:assert/strict';
import {contextRefs,contextFingerprint,resolveJobContext} from '../src/job-context.mjs';
import {intelligenceRoute} from '../src/intelligence.mjs';
const owner='11111111-1111-1111-1111-111111111111',id='22222222-2222-2222-2222-222222222222';
const ref={kind:'note',id,revision:1},input={kind:'text',prompt:'Summarize',confirmEgress:true,context:[ref],requestId:id};
test('context requires explicit consent, permitted kinds and unique versioned refs',()=>{
 assert.deepEqual(contextRefs(input),[ref]);assert.deepEqual(contextRefs({kind:'reminder'}),[]);
 for(const v of [{...input,confirmEgress:false},{...input,kind:'reminder'},{...input,context:[ref,ref]},{...input,context:[{...ref,kind:'settings'}]},{...input,context:[{...ref,ownerId:owner}]}])assert.throws(()=>contextRefs(v),{status:400});
 assert.notEqual(contextFingerprint(input.prompt,[ref]),contextFingerprint(input.prompt,[{...ref,revision:2}]));
});
test('context lookup checks exact account, kind and version and rejects oversized content',async()=>{
 const client={query:async(sql,params)=>{assert.deepEqual(params,[owner,'note',id,1]);assert.match(sql,/owner_id=\$1/);return {rowCount:1,rows:[{content:'my data'}]};}};
 assert.match(await resolveJobContext(client,owner,'Summarize',[ref]),/my data/);
 await assert.rejects(resolveJobContext({query:async()=>({rowCount:0})},owner,'Summarize',[ref]),{status:409});
 await assert.rejects(resolveJobContext({query:async()=>({rowCount:1,rows:[{content:'a'.repeat(4000)}]})},owner,'Summarize',[ref]),{status:400});
});
test('job replay uses selected record fingerprint and never resolves changed content again',async()=>{
 const row={id,kind:'text',prompt:'stored reference data',context_fingerprint:contextFingerprint(input.prompt,[ref]),state:'queued'};
 let result;
 const c={query:async(sql)=>{if(sql.includes('advisory'))return {};if(sql.includes('request_id=$2'))return {rowCount:1,rows:[row]};throw Error('unexpected query');}};
 const common={path:'/v1/cloud-jobs',method:'POST',owner,transaction:fn=>fn(c),cfg:null,send:(r,s,v)=>{result=v;}};
 await intelligenceRoute({...common,body:async()=>input});assert.equal(result.prompt,row.prompt);
 await assert.rejects(intelligenceRoute({...common,body:async()=>({...input,context:[{...ref,revision:2}]})}),{status:409});
});
