const test=require('node:test'),assert=require('node:assert/strict');
const {customerChargesView,recoveriesView,createCustomerChargesApi}=require('../src/services/customer-charges');
const hash='a'.repeat(64),claim={id:'claim',orderId:'order',revision:2,sourceHash:hash,kind:'SERIOUS_BREACH',status:'REVIEWED',title:'严重违约违约金',amount:4000000,calculation:{monthlyFeeAmount:2000000,months:2,amount:4000000},evidence:[],canRespond:true};
const list=row=>({orderId:'order',revision:1,items:[row]});
function harness(){const storage=new Map([['s',{token:'token',customer:{id:'customer'},expiresAt:'2099-01-01'}]]),calls=[],replies=[],platform={getStorageSync:k=>storage.get(k),setStorageSync:(k,v)=>storage.set(k,v),removeStorageSync:k=>storage.delete(k)};return{storage,calls,replies,make:()=>createCustomerChargesApi({storageKey:'s',apiBase:'https://local.invalid'},o=>{calls.push(o);const r=replies.shift();if(typeof r==='function')r(o);else if(r)o.success({statusCode:200,data:r});else o.fail();},platform)};}
const signedAmount=3912356;
const signedClaim={...claim,title:undefined,amount:signedAmount,calculation:{basis:'R4_SIGNED_DEPOSIT',depositAmount:signedAmount,amount:signedAmount}};
test('本单以签约保证金核定的费用可读取、核对和提出异议，保留原合同的计算依据',async()=>{
 const h=harness(),api=h.make();h.replies.push(list(signedClaim));
 const current=(await api.getLuxuryCustomerCharges('order')).items[0];
 assert.equal(current.canRespond,true);assert.equal(current.amountText,'¥39,123.56');
 assert.match(current.title,/履约保证金扣收/);assert.match(current.formulaText,/签约|合同/);
 assert.doesNotMatch(current.formulaText,/两个|2 个月|违约金/);
 assert.deepEqual(current.calculationRows,[{label:'签约履约保证金',value:'¥39,123.56'}]);
 const receipt={...signedClaim,revision:3,customerDecision:'OBJECTED',customerReason:'核对签约金额',canRespond:false};
 h.replies.push(receipt,list(receipt));
 const fresh=(await api.respondLuxuryCharge('order',current,'OBJECTED','核对签约金额')).items[0];
 assert.equal(fresh.responseText,'已提交异议');assert.equal(fresh.canRespond,false);
 assert.deepEqual(h.calls.map(c=>c.method),['GET','POST','GET']);
 assert.equal(h.calls[1].data.sourceHash,hash);assert.equal(h.calls[1].data.revision,2);
 const legacy=customerChargesView(list(claim),'order').items[0];
 assert.match(legacy.formulaText,/两个锁定主驾月费/);assert.equal(legacy.calculationRows[1].value,'2 个月');
});
test('签约保证金及已复核的争议结果分别展示，不接受越界金额、未知依据或混用两套规则',()=>{
 const calc=signedClaim.calculation;
 const resolution={basis:'AGREEMENT',amount:1234567,reference:'测试核对',reviewedAt:'2026-12-01T01:00:00.000Z'};
 const resolved={...signedClaim,status:'READY',amount:resolution.amount,resolution,canRespond:false};
 const item=customerChargesView(list(resolved),'order').items[0];
 assert.equal(item.amountText,'¥12,345.67');assert.equal(item.calculationRows[0].value,'¥39,123.56');
 assert.equal(item.canRespond,false);assert.match(item.resolutionText,/已核验/);
 const refused=r=>assert.throws(()=>customerChargesView(list(r),'order'),{code:'CUSTOMER_CHARGE_SOURCE'});
 for(const change of [{depositAmount:0},{depositAmount:1.5},{depositAmount:calc.amount-1},{depositAmount:undefined},
  {amount:calc.amount+1},{basis:undefined},{basis:'UNKNOWN'},{monthlyFeeAmount:2000000,months:2}])
   refused({...signedClaim,calculation:{...calc,...change}});
 for(const change of [{orderId:'other'},{amount:calc.amount+1},{amount:123},{amount:123,resolution},{amount:resolution.amount,resolution:{...resolution,reviewedAt:null}}])
  refused({...signedClaim,...change});
 for(const change of [{basis:'UNKNOWN'},{depositAmount:4000000},{basis:'R4_SIGNED_DEPOSIT',depositAmount:4000000}])
  refused({...claim,calculation:{...claim.calculation,...change}});
});
test('年度结算的核定金额和签约保证金扣收明细一致，不添加旧费用名称',()=>{
 const {subscriptionFinanceView}=require('../src/services/subscriptions');
 const row={id:'summary',orderId:'order',revision:1,sourceHash:hash,kind:'CUSTOMER_BREACH',status:'REVIEWED',canRespond:true,canConfirm:true,
  amounts:{minimumShortfallAmount:0,existingDebtAmount:0,compensationAmount:signedAmount,chargeAmount:signedAmount,depositAppliedAmount:signedAmount,additionalPaymentAmount:0,refundAmount:0},
  lineItems:[{kind:'TERMINATION_COMPENSATION',description:'严重违约履约保证金扣收',amount:signedAmount}]};
 const result={orderId:'order',financials:{paidRentAmount:2830100,paidMonths:1,minimumUnpaidMonths:2,minimumShortfallAmount:5660200,depositAvailableAmount:signedAmount},settlements:[row],previewBlockers:[]};
 const out=subscriptionFinanceView(result,'order').settlements[0];
 assert.equal(out.canConfirm,false);assert.equal(out.canRespond,true);
 assert.ok(out.amountRows.some(r=>r.label==='严重违约核定金额'&&r.value==='¥39,123.56'));
 assert.doesNotMatch(JSON.stringify(out.amountRows),/违约金/);
 assert.equal(out.lineItems[0].description,row.lineItems[0].description);
});

