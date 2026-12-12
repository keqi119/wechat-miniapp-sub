import {reviewHistoricalScope} from '../src/business-scope/backfill';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {classifyApplication, resolveCustomerBusinessScope, customerPaymentView} from '../src/business-scope/policy';
import {buildPackageSnapshot} from '../src/luxury/policy';

const luxury='wxc7275031f0e23983';
process.env.WECHAT_MINIPROGRAM_APP_ID='wx-old';
test('verified session selects business scope, including implicit legacy AppID',()=>{
 const request={session:{customerId:'c',appId:luxury},miniappAppId:luxury,body:{businessKind:'STANDARD_SUBSCRIPTION'}};
 assert.deepEqual(resolveCustomerBusinessScope(request).businessKinds,['LUXURY_LEGACY','LUXURY_MAINCAR']);
 assert.deepEqual(resolveCustomerBusinessScope({session:{customerId:'c',appId:null},miniappAppId:'wx-old'}).businessKinds,['STANDARD_SUBSCRIPTION']);
 assert.throws(()=>resolveCustomerBusinessScope({...request,miniappAppId:'wx-old'}));
});
test('classification requires consistent persisted business provenance',()=>{
 const product={productVersionId:'prod',monthlyFeeAmount:2999900,minimumTermMonths:3,months:3};
 const snapshot=buildPackageSnapshot({productVersionId:'prod',vehicleIds:['vin'],id:'pkg',version:1},product);
 assert.equal(classifyApplication({luxuryPackageSnapshot:snapshot}),'LUXURY_LEGACY');
 assert.equal(classifyApplication({luxuryPackageSnapshot:{...snapshot,months:4}}),null);
 assert.equal(classifyApplication({businessKind:'STANDARD_SUBSCRIPTION',originAppId:luxury}),null);
 assert.equal(classifyApplication({}),null);
});
test('dry-run, audited apply and replay distinguish ambiguous historical sources',async()=>{
 const application:any={id:'a',customerId:'c',businessKind:null,vehicleId:'v',subscriptionPlanId:'p',subscriptionPlan:{id:'p',vehicleId:'v'}};
 const orphan={...application,id:'orphan',subscriptionPlan:null};
 const records=[application,orphan],audits:any[]=[];
 const tx:any={productVersion:{findMany:async()=>[]},application:{findMany:async()=>records,updateMany:async({where,data}:any)=>{Object.assign(records.find(r=>r.id===where.id),data);return {count:1};}},order:{findMany:async()=>[]},auditLog:{create:async(row:any)=>audits.push(row)}};
 const db:any={serial:(run:any)=>run(tx)};
 async function run(apply:boolean){const results:string[]=[];await reviewHistoricalScope(db,apply,row=>results.push(row.outcome));return results;}
 assert.deepEqual(await run(false),['ELIGIBLE','PENDING_REVIEW']);assert.equal(application.businessKind,null);assert.equal(audits.length,0);
 assert.deepEqual(await run(true),['APPLIED','PENDING_REVIEW']);assert.equal(application.businessKind,'STANDARD_SUBSCRIPTION');assert.equal(audits.length,1);
 assert.deepEqual(await run(true),['ALREADY_CLASSIFIED','PENDING_REVIEW']);assert.equal(audits.length,1);
});
test('payment DTO excludes identity, gateway secrets and unknown future columns',()=>{
 const safe=customerPaymentView({id:'p',status:'CLOSED',amount:30,payerOpenId:'s',requestSnapshot:{},clientParameters:{},futurePrivate:1});
 assert.equal(safe.id,'p');for(const k of ['payerOpenId','requestSnapshot','clientParameters','futurePrivate'])assert.equal(k in safe,false);
});
