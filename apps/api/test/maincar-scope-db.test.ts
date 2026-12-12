import {buildMainCarSnapshot} from '../src/luxury-maincar/policy';
import {buildPackageSnapshot} from '../src/luxury/policy';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomInt,randomUUID} from 'node:crypto';
import {listenForHttpTests} from './http-listener';
import {tokenHash} from '../src/auth/auth.service';
import {createApp} from '../src/app';
import {unavailablePayment} from '../src/common/unavailable';
import {Db} from '../src/common/db';
import {requireOrderScope,scopedOrderIds} from '../src/business-scope/repository';
import {assertBusinessRoute} from '../src/business-scope/routes';
const luxury='wxc7275031f0e23983';
test('orders, payment, signing, file and refund selectors bind both customer and app',async()=>{
 assert.equal(process.env.NODE_ENV,'test');assert.ok(process.env.TEST_DATABASE_URL);
 process.env.WECHAT_MINIPROGRAM_APP_ID='wx-old';
 process.env.WECHAT_ADDITIONAL_MINIPROGRAMS_JSON=JSON.stringify([{appId:luxury,secret:'test'}]);
 const db=new Db({datasourceUrl:process.env.TEST_DATABASE_URL});
 let http:Awaited<ReturnType<typeof createApp>>|undefined;
 try{
 const customer=await db.customer.create({data:{mobile:'139'+randomInt(10000000,99999999)}});
 const vehicle=await db.vehicle.create({data:{brand:'test',model:'test',title:'test',year:2026,city:'SH',mileageKm:0}});
 const plan=await db.subscriptionPlan.create({data:{vehicleId:vehicle.id,name:'test',months:3,monthlyFeeAmount:100,mileagePerMonthKm:10,excessMileagePriceAmount:10,energyDescription:'test',benefits:[],conditions:'test'}});
 const product=await db.product.create({data:{name:'scope-fixture',createdBy:'fixture'}});
 async function frozenOffer(kind:'LUXURY_MAINCAR'|'LUXURY_LEGACY',version:number){
  const productVersion=await db.productVersion.create({data:{productId:product.id,version,businessKind:kind,name:'scope',months:3,minimumTermMonths:3,monthlyFeeAmount:2999900,mileagePerMonthKm:1500,excessMileagePriceAmount:100,energyDescription:'test',conditions:'test',vehicleIds:[vehicle.id],modelDefinitionIds:[],createdBy:'fixture'}});
  const subscriptionPlan=await db.subscriptionPlan.create({data:{vehicleId:vehicle.id,productVersionId:productVersion.id,name:'scope',months:3,monthlyFeeAmount:2999900,mileagePerMonthKm:1500,excessMileagePriceAmount:100,energyDescription:'test',conditions:'test',benefits:[]}});
  const source={...productVersion,productVersionId:productVersion.id};
  const offer={id:'offer',offerId:'o',packageId:'p',version:1,title:'scope',description:'scope',category:'PERFORMANCE',modelDefinitionIds:['m'],yearMin:2020,yearMax:2026,conditionStandard:'scope',vehicleIds:[vehicle.id],productVersionId:productVersion.id,policyDraft:{quarterPolicyDocumentId:'q',scenePolicyDocumentId:'s',specialRestrictions:'scope',conditionLimits:{allowFireDamage:false,allowFloodDamage:false,allowStructuralDamage:false}}};
  const docs=['usage-policy-luxury-maincar-quarter-v1','luxury-scene-policy-v1'].map((type,i)=>({id:i?'s':'q',version:1,type,content:'scope',status:'PUBLISHED',confirmedBy:'staff',confirmedAt:new Date()}));
  const snapshot=kind==='LUXURY_MAINCAR'?{mainCarSnapshot:buildMainCarSnapshot(offer,source,docs,[{id:'m',brand:'scope',name:'GT',modelYear:2024}])}:{luxuryPackageSnapshot:buildPackageSnapshot(offer,source)};
  return {subscriptionPlanId:subscriptionPlan.id,snapshot};
 }
 const makeOrder=async(businessKind:string|null,originAppId:string|null,source?:Awaited<ReturnType<typeof frozenOffer>>)=>{
 const app=await db.application.create({data:{customerId:customer.id,vehicleId:vehicle.id,subscriptionPlanId:source?.subscriptionPlanId??plan.id,...source?.snapshot,profile:{},consents:[],idempotencyKey:randomUUID(),requestHash:'test',businessKind,originAppId}});
 return db.order.create({data:{applicationId:app.id,customerId:customer.id,vehicleId:vehicle.id,confirmedMileageKm:0,finalPlanSnapshot:source?.snapshot??{},businessKind,originAppId}});
 };
 const standard=await makeOrder('STANDARD_SUBSCRIPTION','wx-old'),main=await makeOrder('LUXURY_MAINCAR',luxury,await frozenOffer('LUXURY_MAINCAR',1));
 const history=await makeOrder(null,null,await frozenOffer('LUXURY_LEGACY',2));
 const scope={customerId:customer.id,appId:luxury,businessKinds:['LUXURY_MAINCAR','LUXURY_LEGACY'] as const};
 assert.deepEqual((await scopedOrderIds(db,scope)).sort(),[main.id,history.id].sort());assert.equal((await requireOrderScope(db,scope,history.id)).id,history.id);assert.equal((await requireOrderScope(db,scope,main.id)).id,main.id);
 await assert.rejects(()=>requireOrderScope(db,scope,standard.id));await assert.rejects(()=>requireOrderScope(db,{...scope,customerId:'another'},main.id));
 const bill=await db.bill.create({data:{customerId:customer.id,orderId:standard.id,type:'SUBSCRIPTION',sequence:1,amount:100,dueDate:new Date()}});
 const pay=await db.payment.create({data:{customerId:customer.id,billId:bill.id,amount:100,idempotencyKey:randomUUID()}});
 const file=await db.storedFile.create({data:{customerId:customer.id,originAppId:'wx-old',purpose:'evidence',name:'test',mimeType:'image/png',size:10,sha256:'synthetic',storagePath:'synthetic'}});
 for(const path of ['bills/'+bill.id+'/pay','payments/'+pay.id+'/close','files/'+file.id,'orders/'+standard.id+'/usage-account','records/orders/'+standard.id])await assert.rejects(()=>assertBusinessRoute(db,scope,'/customer/'+path,{}));
 const contract=await db.contract.create({data:{customerId:customer.id,orderId:standard.id,documentHash:randomUUID()}});
 const refund=await db.refund.create({data:{customerId:customer.id,paymentId:pay.id,amount:10,requestedBy:'test',reason:'test'}});
 const foreign=await db.customer.create({data:{mobile:'138'+randomInt(10000000,99999999)}});
 const sessions=await Promise.all([[customer.id,null],[customer.id,luxury],[foreign.id,luxury]].map(async ([customerId,appId])=>{
  const token=randomUUID();await db.customerSession.create({data:{id:tokenHash(token),customerId:customerId!,appId,expiresAt:new Date(Date.now()+60000)}});return token;
 }));
 http=await createApp({db,payment:unavailablePayment});const base=await listenForHttpTests(http);
 async function call(who:number,path:string,method='GET'){
  const headers:Record<string,string>={authorization:'Bearer '+sessions[who]};if(who)headers['x-miniapp-appid']=luxury;
  return fetch(base+'/api/customer/'+path,{method,headers});
 }
 for(const [who,expected] of [[0,[standard.id]],[1,[main.id,history.id]],[2,[]]] as const){
  const res=await call(who,'records/orders');assert.equal(res.status,200);const body=await res.json();
  assert.deepEqual(body.items.map((i:any)=>i.id).sort(),[...expected].sort());assert.equal(body.total,expected.length);
 }
 for(const [path,method] of [['records/orders/'+standard.id,'GET'],['payments/'+pay.id,'GET'],['payments/'+pay.id+'/close','POST'],['bills/'+bill.id+'/pay','POST'],['contracts/'+contract.id+'/sign','POST'],['files/'+file.id,'GET'],['refunds/'+refund.id+'/execution','GET']]){
  const denied=await call(1,path,method);assert.equal(denied.status,404,path);assert.equal((await denied.json()).error.code,'NOT_FOUND');
 }
 assert.equal((await call(2,'records/orders/'+main.id)).status,404);
 }finally{await http?.close();await db.$disconnect();}
});
