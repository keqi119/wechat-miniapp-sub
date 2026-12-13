import test from 'node:test';
import assert from 'node:assert/strict';
import {runScenarioJourney} from './luxury-scenario-fulfillment-fixture';

test('R4 primary customer scene shares only the signed upgrade on actual return under original C03',{skip:process.env.NODE_ENV!=='test'},async t=>{
 await runScenarioJourney(t,'END_SEGMENT',async({h,db,order,main,scene,booking,out,endAt,physical,refreshTestIdentity})=>{
  const bill=await db.bill.findUniqueOrThrow({where:{scenarioQuoteId:out.activeQuoteId},include:{payments:true}});
  const row=await db.partnerAgreementVehicle.findUniqueOrThrow({where:{vehicleId:scene.vehicleId}});
  const ref={agreementVersionId:row.agreementVersionId,vehicleId:scene.vehicleId,assignmentId:scene.id};
  const path=(ownerId=row.ownerId,extra={})=>'/admin/partners/'+ownerId+'/scene-rent?'+new URLSearchParams({...ref,...extra});
  const load=()=>h.get(path());
  assert.equal(bill.amount,320009);assert.equal(bill.status,'PAID');
  t.mock.timers.setTime(+endAt+60000);await refreshTestIdentity();
  await physical('RETURN',null,8350);
  const entries=()=>db.partnerRevenueEvent.findMany({where:{orderId:order.id},orderBy:{id:'asc'}});
  const initial=await entries();
  const snapshot=await load(),[line]=snapshot.result.lines;
  assert.equal(snapshot.vehicleId,scene.vehicleId);assert.notEqual(snapshot.vehicleId,main.id);
  assert.equal(snapshot.orderId,order.id);assert.equal(snapshot.assignmentId,scene.id);
  assert.equal(snapshot.partnerRateBps,7600);assert.equal(snapshot.agreementVersionId,row.agreementVersionId);
  assert.equal(snapshot.result.state,'READY');assert.equal(line.kind,'SCENE');assert.equal(line.billId,bill.id);
  assert.equal(line.dailyUpgradeFen,80003);assert.equal(line.chargedDays,3);assert.equal(line.serviceFen,80000);
  assert.equal(line.basisFen,240009);assert.equal(line.partnerFen,182407);assert.equal(line.platformFen,57602);
  assert.match(line.sourceHash,/^[a-f0-9]{64}$/);assert.equal(line.posting.state,'ELIGIBLE');
  const payment=bill.payments.find((p:any)=>p.status==='SUCCEEDED');
  for(const token of [payment.id,payment.providerTransactionId,order.customerId,'receiptHash','customerId','payerOpenId','sourceSnapshot'])
   assert.ok(!JSON.stringify(snapshot).includes(token));
  assert.deepEqual(await load(),snapshot);
  assert.deepEqual(await entries(),initial);
  assert.equal(initial.some((e:any)=>e.paymentId===payment.id),false);
  assert.equal(await db.partnerSettlementLine.count({where:{orderId:order.id}}),0);
  await db.payment.update({where:{id:payment.id},data:{reconciliationRequired:true}});
  assert.deepEqual((await load()).result,{state:'FUNDS'});
  await db.payment.update({where:{id:payment.id},data:{reconciliationRequired:false}});
  assert.deepEqual(await load(),snapshot);
  const {previewSceneRent}=await import('../src/partners/rent-scene-preview');
  const missing=(err:any)=>err?.getResponse?.().error?.code==='NOT_FOUND';
  await assert.rejects(previewSceneRent(db,'other-owner',ref),missing);
  await assert.rejects(previewSceneRent(db,row.ownerId,{...ref,vehicleId:main.id}),missing);
  await assert.rejects(previewSceneRent(db,row.ownerId,{...ref,amountFen:1}),{name:'ZodError'});
  await assert.rejects(previewSceneRent(db,row.ownerId,{...ref,partnerRateBps:5000}),{name:'ZodError'});
 },'CUSTOMER_SCENE',false,3,true,false,{dailyRent:true,signedScene:true});
});
