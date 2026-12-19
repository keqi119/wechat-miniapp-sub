import test from 'node:test';
import assert from 'node:assert/strict';
import {orderView} from '../src/maincar-orders/views';

const owner={orderId:'MC-synthetic',customerId:'buyer'};
const row={...owner,id:owner.orderId,applicationId:'application',phase:'APPROVED',vehicleId:'vehicle',
 monthlyFen:3899900,depositFen:7799800,vehicleSnapshot:{photos:[]},credit:{},reviewSnapshot:{commercialHash:'private-hash'}};
const order={id:row.id,customerId:row.customerId,vehicleId:row.vehicleId,businessKind:'LUXURY_MAINCAR',contractMode:'ELECTRONIC',
 status:'AWAITING_PAYMENT',finalPlanSnapshot:{monthlyFeeAmount:row.monthlyFen,depositAmount:row.depositFen,commercialHash:'private-hash'}};
const rent={...owner,id:'rent-bill',type:'SUBSCRIPTION',sequence:1,amount:row.monthlyFen,paidAmount:0,status:'PENDING',
 payments:[] as any[],adjustments:[],credits:[],segmentReductions:[],depositApplications:[]};
const deposit={...rent,id:'deposit-bill',type:'DEPOSIT',sequence:0,amount:row.depositFen};
function receipt(b:typeof rent,extra:Record<string,unknown>={}){
 return {id:'private-'+b.id,billId:b.id,customerId:row.customerId,amount:b.amount,status:'SUCCEEDED',
  providerTransactionId:'private-channel',reconciliationRequired:false,allocations:[],refunds:[],...extra};
}
function settled(b:typeof rent){
 return {...b,status:'PAID',paidAmount:b.amount,payments:[receipt(b)]};
}
type Options={staff?:boolean;compact?:boolean;checkout?:object;contract?:object;reconciliation?:boolean;job?:any;enabled?:boolean};
async function read(bills:any[],opts:Options={}){
 const tx={
  customer:{findUniqueOrThrow:async()=>({id:row.customerId})},
  order:{findFirstOrThrow:async({where}:any)=>{
   assert.equal(where.id,row.id);assert.equal(where.customerId,row.customerId);assert.equal(where.applicationId,row.applicationId);
   return {...order,...opts.contract};
  }},
  payment:{findFirst:async({where}:any)=>{
   assert.equal(where.bill.orderId,row.id);assert.equal(where.reconciliationRequired,true);
   return opts.reconciliation?{id:'private-reconciliation'}:null;
  }},
  bill:{findMany:async({where,select}:any)=>{
   assert.equal(where.orderId,row.id);assert.deepEqual(where.OR,[{type:'SUBSCRIPTION',sequence:1},{type:'DEPOSIT'}]);
   return select?bills.map(b=>Object.fromEntries(Object.keys(select).map(k=>[k,b[k]]))):bills;
  }},
  mainCarOrderJob:{findUnique:async()=>opts.job??null}
 };
 const old=process.env.LUXURY_MAINCAR_TRANSACTIONS_ENABLED;
 try{
  process.env.LUXURY_MAINCAR_TRANSACTIONS_ENABLED=opts.enabled===false?'false':'true';
  const result=await orderView(tx,{...row,...opts.checkout},opts.staff,opts.compact);
  assert.doesNotMatch(JSON.stringify(result),/private-|rent-bill|deposit-bill|paidAmount|payments|refunds|commercialHash|reconciliationRequired/);
  return result;
 }finally{
  if(old===undefined)delete process.env.LUXURY_MAINCAR_TRANSACTIONS_ENABLED;
  else process.env.LUXURY_MAINCAR_TRANSACTIONS_ENABLED=old;
 }
}
async function blocked(bills:any[],why:RegExp,opts:Options={}){
 const buyer=await read(bills,opts);
 assert.equal(buyer.phase,'EXCEPTION');
 assert.doesNotMatch(buyer.label+buyer.next,/待支付|核对并支付/);
 assert.match(buyer.issue,/请勿重复支付/);
 const staff=await read(bills,{...opts,staff:true});
 assert.equal(staff.phase,buyer.phase);
 assert.match(staff.issue,why);
 assert.doesNotMatch(staff.issue,/两项已核清|首期已核清|首期已收到/);
 assert.ok(!staff.bills?.length);
}
test('直订首期 · 正常两项待付及待渠道回执时仍可回到原支付请求',async()=>{
 for(const bills of [[deposit,rent],inFlight()]){
  for(const staff of [false,true]){
   const v=await read(bills,{staff});
   assert.equal(v.phase,'PENDING_PAYMENT');assert.equal(v.issue,undefined);
   assert.equal(v.fees.totalFen,11699700);
   assert.deepEqual(v.bills,[rent,deposit].map(({type,amount,status})=>({type,amount,status})));
  }
 }
});
test('直订首期 · 缺项或多项不显示合计支付，一笔已收不能称两项已核清',async()=>{
 await blocked([],/首月订阅费.*履约保证金/);
 await blocked([rent],/履约保证金/);
 await blocked([settled(rent)],/履约保证金/);
 await blocked([settled(deposit)],/首月订阅费/);
 await blocked([rent,deposit,deposit],/履约保证金/);
});
test('直订首期 · 合同、金额、归属、期次、作废与未发布分别可查',async()=>{
 await blocked([rent,deposit],/签约方案/,{contract:{finalPlanSnapshot:{...order.finalPlanSnapshot,commercialHash:'changed'}}});
 await blocked([{...rent,amount:rent.amount-1},deposit],/首月订阅费.*金额/);
 await blocked([rent,{...deposit,sequence:1}],/履约保证金.*期次/);
 await blocked([rent,{...deposit,customerId:'other'}],/履约保证金.*归属/);
 await blocked([rent,{...deposit,status:'VOID'}],/履约保证金.*作废/);
 await blocked([{...rent,status:'DRAFT'},deposit],/首月订阅费.*未发布/);
});
test('直订首期 · 单项实收或部分转账只核对原单，列表与详情同一动作',async()=>{
 for(const compact of [false,true]){
  await blocked([settled(rent),deposit],/首月订阅费.*履约保证金/,{compact});
  await blocked([rent,settled(deposit)],/首月订阅费.*履约保证金/,{compact});
  const partial={...rent,paidAmount:15000,payments:[receipt(rent,{amount:15000})]};
  await blocked([partial,deposit],/首月订阅费.*部分/,{compact});
 }
});
test('直订首期 · 账面状态不能替代实收，退款中、冲抵与回执待核分别拦截',async()=>{
 await blocked([{...settled(rent),payments:[]},settled(deposit)],/首月订阅费.*款项/);
 const refund={id:'private-refund',paymentId:receipt(deposit).id,customerId:row.customerId,amount:500,status:'PROCESSING'};
 await blocked([settled(rent),{...settled(deposit),payments:[receipt(deposit,{refunds:[refund]})]}],/履约保证金.*退款/);
 const credit={...owner,billId:rent.id,amount:1,releases:[]};
 await blocked([{...rent,credits:[credit]},deposit],/首月订阅费.*应付/);
 await blocked([rent,deposit],/待核对/,{reconciliation:true});
 await blocked([rent,{...deposit,payments:[receipt(deposit,{reconciliationRequired:true})]}],/履约保证金.*核对/);
});
test('直订首期 · 关闭交易开关时不显示付款动作，已核清的首期不再催付',async()=>{
 await blocked([rent,deposit],/主驾正式交易.*开放/,{enabled:false});
 const v=await read([settled(rent),settled(deposit)],{enabled:false});
 assert.equal(v.phase,'EXCEPTION');assert.match(v.issue,/首期已核清/);assert.match(v.next,/交付/);
 assert.doesNotMatch(v.issue,/交易.*开放/);
});
test('直订首期 · 零保证金只要求首月账单，出现额外保证金则核对',async()=>{
 const opts={checkout:{depositFen:0},contract:{finalPlanSnapshot:{...order.finalPlanSnapshot,depositAmount:0}}};
 assert.equal((await read([rent],opts)).phase,'PENDING_PAYMENT');
 assert.doesNotMatch((await read([settled(rent)],opts)).issue,/两项/);
 await blocked([rent,deposit],/履约保证金/,opts);
});
test('直订首期 · 审核前和终态均不进入首期收款判断',async()=>{
 const v=await read([],{checkout:{phase:'PENDING_REVIEW'}});
 assert.equal(v.phase,'PENDING_REVIEW');
 assert.equal((await read([],{contract:{status:'COMPLETED'}})).phase,'COMPLETED');
});
function inFlight(){
 const receiptTotal=rent.amount+deposit.amount;
 const first=receipt(rent,{status:'PENDING',providerTransactionId:null,receiptTotal});
 const linked=receipt(deposit,{status:'PENDING',providerTransactionId:null,receiptTotal,receiptPaymentId:first.id});
 return [{...rent,payments:[first]},{...deposit,payments:[linked]}];
}
test('直订首期 · 失配的原支付请求、已全额退款、重复实收不能提示再次合计支付',async()=>{
 const [r,d]=inFlight();
 await blocked([r,deposit],/支付请求/);
 await blocked([rent,d],/支付请求/);
 const returned={id:'private-return',paymentId:receipt(rent).id,customerId:row.customerId,amount:rent.amount,
  status:'SUCCEEDED',providerRefundId:'private-returned',succeededAt:new Date()};
 await blocked([{...rent,payments:[receipt(rent,{refunds:[returned]})]},deposit],/首月订阅费.*退款/);
 const duplicate=receipt(rent,{id:'private-second',providerTransactionId:'private-second-txn'});
 await blocked([{...settled(rent),payments:[receipt(rent),duplicate]},settled(deposit)],/首月订阅费.*款项/);
});
test('直订首期 · 交付核对不误报保险或泄漏内部任务信息',async()=>{
 const bills=[settled(rent),settled(deposit)];
 const job={phase:'RETRY',lastError:'MAINCAR_DELIVERY_SOURCE'};
 assert.match((await read(bills,{staff:true,job})).issue,/待交车辆与已签方案/);
 assert.doesNotMatch((await read(bills,{job})).issue,/待交车辆与已签方案|MAINCAR_DELIVERY_SOURCE/);
 const unknown=await read(bills,{staff:true,job:{phase:'RETRY',lastError:'private-provider-code'}});
 assert.doesNotMatch(unknown.issue,/保障缺口|保险失效/);
 const compact=await read(bills,{staff:true,compact:true,job});
 assert.match(compact.issue,/已核清/);
});
test('直订首期 · 交易关闭与具体账单问题分别说明，不将关闭误报成核销异常',async()=>{
 const view=await read([rent,deposit],{enabled:false});
 assert.equal(view.label,'支付暂未开放');
 assert.match(view.issue,/暂未开放/);
 const staff=await read([rent,{...deposit,status:'VOID'}],{staff:true,enabled:false});
 assert.match(staff.issue,/履约保证金.*作废/);
 assert.match(staff.issue,/主驾正式交易.*开放/);
 const paid=await read([settled(rent),settled(deposit)],{staff:true,enabled:false});
 assert.doesNotMatch(paid.issue,/支付暂未开放|主驾正式交易/);
});
test('直订首期 · 合计实收的主从凭据须属于同一渠道交易',async()=>{
 const [r,d]=inFlight().map(b=>({...b,paidAmount:b.amount,status:'PAID',payments:[{...b.payments[0],status:'SUCCEEDED',providerTransactionId:'private-same'}]}));
 assert.match((await read([r,d])).issue,/首期已核清/);
 for(const patch of [{receiptPaymentId:'wrong'},{receiptTotal:10},{providerTransactionId:'private-other'}]){
  await blocked([r,{...d,payments:[{...d.payments[0],...patch}]}],/合计收款凭据/);
 }
});
test('直订首期 · 交付条件未能核实时不给出未经证实的阻断原因',async()=>{
 const v=await read([settled(rent),settled(deposit)],{staff:true,job:{phase:'RETRY',lastError:'DELIVERY_CONDITIONS_PENDING'}});
 assert.match(v.issue,/尚未核实/);
 assert.doesNotMatch(v.issue,/保险|档期|收款异常|undefined|TypeError/);
});
