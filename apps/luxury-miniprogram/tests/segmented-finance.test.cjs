const test=require('node:test'),assert=require('node:assert/strict');
const {subscriptionFinanceView}=require('../src/services/subscriptions');
test('解除的已用月费、月费退款和保证金分别核对，不重复显示承诺补款',()=>{
 const amounts={minimumShortfallAmount:7799800,existingDebtAmount:0,compensationAmount:3899900,chargeAmount:3899900,
  depositAppliedAmount:3899900,additionalPaymentAmount:0,refundAmount:3899900,performedRentAmount:1299967,rentRefundAmount:2599933};
 const row={orderId:'o',id:'s',kind:'VOLUNTARY_TERMINATION',revision:1,status:'REVIEWED',sourceHash:'a'.repeat(64),amounts};
 const body={orderId:'o',financials:{paidRentAmount:3899900,paidMonths:1,minimumUnpaidMonths:2,
  minimumShortfallAmount:7799800,depositAvailableAmount:7799800},settlements:[row],previewBlockers:[]};
 const view=subscriptionFinanceView(body,'o');
 assert.equal(view.hasExitRent,true);
 const adjusted={...amounts,exitMileageAmount:45000,exitMileageAddedKm:30,exitMileagePriceAmount:1500,
  exitMileageAllowanceKm:667,exitMileageBilledKm:0,exitMileageUsedKm:697,chargeAmount:3944900,
  depositAppliedAmount:3944900,refundAmount:3854900};
 const verified={...body,settlements:[{...row,amounts:adjusted}]};
 const sample=subscriptionFinanceView(verified,'o').settlements[0];
 assert.equal(sample.amountRows.find(r=>r.label==='末月新增超里程费').value,'¥450.00');
 assert.match(sample.exitMileageText,/697 公里.*667 公里.*0 公里.*30 公里.*15\.00/);
 for(const m of [{exitMileageAmount:0},{exitMileageAmount:undefined},{exitMileageAllowanceKm:668},
  {exitMileageUsedKm:-1},{exitMileageBilledKm:30},{exitMileageAddedKm:30.5},{exitMileagePriceAmount:1501},
  {chargeAmount:3899900},{performedRentAmount:undefined,rentRefundAmount:undefined}]){
  assert.throws(()=>subscriptionFinanceView({...body,settlements:[{...row,amounts:{...adjusted,...m}}]},'o'));
 }
 const rows=new Map(view.settlements[0].amountRows.map(r=>[r.label,r.value]));
 assert.equal(rows.get('已用订阅费'),'¥12,999.67');
 assert.equal(rows.get('应退订阅费'),'¥25,999.33');
 assert.equal(rows.get('应退保证金余额'),'¥38,999.00');
 assert.ok(!rows.has('最低承诺尚未付足')&&!rows.has('本次应收'));
 for(const change of [{rentRefundAmount:0.3},{rentRefundAmount:-1},{performedRentAmount:undefined},{performedRentAmount:2147483648}]){
  const v={...body,settlements:[{...row,amounts:{...amounts,...change}}]};
  assert.throws(()=>subscriptionFinanceView(v,'o'));
 }
 assert.throws(()=>subscriptionFinanceView({...body,settlements:[{...row,kind:'MATURITY'}]},'o'));
});
test('customer settlement facts retain precise order and do not accept fractional cents',()=>{const v={orderId:'o',financials:{paidRentAmount:2000000,paidMonths:1,minimumUnpaidMonths:2,minimumShortfallAmount:4000000,depositAvailableAmount:4000000},settlements:[{id:'s',orderId:'o',revision:1,kind:'MATURITY',status:'REVIEWED',sourceHash:'a'.repeat(64),canConfirm:true,amounts:{minimumShortfallAmount:4000000,compensationAmount:0,chargeAmount:4000000,depositAppliedAmount:4000000,additionalPaymentAmount:0,refundAmount:0,refundWorkingDays:7},deadline:null}],previewBlockers:[]};assert.equal(subscriptionFinanceView(v,'o').settlements[0].amountRows.length,6);assert.throws(()=>subscriptionFinanceView(v,'foreign'));assert.throws(()=>subscriptionFinanceView({...v,settlements:[{...v.settlements[0],orderId:'foreign'}]},'o'));assert.throws(()=>subscriptionFinanceView({...v,financials:{...v.financials,depositAvailableAmount:1.5}},'o'));});