test('事故只展示线下核定与互斥30%计算，任何返回标记均不能打开在线确认',async()=>{
 const accident={...claim,kind:'ACCIDENT',title:'有责事故加速折旧费',amount:29000,calculation:{kind:'ACCELERATED_DEPRECIATION',assessmentAmount:100000,rateBasisPoints:3000,grossAmount:30000,sameLossRecoveredAmount:1000,amount:29000},offlineHandling:{status:'CONFIRMED',handledAt:'2026-12-01T00:00:00Z',note:'线下核对'},billId:'bill'};
 const view=customerChargesView(list(accident),'order').items[0];assert.equal(view.canRespond,false);assert.match(view.formulaText,/30%/);assert.equal(view.billId,null);assert.equal(customerChargesView(list({...accident,status:'EXECUTED'}),'order').items[0].billId,'bill');
 assert.throws(()=>customerChargesView(list({...accident,orderId:'other'}),'order'));assert.throws(()=>customerChargesView(list({...accident,amount:0.5}),'order'));assert.throws(()=>customerChargesView(list({...accident,calculation:{...accident.calculation,grossAmount:60000}}),'order'));
 const h=harness();await assert.rejects(h.make().respondLuxuryCharge('order',accident,'ACCEPTED','已核对'));assert.equal(h.calls.length,0);
});

