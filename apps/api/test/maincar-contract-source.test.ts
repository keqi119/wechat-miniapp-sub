import test from 'node:test';
import assert from 'node:assert/strict';
import {approvedElectronicBody} from '../src/electronic-documents/print';
import {activateElectronicSubscription} from '../src/electronic-documents/subscription';
import {orderChangeScopeEnabled} from '../src/offline-documents/change-mode';
import {readSwapServiceFeeSource} from '../src/vehicle-changes/credits';
import {swapAccountView} from '../src/vehicle-changes/account';
import {addonContext} from '../src/addon-products/catalog';
test('主驾不能从普通加购目录购买换车次数',async()=>{
 await assert.rejects(addonContext({},{id:'order',businessKind:'LUXURY_MAINCAR',finalPlanSnapshot:{mainCarSnapshot:{}}},new Date()),(e:any)=>e.getResponse?.().error.code==='MAINCAR_SCENE_REQUIRED');
});
import {renewalContext} from '../src/order-renewals/context';
test('主驾不进入普通换车、赠送次数和续期目录',async()=>{
 const order={id:'maincar',businessKind:'LUXURY_MAINCAR',contractMode:'ELECTRONIC',finalPlanSnapshot:{mainCarSnapshot:{}}};
 assert.equal(orderChangeScopeEnabled(order,'VEHICLE_CHANGE'),false);
 const account=await swapAccountView({order:{findFirst:async()=>order}},order.id,new Date(),'customer');
 assert.equal(account.canRequest,false);assert.equal(account.canPurchase,false);assert.equal(account.paidAvailable,0);assert.deepEqual(account.blockers,['MAINCAR_SCENE_REQUIRED']);
 await assert.rejects(readSwapServiceFeeSource({},order,{},'change',new Date(),'other'),(e:any)=>e.getResponse?.().error.code==='MAINCAR_SCENE_REQUIRED');
 const ctx=await renewalContext({order:{findUnique:async()=>order}},order.id,new Date());
 assert.equal(ctx.eligible,false);assert.deepEqual(ctx.blockers,['MAINCAR_RENEWAL_UNAVAILABLE']);
});
const body='合成三方合同，商业条款见逐单附件。',doc={id:'template',type:'ELECTRONIC_LUXURY_MAINCAR_V1',version:1,status:'PUBLISHED',confirmedAt:new Date(),publishedAt:new Date(),confirmedBy:'local-review',content:JSON.stringify({schema:'ELECTRONIC_LUXURY_MAINCAR_V1',body,requiredSigners:['CUSTOMER','OWNER','PLATFORM']})};
test('主驾激活先核对签署任务商业摘要和三方归属，回调不能跨订单推进',async()=>{
 const order={id:'o',businessKind:'LUXURY_MAINCAR',status:'AWAITING_SIGNATURE',contractMode:'ELECTRONIC',customerId:'c',finalPlanSnapshot:{mainCarSnapshot:{},commercialHash:'h',lessorSnapshot:{ownerId:'owner'},partiesSnapshot:[{role:'PLATFORM',partyId:'platform'}]}};
 const tx:any={$queryRaw:async()=>[],order:{findUnique:async()=>order}};
 const task={id:'task',kind:'SUBSCRIPTION',orderId:'o',contractId:'contract',customerId:'c',ownerId:'owner',platformSubjectId:'platform',businessHash:'h'};
 for(const delta of [{customerId:'other'},{ownerId:'other'},{platformSubjectId:'other'},{businessHash:'stale'}]){
  await assert.rejects(activateElectronicSubscription(tx,{...task,...delta}),(e:any)=>e.getResponse?.().error.code==='MAINCAR_TASK_MISMATCH');
 }
});
test('已确认订单可按精确引用读取已发布后退役的主驾模板',()=>{
 const historical={...doc,status:'RETIRED'},ref={id:doc.id,version:doc.version,hash:hash(doc.content)};
 assert.throws(()=>mainCarBody(historical));
 assert.equal(mainCarBody(historical,ref),body);
 for(const delta of [{status:'DRAFT'},{version:2},{id:'replacement'},{confirmedBy:null},{publishedAt:null},{content:doc.content+' '}]){
  assert.throws(()=>mainCarBody({...historical,...delta},ref));
 }
});
import {mainCarBody} from '../src/luxury-maincar/contracts';
import {hash} from '../src/common/data';
test('主驾专用已批准正文独立进入订阅签署，只接受本族结构和批准记录',()=>{
 assert.equal(approvedElectronicBody(doc,'SUBSCRIPTION'),body);
 for(const altered of [{confirmedBy:null},{type:'ELECTRONIC_V31_SUBSCRIPTION'},{type:'ELECTRONIC_LUXURY_SUBSCRIPTION_V1'},{content:JSON.stringify({body,requiredSigners:['OWNER']})}])assert.throws(()=>approvedElectronicBody({...doc,...altered},'SUBSCRIPTION'));
});
