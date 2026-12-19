import assert from 'node:assert/strict';
import {test} from 'node:test';
import {firstMainCar} from './maincar-monthly-fixture';
import {command} from './seven-module-journey-fixtures';
import {legalContentHash} from '../src/operations/legal-template';
import {configure,ops,orders,optionRoute,selection,settings,sample} from './direct-order-cases';
import {submitOne} from './direct-approval-cases';
import {mainCarForm} from '../src/luxury-maincar/r4-form';
import {missingDocuments} from './private-documents';
const opts={skip:process.env.NODE_ENV!=='test'||missingDocuments('maincar','maincarR7','maincarR8','orderNotice')};

test('直订换版 • R8 商品启用早于预留配置时，旧申请入口也不能代为下单',opts,t=>sample(t,async(h,c,input)=>{
 await h.reject('/customer/luxury/maincar-requests',input,c,'MAINCAR_ORDER_REQUIRED');
 assert.equal(await h.db.mainCarRequest.count({where:{customerId:c.id}}),0);
 assert.equal(await h.db.mainCarCheckout.count({where:{customerId:c.id}}),0);
}));

test('直订换版 • 分开登记、权限与重复请求，草稿不代表已启用，正文匹配才显示就绪',opts,t=>sample(t,async(h,c,input)=>{
 const path='/admin/luxury/maincar/r8/documents',templates='/admin/luxury/maincar/r8/document-drafts';
 const notice='/admin/luxury/application-notices/maincar-order-draft';
 const finance=await h.staff('FINANCE','文书只读边界'),body={idempotencyKey:command().idempotencyKey};
 await h.reject(templates,body,finance,'FORBIDDEN');
 await h.reject(notice,body,finance,'FORBIDDEN');
 await h.reject(notice,{...body,content:'替代文本'},h.reviewer);
 const count=await h.db.legalDocument.count();
 const existing=(await h.get(path,h.reviewer)).items.find((d:any)=>d.type==='luxury-application').draftId;
 const batch=await h.post(templates,body,h.reviewer);
 assert.equal(batch.items.length,6);
 assert.ok(batch.items.every((r:any)=>r.status==='PUBLISHED'));
 assert.deepEqual(await h.post(templates,body,h.reviewer),batch);
 assert.equal(await h.db.legalDocument.count(),count);
 const draft=await h.post(notice,body,h.reviewer);
 assert.deepEqual(draft,await h.post(notice,body,h.reviewer));
 assert.equal(draft.items.length,1);
 const item=draft.items[0];assert.equal(item.type,'luxury-application');assert.equal(item.status,'DRAFT');
 if(existing)assert.equal(item.id,existing);
 assert.equal(await h.db.legalDocument.count(),count+(existing?0:1));
 const status=await h.get(path,h.reviewer);
 assert.equal(status.edition,'R8');
 assert.equal(status.contractsReady,true);
 assert.equal(status.noticeReady,false);
 assert.equal(status.noticeBound,false);
 assert.deepEqual(status.items.find((r:any)=>r.type===item.type),{type:item.type,activeId:null,draftId:item.id});
 assert.doesNotMatch(JSON.stringify(status),/content|docxSha256|confirmedBy|customerId|contentHash/);
 assert.equal((await h.db.legalDocument.findUniqueOrThrow({where:{id:input.consents[0].documentId}})).status,'PUBLISHED');
 const field=batch.items.find((r:any)=>r.code==='M06');
 await h.db.legalDocument.update({where:{id:field.id},data:{title:'同类型未核定文本'}});
 const changed=await h.get(path,h.reviewer);
 assert.equal(changed.contractsReady,false);
 assert.equal(changed.items.find((r:any)=>r.type===field.type).activeId,null);
}));

