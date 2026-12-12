const test = require('node:test');
const assert = require('node:assert/strict');
const {validateConfig} = require('../scripts/config.cjs');
const {createTransport, createLuxuryApi, applicationPayload, packageView} = require('../src/services/luxury');
const config={appId:'wx123456789abcdef0',apiBase:'https://api.evsub.ndacar.com',storageKey:'luxury:test'};
test('production requires the registered AppID and approved API',()=>{
 for(const appId of ['', 'touristappid','wxb5115e5a5f70f1b1','wx0000000000000000','wx1234567890123456'])assert.throws(()=>validateConfig({appId}));
 assert.equal(validateConfig({appId:'wxc7275031f0e23983'}).appId,'wxc7275031f0e23983');
 assert.throws(()=>validateConfig({appId:'wxc7275031f0e23983',apiBase:'http://localhost:3101'}));
});
test('transport preserves bearer and binds auth, uploads and downloads to configured AppID',()=>{
 const calls=[];const platform={getAccountInfoSync:()=>({miniProgram:{appId:config.appId}}),request:o=>calls.push(o),uploadFile:o=>calls.push(o),downloadFile:o=>calls.push(o)};
 const transport=createTransport(config,platform);
 transport.request({url:config.apiBase+'/api/customer/auth/wechat',data:{loginCode:'code'},header:{Authorization:'Bearer token'}});
 transport.uploadFile({url:config.apiBase+'/api/customer/files',header:{Authorization:'Bearer token'}});
 transport.downloadFile({url:config.apiBase+'/api/customer/files/id',header:{Authorization:'Bearer token'}});
 for(const call of calls){assert.equal(call.header['X-Miniapp-Appid'],config.appId);assert.equal(call.header.Authorization,'Bearer token');}
 assert.equal(calls[0].data.appId,config.appId);
 assert.throws(()=>transport.request({url:'https://other.example/api/customer/auth/wechat'}));
 assert.throws(()=>createTransport(config,{...platform,getAccountInfoSync:()=>({miniProgram:{appId:'wxb5115e5a5f70f1b1'}})}));
});
test('application has only source identity, nonbinding preferences and exact legal versions',()=>{
 const input={packageVersionId:'pv1',preferredVehicleIds:['v1'],preferencesNonbindingAccepted:true,consents:[{documentId:'doc',version:2}],monthlyFeeAmount:1,depositAmount:0};
 assert.deepEqual(applicationPayload(input),{packageVersionId:'pv1',preferredVehicleIds:['v1'],preferencesNonbindingAccepted:true,consents:[{documentId:'doc',version:2}]});
 assert.throws(()=>applicationPayload({...input,preferencesNonbindingAccepted:false}));
 assert.throws(()=>applicationPayload({...input,consents:[]}));
});
test('display never invents amount or vehicle availability',()=>{
 const view=packageView({id:'pv1',title:'季度套餐',months:3,monthlyFeeAmount:2999900,depositAmount:6000000,vehicles:[{id:'v1',title:'车型'}]});
 assert.match(view.monthlyFeeText,/29,?999/);assert.equal(view.vehicles[0].available,undefined);
 assert.throws(()=>packageView({id:'x',monthlyFeeAmount:undefined,depositAmount:6000000,months:3}));
});
test('unknown submit result retries same payload/key; session change invalidates result',async()=>{
 let token='one',fail=true;const calls=[];
 const platform={getStorageSync:()=>({token,customer:{id:'c'},expiresAt:'2099-01-01'}),removeStorageSync(){},setStorageSync(){}};
 const request=o=>{calls.push(o);if(fail){fail=false;o.fail();}else o.success({statusCode:201,data:{id:'a'}});};
 const api=createLuxuryApi(config,request,platform);
 const body={packageVersionId:'pv1',preferredVehicleIds:[],preferencesNonbindingAccepted:true,consents:[{documentId:'d',version:1}]};
 await assert.rejects(api.submitLuxuryApplication(body));await api.submitLuxuryApplication({...body,preferredVehicleIds:['v2']});
 assert.deepEqual(calls[0].data,calls[1].data);assert.equal(calls[1].header.Authorization,'Bearer one');
 const delayed=createLuxuryApi(config,o=>{token='two';o.success({statusCode:200,data:{id:'a'}});},platform);
 await assert.rejects(delayed.getLuxuryApplication('a'),{code:'SESSION_CHANGED'});
});