test('confirmation retry freezes hash and performs only readback after accepted receipt',async()=>{
 const {createSubscriptionApi}=require('../src/services/subscriptions');const db=new Map([['s',{token:'t',customer:{id:'c'},expiresAt:'2099-01-01'}]]),calls=[],replies=[];
 const api=createSubscriptionApi({storageKey:'s',apiBase:'https://local.invalid'},o=>{calls.push(o);const r=replies.shift();if(r)o.success({statusCode:200,data:r});else o.fail();},{getStorageSync:k=>db.get(k),setStorageSync:(k,v)=>db.set(k,v),removeStorageSync:k=>db.delete(k)});
 const original={id:'s',orderId:'o',revision:2,sourceHash:'a'.repeat(64),canConfirm:true},confirmed={...original,revision:3,canConfirm:false,status:'REVIEWED',amounts:{minimumShortfallAmount:0,compensationAmount:0,chargeAmount:0,depositAppliedAmount:2000000,additionalPaymentAmount:0,refundAmount:2000000}};
 await assert.rejects(api.confirmLuxurySettlement('o',original));replies.push(confirmed,null);await assert.rejects(api.confirmLuxurySettlement('o',{...original,sourceHash:'b'.repeat(64)}));assert.deepEqual(calls[0].data,calls[1].data);
 replies.push({orderId:'o',financials:{paidRentAmount:6000000,paidMonths:3,minimumUnpaidMonths:0,minimumShortfallAmount:0,depositAvailableAmount:4000000},settlements:[confirmed],previewBlockers:[]});await api.confirmLuxurySettlement('o',null);assert.deepEqual(calls.map(c=>c.method),['POST','POST','GET','GET']);assert.equal(api.luxuryFinancePending('o'),null);
});

test('scene early-return finance requires exact booking and actual charge days',()=>{
 const {earlyFinanceView}=require('../src/services/subscriptions');const v={orderId:'o',bookingId:'scene',revision:1,sourceHash:'a'.repeat(64),confirmed:{confirmedDays:5,dailyUpgradeFen:20000,confirmedTransportFen:10000,confirmedTotalFen:190000,actualStartAt:1000,actualReturnAt:10000},settlement:null};
 assert.equal(earlyFinanceView(v,'o','scene').confirmedDays,5);assert.throws(()=>earlyFinanceView(v,'o','foreign'));
 assert.throws(()=>earlyFinanceView({...v,settlement:{id:'s',orderId:'o',bookingId:'scene',revision:1,sourceHash:'a'.repeat(64),amounts:{chargedDays:3,serviceFeeFen:80000,upgradeFen:60000,transportFen:0,totalFen:140000,reductionAmount:0.5}}},'o','scene'));
});

test('a publishable annual settlement cannot omit a monetary line',()=>{
 const v={orderId:'o',financials:{paidRentAmount:0,paidMonths:0,minimumUnpaidMonths:3,minimumShortfallAmount:6000000,depositAvailableAmount:0},settlements:[{id:'s',orderId:'o',revision:1,sourceHash:'a'.repeat(64),amounts:{refundAmount:0}}],previewBlockers:[]};assert.throws(()=>subscriptionFinanceView(v,'o'));
});

