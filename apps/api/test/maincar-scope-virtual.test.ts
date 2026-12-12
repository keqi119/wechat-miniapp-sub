import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {hash} from '../src/common/data';
import {canonicalHash} from '../src/customers/types';
import {projectRoot} from '../src/common/config';
import {versionSnapshot} from '../src/products/snapshot';
import {cooperationContentHash} from '../src/electronic-documents/cooperation';
import {VIRTUAL_NOTICE_HASH} from '../src/virtual-acceptance/scope';
import {VIRTUAL_WRAPPER_HASH,VIRTUAL_WRAPPER_VERSION} from '../src/virtual-acceptance/wrapper';
import {VIRTUAL_FACTS_HASH,virtualConfigurationHash} from '../src/virtual-acceptance/configuration';
import {requireApplicationScope,requireOrderScope} from '../src/business-scope/repository';
import {assertBusinessRoute} from '../src/business-scope/routes';
import {reviewHistoricalScope} from '../src/business-scope/backfill';

test('verified no-listing virtual product and exact bound application/order survive backfill and replay',async()=>{
 const customerId='customer',vehicle={id:'vehicle',virtualAcceptanceScopeId:'scope'};
 const product:any={id:'product',productId:'parent',version:1,businessKind:null,status:'PUBLISHED',name:'验收',months:12,minimumTermMonths:12,configurationVersion:2,baseFeeAmount:100,mileageMonthlyFeeAmount:0,monthlyFeeAmount:100,mileagePerMonthKm:0,excessMileagePriceAmount:0,energyDescription:'充换电费用由客户自付',swapPolicy:{version:2,period:'TERM',includedCount:0,extraFeeAmount:100},conditions:'虚拟验收',vehicleIds:[vehicle.id],modelDefinitionIds:[],items:[{kind:'BASE_SUBSCRIPTION'}],listings:[]};
 const plan={id:'plan',productVersionId:product.id,vehicleId:vehicle.id,vehicle,listing:null,productVersion:product};
 const app:any={id:'app',customerId,vehicleId:vehicle.id,subscriptionPlanId:plan.id,subscriptionPlan:plan,businessKind:null};
 const order={id:'order',customerId,application:app,businessKind:null,finalPlanSnapshot:{applicationId:app.id,productSnapshot:{productVersionId:product.id}}};
 const s:any={id:'scope',status:'READY',revision:1,vehicleId:vehicle.id,customerId,productVersionId:product.id,applicationId:app.id,orderId:order.id,expiresAt:new Date(Date.now()+3600000),ownerId:'owner',wrapperHash:VIRTUAL_WRAPPER_HASH,wrapperVersion:VIRTUAL_WRAPPER_VERSION,wrapperApprovedBy:'reviewer',wrapperApprovedAt:new Date(),testFactsHash:VIRTUAL_FACTS_HASH,noticeHash:VIRTUAL_NOTICE_HASH,months:12,monthlyFeeAmount:100,depositKind:'FIXED',depositAmount:100,productHash:canonicalHash(versionSnapshot(product))};
 const docs=new Map<string,any>();
 for(const [prefix,artifact,kind] of [['subscription','01','SUBSCRIPTION'],['cooperation','02-main','COOPERATION'],['grant','02-grant','COOPERATION_GRANT']]){
  const content=readFileSync(resolve(projectRoot,'docs/legal/versions/ninda/v31-initial-20261108',artifact+'.json'),'utf8');
  docs.set(prefix,{id:prefix,type:'ELECTRONIC_V31_'+kind,status:'PUBLISHED',confirmedBy:'reviewer',confirmedAt:new Date(),content});
  s[prefix+'TemplateId']=prefix;s[prefix+'TemplateHash']=hash(content);
 }
 const terms={virtualAcceptanceScopeId:s.id,productVersionIds:[product.id],productDepositRules:[{productVersionId:product.id,rule:{kind:'FIXED',amount:100}}],templateRefs:[{id:'subscription',hash:s.subscriptionTemplateHash}]};
 const coop:any={id:'cooperation-v',agreementId:'agreement',title:'测试',referenceNumber:'ref',notes:'',ownerId:s.ownerId,executionMode:'ELECTRONIC',vehicleIds:[vehicle.id],partnerRateBps:0,electronicTerms:{v31Sources:terms}};
 coop.contentHash=cooperationContentHash(coop);s.cooperationVersionId=coop.id;s.cooperationHash=coop.contentHash;s.configurationHash=virtualConfigurationHash(s);
 const writes:string[]=[];
 function delegate(row:any){return {findFirst:async()=>row,findMany:async()=>[row],updateMany:async({data}:any)=>{Object.assign(row,data);return {count:1};}};}
 const tx:any={productVersion:{...delegate(product),findUnique:async()=>product},application:{...delegate(app),findFirst:async({where}:any)=>where.customerId===app.customerId&&where.id===app.id?app:null},order:delegate(order),luxuryPackageVersion:{findMany:async()=>[]},vehicle:{findUnique:async()=>({...vehicle,virtualAcceptanceScope:s})},partnerAgreementVersion:{findFirst:async()=>coop,findUnique:async()=>coop},partnerAgreement:{findUnique:async()=>({ownerId:s.ownerId,status:'ACTIVE'})},legalDocument:{findUnique:async({where}:any)=>docs.get(where.id)},auditLog:{create:async(row:any)=>writes.push(row.data.resourceType)}};
 product.plans=[plan];
 const db:any={serial:(fn:any)=>fn(tx)};
 const scope={customerId,appId:'old',businessKinds:['STANDARD_SUBSCRIPTION'] as const};
 assert.equal(await requireApplicationScope(tx,scope,app.id),'STANDARD_SUBSCRIPTION');
 assert.equal((await requireOrderScope(tx,scope,order.id)).id,order.id);
 await assertBusinessRoute(tx,scope,'/customer/applications/app/confirm',{method:'POST',body:{}});
 await assert.rejects(()=>assertBusinessRoute(tx,{...scope,customerId:'foreign'},'/customer/applications/app/confirm',{method:'POST'}),(e:any)=>e.getStatus?.()===404);
 for(const [apply,expected] of [[false,'ELIGIBLE'],[true,'APPLIED'],[true,'ALREADY_CLASSIFIED']] as const){
  const outcomes:string[]=[];await reviewHistoricalScope(db,apply,row=>outcomes.push(row.outcome));
  assert.deepEqual(outcomes,[expected,expected,expected]);
 }
 assert.equal(writes.length,3);
 for(const [field,bad] of [['customerId','another'],['applicationId','other-app'],['configurationHash','tampered'],['productVersionId','other-product']]){
  const prior=s[field];s[field]=bad;
  await assert.rejects(()=>requireApplicationScope(tx,scope,app.id),(e:any)=>e.getStatus?.()===404);
  s[field]=prior;
 }
 s.orderId='other-order';await assert.rejects(()=>requireOrderScope(tx,scope,order.id),(e:any)=>e.getStatus?.()===404);
});
