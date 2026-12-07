import {test} from 'node:test';
import assert from 'node:assert/strict';
import {publicationInput,storePublish,storeRoute} from '../src/store.mjs';
const input={packageId:'publisher.test',version:'1.0.0',artifactDigest:'sha256-'+'a'.repeat(64),confirm:true};
test('publication requires explicit confirmation and exact digest',()=>{
 assert.deepEqual(publicationInput(input),{packageId:input.packageId,version:input.version,artifactDigest:input.artifactDigest,offer:null});
 for(const value of [{...input,confirm:false},{...input,artifactDigest:'fake'},{...input,offer:{price:{amountMinor:-1,currency:'USD'},productId:'p'}}])assert.throws(()=>publicationInput(value),{status:400});
});
test('publication forwards only allowed fields and does not override Store rejection',async()=>{
 let called=0;
 const result=await storePublish({origin:'https://store.example.com',token:'test',input:{...input,role:'admin',offer:{price:{amountMinor:100,currency:'USD'},productId:'price-test'}},request:async(url,options)=>{
 called++;assert.equal(url,'https://store.example.com/v1/catalog/publications');assert.equal(options.redirect,'error');assert.equal(options.method,'POST');
 assert.deepEqual(JSON.parse(options.body),{packageId:input.packageId,version:input.version,artifactDigest:input.artifactDigest,offer:{price:{amountMinor:100,currency:'USD'},productId:'price-test'}});
 return Response.json({error:'REVIEWER_REQUIRED'},{status:403});
 }});
 assert.equal(called,1);assert.equal(result.status,403);assert.equal(storeRoute('GET','/catalog/publications'),null);
});
