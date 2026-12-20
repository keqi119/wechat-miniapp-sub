import assert from 'node:assert/strict';

type State='PENDING'|'PARTIAL'|'REFUNDED'|'NO_REFUND';
export async function checkRefundProgress(h:any,customer:any,orderId:string,kind:string,state:State,
 rentDue:number,rentRefunded:number,depositDue:number,depositRefunded:number,applied:number,closed=false){
 const url='/luxury/maincar-orders/'+orderId;
 const buyer=await h.get('/customer'+url,customer),desk=await h.get('/admin'+url);
 const expected={orderId,kind,state,depositAppliedFen:applied,
  rent:{dueFen:rentDue,refundedFen:rentRefunded},deposit:{dueFen:depositDue,refundedFen:depositRefunded},
  remainingFen:rentDue+depositDue-rentRefunded-depositRefunded};
 for(const row of [buyer,desk]){
  assert.equal(row.orderId,orderId);
  assert.equal(row.phase,closed?'COMPLETED':'SETTLING');
  assert.deepEqual(row.refundProgress,expected,'主驾原单应按核实的回执区分订阅费和保证金退款');
  if(!closed&&state==='REFUNDED')assert.match(row.next,/结清核对/);
  assert.equal(row.fees.totalFen,11699700);
  assert.equal(row.fees.depositFen,7799800);
 }
 assert.equal(buyer.next,desk.next);
}


export async function checkSettlementStep(h:any,customer:any,orderId:string,step:'CUSTOMER'|'PLATFORM'|'AUTO'){
 const url='/luxury/maincar-orders/'+orderId;
 const buyer=await h.get('/customer'+url,customer),desk=await h.get('/admin'+url);
 for(const row of [buyer,desk]){
  assert.equal(row.orderId,orderId);
  assert.equal(row.refundProgress,undefined,'核对前不预告实际退款');
  assert.doesNotMatch(row.next,/预约恢复|款项已退/);
  assert.equal(row.label,step==='CUSTOMER'?'待核对结算':'待平台结算');
  assert.match(row.next,step==='CUSTOMER'?/核对.*结算明细/:step==='PLATFORM'?/已确认.*平台/:/平台.*到期结算/);
 }
 assert.equal(buyer.phase,desk.phase);
 assert.equal(buyer.next,desk.next);
 const path='/luxury/maincar-orders?q='+orderId;
 for(const list of [await h.get('/customer'+path,customer),await h.get('/admin'+path)]){
  assert.equal(list.total,1);
  const item=list.items[0];
  assert.equal(item.id,orderId);
  assert.equal(item.label,buyer.label,'原单和订单列表的结算提示应一致');
  assert.equal(item.phase,buyer.phase);
  assert.equal(item.settlementStep,buyer.settlementStep);
  assert.equal(item.next,buyer.next);
  assert.equal(item.refundProgress,undefined);
 }
}