test('直订金额 • 保证金与两倍月费不等，首期合计不能填入三个月最低承诺栏',opts,t=>sample(t,async(h,c,input)=>{
 const {view,root,data,placed,customer}=await submitOne(h,c,input);
 assert.deepEqual(view.fees,{monthlyFen:3899900,depositFen:5000000,totalFen:8899900});
 await h.post(root+'/review',data,h.reviewer);
 const order=await h.db.order.findUniqueOrThrow({where:{id:placed.id}});
 const form=await mainCarForm(h.db,order);
 assert.equal(order.finalPlanSnapshot.depositAmount,5000000);
 assert.deepEqual(form.fields['时长及锁定月费'],['3','38999.00','116997.00']);
 assert.equal((await h.get(customer,c)).fees.totalFen,8899900);
 const state=await h.get('/admin/luxury/maincar/r8/documents',h.reviewer);
 assert.ok(state.contractsReady&&state.noticeReady&&state.noticeBound);
},{...firstMainCar,matchedStock:{deposits:{...firstMainCar.matchedStock.deposits,3:5000000}}}));

test('直订换版 • R7 预览不能跨主合同切版发布，R8 逐份核定后须知绑定才可同号下单',opts,t=>sample(t,async(h,c,input)=>{
 const path='/admin/luxury/application-notices/maincar-order-draft';
 const prior=await h.get('/public/legal/luxury-application',c);
 const credit=await h.get('/public/legal/luxury-credit-verification',c);
 const notice=(await h.post(path,{idempotencyKey:command().idempotencyKey},h.reviewer)).items[0];
 assert.equal(notice.status,'DRAFT');
 assert.equal((await h.get('/public/legal/luxury-application',c)).id,prior.id);
 const activated=await activate(h,notice,prior.id);
 h.docs['luxury-application']=activated;
 const doc=await h.get('/public/legal/luxury-application',c);
 assert.equal(doc.id,notice.id);
 assert.equal(doc.status,'PUBLISHED');
 assert.ok(doc.confirmedAt);
 assert.deepEqual(await h.get('/public/legal/luxury-credit-verification',c),credit);
 const unbound=await h.get(optionRoute(input),c);
 assert.equal(unbound.canSubmit,false);
 const config=await h.get(settings,h.reviewer);
 assert.ok(config.compatible&&!config.ready);
 const configured=await h.post(settings,{...command(config.revision),reviewHours:24,signingHours:24,
  noticeId:doc.id,noticeHash:doc.contentHash},h.reviewer);
 assert.equal(configured.ready,true);
 const view=await h.get(optionRoute(input),c);
 assert.ok(view.canSubmit&&view.items.length===1);
 assert.equal(view.notice.contentHash,doc.contentHash);
 const body=selection(input,view);
 await h.reject(orders,body,c,'CONSENT_VERSION');
 const current={...body,consents:[{documentId:doc.id,version:doc.version}]};
 const placed=await h.post(orders,current,c);
 assert.equal(placed.phase,'PENDING_REVIEW');
 assert.equal((await h.get(ops+'/'+placed.id,h.reviewer)).number,placed.number);
 assert.equal((await h.get(orders+'/'+placed.id,c)).number,placed.number);
 assert.equal(h.payment.providerCalls+h.esignCalls,0);
},{...firstMainCar,directEdition:false,async beforeMatchedRelease(h:any,path:string){
 const prior=await h.get(path+'?stockMode=MODEL');
 assert.equal(prior.canPublish,true);
 const root='/admin/luxury/maincar/r8/';
 const status=await h.get(root+'documents',h.reviewer);
 assert.equal(status.contractsReady,false);
 const {items}=await h.post(root+'document-drafts',{idempotencyKey:command().idempotencyKey},h.reviewer);
 const drafts=items.filter((r:any)=>r.status==='DRAFT');
 assert.deepEqual(drafts.map((r:any)=>r.code),['M01','M05','M06']);
 for(const d of drafts){
  const current=await h.db.legalDocument.findFirstOrThrow({where:{type:d.type,status:'PUBLISHED'}});
  await activate(h,d,current.id);
  if(d.code==='M01')assert.equal((await h.get(path+'?stockMode=MODEL')).canPublish,false);
 }
 assert.equal((await h.get(root+'documents',h.reviewer)).contractsReady,true);
 const latest=await h.get(path+'?stockMode=MODEL');
 assert.equal(latest.canPublish,true);
 assert.notEqual(prior.planHash,latest.planHash,'R7 and R8 share mileage and scene texts, but the main contract changed');
 assert.equal(prior.documentRelease,'R7');
 assert.equal(latest.documentRelease,'R8');
 await h.reject(path,{...command(prior.revision),stockMode:'MODEL',planHash:prior.planHash},h.maker,'REVISION_CONFLICT');
}}));

