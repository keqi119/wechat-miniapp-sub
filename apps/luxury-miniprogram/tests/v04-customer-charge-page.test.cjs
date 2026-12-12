const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
function helper(services){const ctx={module:{exports:{}},require:n=>n.includes('services')?services:{confirm:async()=>true}};vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/utils/customer-charge-page.js'),'utf8'),ctx);return ctx.module.exports;}
test('费用或收回读取失败各自呈现，旧合同无新增待办，失效会话继续交统一隐私清理',async()=>{
 const h=helper({refreshLuxuryCustomerCharges:async()=>{throw Error('费用读取失败');},getLuxuryRecoveries:async()=>({orderId:'o',items:[]}),luxuryChargePending:()=>null});
 const r=await h.readCustomerChargeSections('o');assert.equal(r.luxuryCharges,null);assert.equal(r.luxuryChargesError,'费用读取失败');assert.equal(r.luxuryRecoveries.orderId,'o');
 const old=helper({refreshLuxuryCustomerCharges:async()=>{throw Object.assign(Error('旧合同'),{code:'CUSTOMER_CLAIM_CONTRACT_REQUIRED'});},getLuxuryRecoveries:async()=>{throw Object.assign(Error('旧合同'),{code:'CUSTOMER_CLAIM_CONTRACT_REQUIRED'});},luxuryChargePending:()=>null});assert.equal((await old.readCustomerChargeSections('o')).luxuryChargesError,'');
 const expired=helper({refreshLuxuryCustomerCharges:async()=>{throw Object.assign(Error('过期'),{statusCode:401});},getLuxuryRecoveries:async()=>({items:[]})});await assert.rejects(expired.readCustomerChargeSections('o'),/过期/);
});
test('严重违约意见失败保留本单原请求；账号替换清除核定、意见、结算和收款表单',async()=>{
 let owner='a',pending=null,mode='fail',reload=0,calls=0;const h=helper({luxurySubscriptionOwner:()=>owner,luxuryChargePending:()=>pending,respondLuxuryCharge:async()=>{calls++;if(mode==='fail'){pending={id:'c',phase:'unknown',body:{decision:'OBJECTED',reason:'核对重复'}};throw Error('网络中断');}owner='b';}});
 const p={data:{id:'o',luxuryCharges:{items:[{id:'c',kind:'SERIOUS_BREACH',canRespond:true,title:'费用',amountText:'¥10.00',formulaText:'两个月'}]},luxuryChargeReasons:{c:'核对重复'},luxurySettlementReasons:{s:'旧意见'},luxuryFinance:{old:true},luxuryRecoveries:{old:true},record:{id:'o'},luxuryAccountNumber:'622200001234',luxuryAccountName:'旧客户'},setData(v){Object.assign(this.data,v);},reload:async()=>{reload++;}};
 await h.methods.luxuryChargeAction.call(p,{currentTarget:{dataset:{id:'c',decision:'OBJECTED'}}});assert.equal(p.data.luxuryChargeActionError,'网络中断');assert.equal(p.data.luxuryChargePending,pending);assert.equal(reload,0);
 mode='switch';await h.methods.luxuryChargeAction.call(p,{currentTarget:{dataset:{id:'other',decision:'ACCEPTED'}}});assert.equal(calls,2);assert.equal(p.data.luxuryCharges,null);assert.equal(p.data.luxuryRecoveries,null);assert.equal(p.data.luxuryFinance,null);assert.equal(Object.keys(p.data.luxurySettlementReasons).length,0);assert.equal(p.data.luxuryAccountNumber,'');assert.equal(p.data.record,null);assert.equal(reload,0);
});
test('事故不能触发在线意见，页面不向内部收回接口提交命令',async()=>{
 let calls=0;const h=helper({luxurySubscriptionOwner:()=> 'a',luxuryChargePending:()=>null,respondLuxuryCharge:async()=>{calls++;}}),p={data:{id:'o',luxuryCharges:{items:[{id:'c',kind:'ACCIDENT',canRespond:true}]},luxuryChargeReasons:{c:'确认'}},setData(v){Object.assign(this.data,v);}};
 await h.methods.luxuryChargeAction.call(p,{currentTarget:{dataset:{id:'c',decision:'ACCEPTED'}}});assert.equal(calls,0);assert.match(p.data.luxuryChargeActionError,/核对/);assert.equal(Object.keys(h.methods).some(k=>/recover|complete/i.test(k)),false);
});