test('transport evidence uses the owned finance endpoint and cannot open after account replacement',async()=>{
 const {createSubscriptionApi}=require('../src/services/subscriptions');const db=new Map([['s',{token:'t',customer:{id:'c'},expiresAt:'2099-01-01'}]]);let download=null,opened=0;
 const v={orderId:'o',bookingId:'scene',revision:1,sourceHash:'a'.repeat(64),confirmed:{confirmedDays:5,dailyUpgradeFen:0,confirmedTransportFen:0,confirmedTotalFen:80000,actualStartAt:1000,actualReturnAt:10000},settlement:{id:'settlement',orderId:'o',bookingId:'scene',revision:1,sourceHash:'a'.repeat(64),status:'REVIEWED',amounts:{chargedDays:3,serviceFeeFen:80000,upgradeFen:0,transportFen:0,totalFen:80000,reductionAmount:0},evidence:[{id:'file',name:'运输凭据.pdf',mimeType:'application/pdf',url:'https://untrusted.invalid'}]}};
 const platform={getStorageSync:k=>db.get(k),setStorageSync:(k,v)=>db.set(k,v),removeStorageSync:k=>db.delete(k),downloadFile:o=>{download=o;db.set('s',{token:'new',customer:{id:'new'},expiresAt:'2099-01-01'});o.success({statusCode:200,tempFilePath:'/temp.pdf'});},openDocument:()=>opened++};
 const api=createSubscriptionApi({appId:'wxc7275031f0e23983',storageKey:'s',apiBase:'https://local.invalid'},o=>o.success({statusCode:200,data:v}),platform);await assert.rejects(api.openLuxuryEarlyEvidence('o','scene','file'),/变化/);assert.equal(download.url,'https://local.invalid/api/customer/luxury/subscriptions/o/scenes/scene/early-return-finance/evidence/file');assert.equal(download.header.Authorization,'Bearer t');assert.equal(download.header['X-Miniapp-Appid'],'wxc7275031f0e23983');assert.equal(opened,0);
});

test('直订到期无需退款时只用服务端明确的自动结算状态，不催重复确认',()=>{
 const orderId='MC20261218AABBCC0011223344';
 const amounts={minimumShortfallAmount:7799800,existingDebtAmount:0,compensationAmount:0,chargeAmount:7799800,
  depositAppliedAmount:7799800,additionalPaymentAmount:0,refundAmount:0};
 const row={orderId,id:'s',kind:'MATURITY',revision:1,status:'REVIEWED',sourceHash:'b'.repeat(64),amounts,
  canConfirm:true,automaticMaturity:true};
 const read=(patch={},id=orderId)=>subscriptionFinanceView({orderId:id,financials:{paidRentAmount:3899900,paidMonths:1,
  minimumUnpaidMonths:2,minimumShortfallAmount:7799800,depositAvailableAmount:7799800},
  settlements:[{...row,...patch,orderId:id}],previewBlockers:[]},id).settlements[0];
 assert.equal(read().canConfirm,false);
 assert.match(read().statusText,/平台办理到期结算/);
 assert.ok(read({automaticMaturity:false}).canConfirm);
 assert.ok(read({},'legacy').canConfirm);
 assert.ok(read({kind:'PROVIDER_TERMINATION'}).canConfirm);
 assert.ok(read({amounts:{...amounts,refundAmount:1}}).canConfirm);
 assert.equal(read({status:'EXECUTED',canConfirm:false}).statusText,'已执行，退补以实际到账为准');
});

test('直订结算异议与复核状态按原单回读，不误报为待客户确认',()=>{
 const orderId='MC20261218AABBCC0011223344';
 const row={orderId,id:'s',kind:'CUSTOMER_BREACH',customerDecision:'OBJECTED',revision:3,status:'REVIEWED',
  sourceHash:'b'.repeat(64),amounts:{minimumShortfallAmount:0,existingDebtAmount:0,compensationAmount:100,
   chargeAmount:100,depositAppliedAmount:100,additionalPaymentAmount:0,refundAmount:0}};
 const read=resolution=>subscriptionFinanceView({orderId,settlements:[{...row,resolution}],previewBlockers:[],
  financials:{paidRentAmount:100,paidMonths:1,minimumUnpaidMonths:0,minimumShortfallAmount:0,
  depositAvailableAmount:100}},orderId).settlements[0];
 assert.equal(read(null).statusText,'结算异议处理中');
 assert.equal(read({reviewedAt:'2026-12-20T02:07:10Z'}).statusText,'处理结果已复核，等待平台办理结算');
});