test('原 R7 按车型履约的商品原位核对 R8，拒绝混版和扩大范围，客户与后台读取同一新单',opts,t=>sample(t,async(h,c,input)=>{
  const original=input.offerVersionId,admin='/admin/luxury/maincar-offers/',catalog='/public/luxury/maincar-offers/';
  const base=await h.get(admin+original);
  assert.equal(base.documentRelease,'R7');
  assert.equal(base.policyDraft.stockMode,'MODEL');
  const release='/admin/luxury/maincar-releases/'+base.productVersionId,query=release+'?r8FromOfferVersionId='+original;
  await h.reject(query,undefined,h.maker,'MAINCAR_R4_CHANGED');
  const docs=await h.post('/admin/luxury/maincar/r8/document-drafts',{idempotencyKey:command().idempotencyKey},h.reviewer);
  for(const d of docs.items.filter((r:any)=>r.status==='DRAFT')){
    const current=await h.db.legalDocument.findFirstOrThrow({where:{type:d.type,status:'PUBLISHED'}});
    await activate(h,d,current.id);
    if(d.code==='M01')await h.reject(query,undefined,h.maker,'MAINCAR_R4_CHANGED');
  }
  await configure(h);
  const review=await h.get(query);
  assert.equal(review.canPublish,true,JSON.stringify(review.blockers));
  assert.equal(review.stockMode,'MODEL');
  assert.deepEqual(review.vehicles.map((v:any)=>v.id),base.vehicleIds);
  assert.deepEqual(review.sceneModelDefinitionIds,base.policyDraft.sceneModelDefinitionIds);
  const change={...command(review.revision),r8FromOfferVersionId:original,stockMode:'MODEL',planHash:review.planHash};
  await h.reject(release,{...change,stockMode:'SELECTED'},h.maker,'REVISION_CONFLICT');
  const result=await h.post(release,change);
  assert.notEqual(result.id,original);
  const current=await h.get(admin+result.id),customer=await h.get(catalog+result.id,c);
  assert.equal(current.documentRelease,'R8');
  assert.equal((await h.get(admin+original)).documentRelease,'R7');
  assert.equal(current.policyDraft.stockMode,'MODEL');
  assert.deepEqual(current.policyDraft.sceneModelDefinitionIds,base.policyDraft.sceneModelDefinitionIds);
  assert.deepEqual(current.vehicleIds,base.vehicleIds);
  assert.deepEqual(customer.termMonthlyFees,base.termMonthlyFees);
  assert.deepEqual(customer.termDepositAmounts,base.termDepositAmounts);
  const latest={...input,offerVersionId:result.id,offerSnapshotHash:customer.snapshotHash};
  const view=await h.get(optionRoute(latest),c);
  assert.equal(view.canSubmit,true,JSON.stringify(view.blockers));
  const order=await h.post(orders,selection(latest,view),c);
  assert.equal(order.phase,'PENDING_REVIEW');
  assert.equal((await h.get(ops+'/'+order.id,h.reviewer)).number,(await h.get(orders+'/'+order.id,c)).number);
  assert.equal(h.payment.providerCalls+h.esignCalls,0);
},{...firstMainCar,directEdition:false}));

async function activate(h:any,draft:any,current:string){
 const row=await h.db.legalDocument.findUniqueOrThrow({where:{id:draft.id}});
 const input={expectedVersion:row.version,expectedContentHash:legalContentHash(row),
  confirmed:true,expectedActiveVersionId:current,idempotencyKey:command().idempotencyKey};
 return h.post('/admin/legal-documents/'+row.id+'/activate',input,h.reviewer);
}
