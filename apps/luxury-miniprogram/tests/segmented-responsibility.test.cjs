const test=require('node:test'),assert=require('node:assert/strict');
const {responsibilityView,createResponsibilityApi}=require('../src/services/responsibility');
const view={id:'s',orderId:'o',segmentId:'s',revision:3,sourceHash:'a'.repeat(64),reason:'PROVIDER_FAULT',actualDeliveryAt:'2027-01-01T00:00:00Z',actualReturnAt:'2027-01-15T00:00:00Z',startedMonths:1,bills:[{id:'b',amount:2000000,sequence:1}],responsibilitySettlementRequired:true,settlement:{id:'r',orderId:'o',segmentId:'s',revision:2,sourceHash:'b'.repeat(64),status:'EXECUTED',canConfirm:false,canBindAccount:true,payoutStatus:'RESERVED',basis:'实际责任、费用和补偿已由双方确认',amounts:{chargedMonths:0,originalRentAmount:2000000,rentReductionAmount:2000000,commitmentCreditAmount:0,retainedRentAmount:0,compensationAmount:50000},evidence:[]}};
test('ordinary responsibility remains separate from voluntary whole-month charges and foreign orders',()=>{const v=responsibilityView(view,'o','s');assert.equal(v.settlement.amountRows.length,5);assert.throws(()=>responsibilityView(view,'foreign','s'));assert.throws(()=>responsibilityView({...view,reason:'CUSTOMER_VOLUNTARY'},'o','s'));});
test('unknown recipient submission persists only a salted fingerprint and retries exact original account',async()=>{
 const db=new Map([['session',{token:'t',customer:{id:'c'},expiresAt:'2099-01-01'}]]),calls=[],replies=[];const platform={getStorageSync:k=>db.get(k),setStorageSync:(k,v)=>db.set(k,structuredClone(v)),removeStorageSync:k=>db.delete(k)};
 const make=()=>createResponsibilityApi({storageKey:'session',apiBase:'https://local.invalid'},o=>{calls.push(o);const r=replies.shift();if(r)o.success({statusCode:200,data:r});else o.fail();},platform);
 const input={accountName:'合成本人',accountNumber:'6222000000001234',accepted:true};await assert.rejects(make().responsibilityCommand('o','s','payout-account',view.settlement,input));assert.ok(!JSON.stringify([...db]).includes(input.accountNumber));assert.ok(!JSON.stringify([...db]).includes(input.accountName));
 const api=make();await assert.rejects(api.responsibilityCommand('o','s','payout-account',view.settlement,{...input,accountNumber:'6222000000009999'}));assert.equal(calls.length,1);
 const result={...view,settlement:{...view.settlement,revision:3,recipient:{maskedNumber:'****1234',recipientHash:'c'.repeat(64)}}};replies.push(result,result);await api.responsibilityCommand('o','s','payout-account',view.settlement,input);assert.deepEqual(calls[0].data,calls[1].data);assert.equal(api.responsibilityPending('s'),null);
});

test('responsibility evidence pins the luxury AppID and owned endpoint, and never opens after account replacement',async()=>{
 const db=new Map([['s',{token:'t',customer:{id:'c'},expiresAt:'2099-01-01'}]]);let download,opened=0;
 const row={...view,settlement:{...view.settlement,evidence:[{id:'file',name:'核定依据.pdf',mimeType:'application/pdf',url:'https://outside.invalid/file'}]}};
 const platform={getStorageSync:k=>db.get(k),setStorageSync:(k,v)=>db.set(k,v),removeStorageSync:k=>db.delete(k),downloadFile(o){download=o;db.set('s',{token:'new',customer:{id:'new'},expiresAt:'2099-01-01'});o.success({statusCode:200,tempFilePath:'/temp.pdf'});},openDocument(){opened++;}};
 const api=createResponsibilityApi({appId:'wxc7275031f0e23983',storageKey:'s',apiBase:'https://local.invalid'},o=>o.success({statusCode:200,data:row}),platform);
 await assert.rejects(api.openResponsibilityEvidence('o','s','file'),/变化/);assert.equal(download.url,'https://local.invalid/api/customer/luxury/subscriptions/o/segments/s/responsibility/files/file');assert.equal(download.header.Authorization,'Bearer t');assert.equal(download.header['X-Miniapp-Appid'],'wxc7275031f0e23983');assert.equal(opened,0);
});
