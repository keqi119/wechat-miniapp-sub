import assert from 'node:assert/strict';
import type {LuxuryBlindBoxCustody} from '@prisma/client';
import type {JourneyHarness} from './seven-module-journey-fixtures';

export async function checkDrawMonths(h:JourneyHarness,used:LuxuryBlindBoxCustody,next:LuxuryBlindBoxCustody,startsAt:Date){
 const original=await h.db.partnerAgreementVehicle.findUniqueOrThrow({where:{vehicleId:used.vehicleId}});
 const secondSupply=await h.db.partnerAgreementVehicle.findUniqueOrThrow({where:{vehicleId:next.vehicleId}});
 const fromDrive=(d:typeof used,w:typeof original)=>'/admin/partners/'+w.ownerId+'/service-rent?'+new URLSearchParams({
  vehicleId:d.vehicleId,assignmentId:d.assignmentId,agreementVersionId:w.agreementVersionId});
 const left=await h.get(fromDrive(used,original)),right=await h.get(fromDrive(next,secondSupply));
 const firstMonth=left.months[0],secondView=right.months.find((r:any)=>r.month===1);
 assert.notEqual(original.ownerId,secondSupply.ownerId);
 assert.equal(firstMonth.state,'READY');assert.equal(firstMonth.rule,'R4_DRAW_CALENDAR');
 const reservation=await h.db.luxuryBlindBoxReservation.findUniqueOrThrow({where:{orderId:used.orderId},select:{packageSnapshot:true}});
 const {monthlyFen}=reservation.packageSnapshot as {monthlyFen:number};
 assert.ok(Number.isSafeInteger(monthlyFen)&&monthlyFen>0);
 assert.equal(firstMonth.grossFen,monthlyFen);
 assert.equal(firstMonth.coveredMs,firstMonth.billingMs);
 assert.equal(Date.parse(firstMonth.from),+startsAt);
 assert.equal(firstMonth.vehicleMs,Math.min(firstMonth.billingMs,30*86400000+7200000));
 assert.ok(firstMonth.lines.every((l:any)=>l.vehicleId===used.vehicleId&&l.ownerId===original.ownerId));
 if(firstMonth.billingMs>30*86400000){
  assert.equal(secondView.sourceHash,firstMonth.sourceHash);
  assert.equal(firstMonth.basisFen+secondView.basisFen,monthlyFen);
  assert.equal(firstMonth.vehicleMs+secondView.vehicleMs,firstMonth.billingMs);
  assert.ok(secondView.lines.every((l:any)=>l.vehicleId===next.vehicleId&&l.ownerId===secondSupply.ownerId));
 }else{
  assert.equal(firstMonth.basisFen,monthlyFen);
  assert.equal(secondView,undefined);
 }
 assert.equal((await h.raw(fromDrive(next,original))).status,404);
 const [target]=await h.db.payment.findMany({where:{billId:firstMonth.billId}});
 await h.db.payment.update({where:{id:target.id},data:{reconciliationRequired:true}});
 const hold=(await h.get(fromDrive(used,original))).months[0];
 assert.equal(hold.state,'FUNDS');assert.deepEqual(hold.lines,[]);assert.equal(hold.basisFen,0);
 await h.db.payment.update({where:{id:target.id},data:{reconciliationRequired:false}});
 assert.equal((await h.get(fromDrive(used,original))).months[0].sourceHash,firstMonth.sourceHash);
 const lateBill=await h.db.bill.findFirstOrThrow({where:{orderId:used.orderId,type:'SUBSCRIPTION',sequence:3}});
 const late=await h.db.payment.findFirstOrThrow({where:{billId:lateBill.id}});
 await h.db.payment.update({where:{id:late.id},data:{reconciliationRequired:true}});
 assert.equal((await h.get(fromDrive(used,original))).months[0].sourceHash,firstMonth.sourceHash,
  '后续账单待核不能改写已核实收租金');
 await h.db.payment.update({where:{id:late.id},data:{reconciliationRequired:false}});
 const origAlloc=await h.db.luxuryBlindBoxAllocation.findUniqueOrThrow({where:{id:used.allocationId}});
 const proof=origAlloc.readinessSnapshot as Record<string,any>;
 await h.db.luxuryBlindBoxAllocation.update({where:{id:origAlloc.id},data:{readinessSnapshot:{...proof,archiveVersionId:'wrong-version'}}});
 assert.equal((await h.raw(fromDrive(used,original))).status,409);
 await h.db.luxuryBlindBoxAllocation.update({where:{id:origAlloc.id},data:{readinessSnapshot:proof}});
 assert.equal((await h.get(fromDrive(used,original))).months[0].sourceHash,firstMonth.sourceHash);
 const {exerciseBaseStatement}=await import('./partner-base-statement-fixture');
 await exerciseBaseStatement(h.db,left,false);
 assert.equal((await h.get(fromDrive(used,original))).months[0].posting.state,'ELIGIBLE');
}
