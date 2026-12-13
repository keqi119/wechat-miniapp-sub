import {transferJourney} from './luxury-blindbox-transfer-fixture';
import {cancellationJourney} from './luxury-blindbox-cancellation-fixture';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import type {LuxuryBlindBoxCustody} from '@prisma/client';
import {assertBusinessRoute,scopedRecordWhere} from '../src/business-scope/routes';
import {BillingService} from '../src/billing/billing';
import {sweepDesignationOffers} from '../src/luxury-blindbox/designation-offers';
import {readAnnualBlindBoxHolds} from '../src/luxury-scenarios/annual-inventory-blindbox';
import type {JourneyHarness} from './seven-module-journey-fixtures';

export async function checkoutJourney(h:JourneyHarness,used:LuxuryBlindBoxCustody,customer:any,other:any,mode:'PAY'|'EXPIRED'|'DELIVER'|'LATE',
 self:string,signingId:string,d:any,ctx?:import('node:test').TestContext,flows?:import('./luxury-blindbox-transfer-fixture').RecoveryFlows){
 const {orderId,customerId}=used,offerId=d.offerId,member=self+'/checkout',path=self.split('/'+d.designationId+'/offers/')[0];
 const command={signingId,fingerprint:d.fingerprint,idempotencyKey:randomUUID()};
 await h.reject(member,command,other,'NOT_FOUND');
 await h.reject(member,{...command,amountFen:1},customer,'VALIDATION');
 await h.reject(member,{...command,fingerprint:'f'.repeat(64)},customer,'BLIND_BOX_DESIGNATION_SIGNING_CHANGED');
 assert.equal((await h.get(self+'/signing',customer)).signing.canPay,true);
 const [created,again]=await Promise.all([h.post(member,command,customer),h.post(member,command,customer)]);
 assert.deepEqual(created,again);
 assert.deepEqual(await h.post(member,{...command,idempotencyKey:randomUUID()},customer),created);
 const {billId,amountFen}=created;
 assert.equal(created.status,'AWAITING_PAYMENT');assert.equal(amountFen,3*99900+80000+9450);
 assert.equal(amountFen,d.totalFen);
 assert.equal(await h.db.bill.count({where:{orderId,type:'BLIND_BOX_DESIGNATION_PREPAY'}}),1);
 const customerBill=()=>h.get('/customer/records/bills/'+billId,customer);
 await h.reject('/customer/records/bills/'+billId,undefined,other,'NOT_FOUND');
 const wrongApp={customerId,appId:'wx_synthetic_standard',businessKinds:['STANDARD_SUBSCRIPTION'] as const};
 await assert.rejects(assertBusinessRoute(h.db,wrongApp,'/customer/records/bills/'+billId,{}));
 assert.equal(await h.db.bill.count({where:{AND:[{id:billId},await scopedRecordWhere(h.db,wrongApp,'bills') as any]}}),0);
 assert.ok((await h.get('/customer/records/bills',customer)).items.some((b:any)=>b.id===billId));
 assert.ok(!(await h.get('/customer/records/bills',other)).items.some((b:any)=>b.id===billId));
 assert.equal((await customerBill()).title,'指定换车预付');
 assert.ok((await customerBill()).actions.some((a:any)=>a.id==='pay'));
 const order=await h.db.order.findUniqueOrThrow({where:{id:orderId}});
 const identity=await h.db.wechatIdentity.findUniqueOrThrow({where:{customerId_appId:{customerId,appId:order.originAppId!}}});
 const customerKey={appId:identity.appId,payerOpenId:identity.openId,merchantId:'synthetic-merchant'};
 let clock=new Date();
 const service=new BillingService(h.db,h.payment,()=>clock);
 const payable=()=>h.db.serial(async tx=>(service as any).paymentGuards(tx,await tx.bill.findUniqueOrThrow({where:{id:billId}}),order));
 await payable();
 await h.db.bill.update({where:{id:billId},data:{amount:amountFen+1}});
 await assert.rejects(payable());
 await h.db.bill.update({where:{id:billId},data:{amount:amountFen}});
 const receipt=await h.db.payment.create({data:{billId,customerId,amount:amountFen,status:'PENDING',
  createdAt:clock,idempotencyKey:randomUUID(),...customerKey}});
 const paid={...customerKey,amount:amountFen,transactionId:'synthetic-'+randomUUID(),status:'SUCCEEDED' as const,succeededAt:clock.toISOString()};
 const journal=await h.db.luxuryPointsJournal.count({where:{customerId}});
 await assert.rejects(service.settle(receipt.id,{...paid,amount:amountFen-1}));
 await assert.rejects(service.settle(receipt.id,{...paid,appId:'another-app'}));
 const expiry=new Date(d.expiresAt);
 if(mode==='EXPIRED'){
  clock=expiry;
  await assert.rejects(payable());
  assert.ok((await sweepDesignationOffers(h.db,undefined,clock)).expiredIds.includes(offerId));
 }
 const result=await service.settle(receipt.id,paid);
 assert.equal(result.reconciliationRequired,mode==='EXPIRED',result.reconciliationReason??'');
 await service.settle(receipt.id,paid);
 const bill=await h.db.bill.findUniqueOrThrow({where:{id:billId}});
 assert.equal(bill.paidAmount,mode!=='EXPIRED'?amountFen:0);assert.equal(bill.status,mode!=='EXPIRED'?'PAID':'VOID');
 assert.equal(await h.db.luxuryPointsJournal.count({where:{customerId}}),journal);
 assert.equal(await h.db.partnerRevenueEvent.count({where:{paymentId:receipt.id}}),0);
 assert.equal((await h.db.order.findUniqueOrThrow({where:{id:orderId}})).currentAssignmentId,used.assignmentId);
 assert.equal((await h.db.luxuryBlindBoxCustody.findUniqueOrThrow({where:{id:used.id}})).returnedAt,null);
 const holds=await h.db.vehicleHold.findMany({where:{orderId,designationOfferId:offerId,status:'HELD'}});
 if(mode==='EXPIRED'){
  assert.equal(holds.length,0);
  assert.equal((await h.get(path,customer)).items[0].paymentReview,true);
  assert.equal((await h.db.luxuryBlindBoxDesignationCheckout.findUniqueOrThrow({where:{billId}})).status,'REVIEW');
  await cancellationJourney(h,customer,other,path+'/'+d.designationId,receipt.id,true);
  return;
 }
 assert.ok(!(await sweepDesignationOffers(h.db,undefined,expiry)).expiredIds.includes(offerId));
 const state=await h.get(path,customer);
 assert.ok(!(await customerBill()).actions.some((a:any)=>a.id==='pay'));
 assert.equal(state.current,null);assert.equal(state.items[0].status,'CONFIRMED');
 assert.equal(state.items[0].offer.status,'CONFIRMED');assert.equal(state.items[0].locked,true);
 await h.reject(path+'/'+d.designationId+'/cancel',{revision:0},customer,'BLIND_BOX_DESIGNATION_CHANGED');
 const confirmed=await h.post(member,command,customer);
 assert.equal(confirmed.status,'CONFIRMED');assert.equal(confirmed.billId,billId);
 assert.equal(holds.length,2);
 const stock=await h.db.serial(tx=>readAnnualBlindBoxHolds(tx,new Date(d.startsAt),expiry));
 for(const leg of holds){
  const viewed=stock.get(leg.id)?.details;
  assert.equal(leg.expiresAt,null);
  assert.equal(viewed?.stage,'BOOKED_'+leg.capacityRole);
  assert.equal(viewed?.expiryReviewRequired,false);
  assert.equal((await h.db.vehicle.findUniqueOrThrow({where:{id:leg.vehicleId}})).holdId,leg.id);
 }
 if(mode==='DELIVER'||mode==='LATE')return transferJourney(h,used,customer,other,path+'/'+d.designationId,receipt.id,d,ctx!,flows!,mode==='LATE');
 await cancellationJourney(h,customer,other,path+'/'+d.designationId,receipt.id,false);
}