test('费用源冲突须读取后再办，证据仅从本单受控接口下载且换号不打开',async()=>{
 const h=harness();h.replies.push(o=>o.success({statusCode:409,data:{code:'CLAIM_STATE',message:'来源已变化'}}));await assert.rejects(h.make().respondLuxuryCharge('order',claim,'OBJECTED','来源不一致'));assert.equal(h.make().luxuryChargePending('order').phase,'refresh');
 h.replies.push(list(claim));await h.make().refreshLuxuryCustomerCharges('order');assert.equal(h.make().luxuryChargePending('order'),null);
 let opened=0,download;
 const evidence={...claim,evidence:[{id:'file',name:'依据.pdf',mimeType:'application/pdf',url:'https://outside.invalid/file'}]},storage=new Map([['s',{token:'t',customer:{id:'c'},expiresAt:'2099-01-01'}]]);
 const platform={getStorageSync:k=>storage.get(k),setStorageSync:(k,v)=>storage.set(k,v),removeStorageSync:k=>storage.delete(k),downloadFile(o){download=o;storage.set('s',{token:'n',customer:{id:'next'},expiresAt:'2099-01-01'});o.success({statusCode:200,tempFilePath:'local',header:{'content-type':'application/pdf'}});},openDocument(){opened++;}};
 const api=createCustomerChargesApi({appId:'wxc7275031f0e23983',storageKey:'s',apiBase:'https://local.invalid'},o=>o.success({statusCode:200,data:list(evidence)}),platform);
 await assert.rejects(api.openLuxuryChargeEvidence('order','claim','file'),/变化/);assert.equal(opened,0);assert.equal(download.url,'https://local.invalid/api/customer/luxury/subscriptions/order/customer-charges/claim/files/file');assert.equal(download.header.Authorization,'Bearer t');assert.equal(download.header['X-Miniapp-Appid'],'wxc7275031f0e23983');
});
test('严重违约回应持久保留原意见，POST成功后的失败只重读本单',async()=>{
 const h=harness(),accepted={...claim,revision:3,status:'READY',canRespond:false,customerDecision:'ACCEPTED',customerReason:'已核对本版'};
 await assert.rejects(h.make().respondLuxuryCharge('order',claim,'ACCEPTED','已核对本版'));
 h.replies.push(accepted,null);await assert.rejects(h.make().respondLuxuryCharge('order',claim,'OBJECTED','更改意见'));
 assert.deepEqual(h.calls[0].data,h.calls[1].data);h.replies.push(list(accepted));await h.make().respondLuxuryCharge('order',null,null,null);
 assert.deepEqual(h.calls.map(c=>c.method),['POST','POST','GET','GET']);assert.equal(h.make().luxuryChargePending('order'),null);
});
test('跨单回执不确认成功，换号后清理旧待办，不打开外部证据链接',async()=>{
 const h=harness();h.replies.push({...claim,orderId:'foreign',revision:3,customerDecision:'ACCEPTED',customerReason:'核对'});
 await assert.rejects(h.make().respondLuxuryCharge('order',claim,'ACCEPTED','核对'));assert.equal(h.make().luxuryChargePending('order').phase,'unknown');
 h.storage.set('s',{token:'new',customer:{id:'other'},expiresAt:'2099-01-01'});assert.equal(h.make().luxuryChargePending('order'),null);
 h.replies.push(o=>{h.storage.set('s',{token:'third',customer:{id:'third'},expiresAt:'2099-01-01'});o.success({statusCode:200,data:list(claim)});});await assert.rejects(h.make().getLuxuryCustomerCharges('order'),/变化/);
});
test('合法收回仅提供本单事实展示，不透传内部操作权限',()=>{
 const recovery={id:'r',orderId:'order',segmentId:'seg',handoverId:'h',terminationId:'t',sourceHash:hash,revision:1,status:'COMPLETED',receivedAt:'2026-12-02T00:00:00Z',readingKm:20000,canReview:true,createdBy:'internal'};
 const result=recoveriesView({orderId:'order',items:[recovery]},'order').items[0];assert.equal('canReview' in result,false);assert.equal('createdBy' in result,false);assert.match(result.statusText,/核验/);assert.throws(()=>recoveriesView({orderId:'order',items:[{...recovery,orderId:'other'}]},'order'));
});

test('严重违约年度结算走独立意见入口，异议回执完整回读且不套用普通确认',async()=>{
 const {createSubscriptionApi,subscriptionFinanceView}=require('../src/services/subscriptions'),h=harness(),calls=[],replies=[];
 const platform={getStorageSync:k=>h.storage.get(k),setStorageSync:(k,v)=>h.storage.set(k,v),removeStorageSync:k=>h.storage.delete(k)},make=()=>createSubscriptionApi({storageKey:'s',apiBase:'https://local.invalid'},o=>{calls.push(o);const r=replies.shift();r?o.success({statusCode:200,data:r}):o.fail();},platform);
 const row={id:'annual',orderId:'order',revision:2,sourceHash:hash,kind:'CUSTOMER_BREACH',status:'REVIEWED',canRespond:true,canConfirm:true,amounts:{minimumShortfallAmount:0,existingDebtAmount:10000,compensationAmount:4000000,chargeAmount:4000000,depositAppliedAmount:4000000,additionalPaymentAmount:10000,refundAmount:0},lineItems:[{kind:'EXISTING_BILL',billId:'prior',description:'已履行费用',amount:10000}]};
 const result={orderId:'order',financials:{paidRentAmount:2000000,paidMonths:1,minimumUnpaidMonths:2,minimumShortfallAmount:4000000,depositAvailableAmount:4000000},settlements:[row],previewBlockers:[]};
 assert.equal(subscriptionFinanceView(result,'order').settlements[0].canConfirm,false);assert.match(subscriptionFinanceView(result,'order').settlements[0].kindText,/严重违约/);
 await assert.rejects(make().confirmLuxurySettlement('order',row));assert.equal(calls.length,0);
 await assert.rejects(make().respondLuxurySettlement('order',row,'OBJECTED','核对重复收费'));const receipt={...row,revision:3,customerDecision:'OBJECTED',customerReason:'核对重复收费'};replies.push(receipt,null);await assert.rejects(make().respondLuxurySettlement('order',row,'ACCEPTED','修改意见'));assert.deepEqual(calls[0].data,calls[1].data);
 replies.push({...result,settlements:[receipt]});await make().respondLuxurySettlement('order',null,null,null);assert.deepEqual(calls.map(c=>c.method),['POST','POST','GET','GET']);assert.match(calls[0].url,/\/settlements\/annual\/respond$/);
});
