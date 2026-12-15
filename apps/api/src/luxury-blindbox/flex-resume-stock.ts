import {randomUUID} from 'node:crypto';
import type {Prisma,LuxuryDrawResume,LuxuryBlindBoxAllocation} from '@prisma/client';
import {ensure} from '../common/errors';
import {blindBoxKind} from './reservations';
import {lockBlindBoxVehicles,readBlindBoxWindowStock} from './stock';
import {resumeProof,resumeWindow} from './flex-resume-policy';
import type {Info} from './flex-resume-events';
import type {FlexBalance} from './flex-policy';
import type {DrawUse} from './segment-source';
import {parseBlindBoxPackageSnapshot,type BlindBoxPackageSnapshot} from './package-policy';

type Tx=Prisma.TransactionClient;

export async function resumeSupply(tx:Tx,pkg:BlindBoxPackageSnapshot,b:FlexBalance,x:Info,at:Date,lock:boolean){
 const {startsAt,endsAt}=resumeWindow(b,x.plannedAt);
 const {scope}=pkg;
 if(lock)await lockBlindBoxVehicles(tx,{scope,current:null});
 const supply=await readBlindBoxWindowStock(tx,{startsAt,endsAt,scope},at,{requireInsurance:true});
 if(x.lead.scarce){
  const rare=new Set(pkg.poolMappings.filter(m=>m.scarce).map(m=>m.modelId));
  if(!supply.some(v=>rare.has(v.modelId)))return [];
 }
 return supply;
}

export async function claimResume(tx:Tx,p:DrawUse,row:LuxuryDrawResume,window:ReturnType<typeof resumeWindow>){
 const {signed,r}=p;
 const x=row.source as Info;
 const {orderId,customerId,appId,contractId,ruleVersionId,packageHash}=signed;
 const fallback=x.fallback,holdId=randomUUID();
 ensure(x.allocationId&&fallback&&row.action==='APPROVE'&&row.orderId===orderId,409,'DRAW_RESUME_CHANGED','请先核对恢复安排');
 const proof=resumeProof.parse({kind:'R5_RESUME',custodyId:x.custodyId,segmentReservationId:r.id,packageHash,
  approvalHash:row.eventHash,pauseHash:x.pauseHash,receiptId:x.receiptId,handoverLocation:x.location,
  returnLocation:x.returnLocation,receiver:x.receiver,segmentEndAt:window.segmentEndAt,scarce:x.lead.scarce,fallback});
 const {scope}=parseBlindBoxPackageSnapshot(r.packageSnapshot);
 const a=await tx.luxuryBlindBoxAllocation.create({data:{
  id:x.allocationId,orderId,customerId,appId,contractId,poolVersionId:r.poolVersionId,ruleVersionId,
  sourceKey:'resume:'+row.eventHash,poolSnapshot:scope,readinessSnapshot:proof,startsAt:window.startsAt,endsAt:window.endsAt,
  status:'READY',currentVehicleId:fallback.id,currentHoldId:holdId,
 }});
 await tx.vehicleHold.create({data:{id:holdId,vehicleId:fallback.id,kind:blindBoxKind,orderId,blindBoxAllocationId:a.id}});
 const claimed=await tx.vehicle.updateMany({where:{id:fallback.id,status:'PUBLISHED',catalogPublished:true,luxurySupply:{isNot:{excluded:true}},holdId:null,reservedOrderId:null},
  data:{holdId,revision:{increment:1}}});
 ensure(claimed.count===1,409,'DRAW_RESUME_NO_STOCK','恢复用车库存发生变化，请重新核对');
}

// Cancel an unconfirmed booking only. No fee or subscription cancellation.
// A confirmed or delivered car requires the separate signed handover process.
export async function releaseResume(tx:Tx,a:LuxuryBlindBoxAllocation,at:Date){
 const {id,orderId,currentVehicleId,currentHoldId}=a;
 ensure(currentVehicleId&&currentHoldId&&a.sourceKey.startsWith('resume:')&&['READY','DRAWN'].includes(a.status)&&
  !await tx.handover.count({where:{blindBoxAllocationId:id}}),409,'DRAW_RESUME_STATE','已有确认或交接记录，请核对后办理');
 const released=await tx.vehicleHold.updateMany({where:{id:currentHoldId,vehicleId:currentVehicleId,kind:blindBoxKind,
  orderId,blindBoxAllocationId:id,status:'HELD'},data:{status:'RELEASED',releasedAt:at}});
 const detached=await tx.vehicle.updateMany({where:{id:currentVehicleId,holdId:currentHoldId,reservedOrderId:null},
  data:{holdId:null,revision:{increment:1}}});
 ensure(released.count===1&&detached.count===1,409,'BLIND_BOX_HOLD_CHANGED','原车源占用已变化，请重新核对');
 await tx.luxuryBlindBoxAllocation.update({where:{id,revision:a.revision},data:{status:'CANCELLED',
  currentVehicleId:null,currentModelKey:null,currentHoldId:null,revision:{increment:1}}});
}
