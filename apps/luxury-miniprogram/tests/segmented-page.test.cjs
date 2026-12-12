const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
function helper(services){const load=file=>{const ctx={module:{exports:{}},require:n=>n.includes('services')?services:n==='./customer-charge-page'?load('customer-charge-page.js'):{go(){},confirm:async()=>true}};vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/utils',file),'utf8'),ctx);return ctx.module.exports;};return load('segmented-order-page.js');}
test('legacy order never fetches annual data and a revoked session cannot preserve private annual records',async()=>{
 let calls=0;const h=helper({refreshLuxurySubscription:async()=>{calls++;throw Object.assign(Error('expired'),{statusCode:401});}});
 assert.equal((await h.readSegmentedOrder({mainCarSchema:'LUXURY_MAINCAR_V1'},'o')).luxurySubscription,null);assert.equal(calls,0);
 await assert.rejects(h.readSegmentedOrder({mainCarSchema:'LUXURY_MAINCAR_SEGMENTED_V1'},'o'),/expired/);
});
test('account switch during confirmation clears visible finance and order facts',async()=>{
 let owner='a';const h=helper({luxurySubscriptionOwner:()=>owner,luxuryFinancePending:()=>null,confirmLuxurySettlement:async()=>{owner='b';}});
 const page={data:{id:'o',record:{id:'o'},luxurySubscription:{id:'s'},luxuryFinance:{settlements:[{id:'settlement',canConfirm:true,amountRows:[]}]}},setData(v){Object.assign(this.data,v);},reload:async()=>{throw Error('must not read for new account');}};
 await h.methods.luxuryFinanceAction.call(page,{currentTarget:{dataset:{id:'settlement'}}});assert.equal(page.data.record,null);assert.equal(page.data.luxuryFinance,null);assert.equal(page.data.busy,false);
});

test('responsibility account switch clears bank form and does not reload the previous customer',async()=>{
 let owner='a';const h=helper({luxurySubscriptionOwner:()=>owner,responsibilityPending:()=>null,responsibilityCommand:async()=>{owner='b';}});
 const page={data:{id:'o',record:{id:'o'},luxuryResponsibilities:[{segmentId:'s',settlement:{id:'r',canBindAccount:true}}],luxuryAccountName:'本人',luxuryAccountNumber:'6222000000001234',luxuryAccountAccepted:true},setData(v){Object.assign(this.data,v);},reload:async()=>{throw Error('must not read for another account');}};
 await h.methods.luxuryResponsibilityAction.call(page,{currentTarget:{dataset:{segment:'s',kind:'payout-account'}}});assert.equal(page.data.luxuryAccountNumber,'');assert.equal(page.data.luxuryAccountName,'');assert.equal(page.data.luxuryResponsibilities.length,0);assert.equal(page.data.record,null);
});

test('serious breach annual settlement submits its explicit opinion and does not use ordinary confirmation',async()=>{
 let ordinary=0,response=null,reload=0;const h=helper({luxurySubscriptionOwner:()=> 'a',luxuryFinancePending:()=>null,confirmLuxurySettlement:async()=>{ordinary++;},respondLuxurySettlement:async(...args)=>{response=args;}});
 const settlement={id:'s',kind:'CUSTOMER_BREACH',canRespond:true,amountRows:[{label:'严重违约违约金',value:'¥40,000.00'}]},page={data:{id:'o',luxuryFinance:{settlements:[settlement]},luxurySettlementReasons:{s:'请核对冲抵依据'}},setData(v){Object.assign(this.data,v);},reload:async()=>{reload++;}};
 await h.methods.luxuryFinanceAction.call(page,{currentTarget:{dataset:{id:'s',decision:'OBJECTED'}}});assert.equal(ordinary,0);assert.equal(response[0],'o');assert.equal(response[1],settlement);assert.equal(response[2],'OBJECTED');assert.equal(response[3],'请核对冲抵依据');assert.equal(reload,1);
});
