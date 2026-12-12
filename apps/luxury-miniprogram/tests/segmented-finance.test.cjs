const test=require('node:test'),assert=require('node:assert/strict');
const {subscriptionFinanceView}=require('../src/services/subscriptions');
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
