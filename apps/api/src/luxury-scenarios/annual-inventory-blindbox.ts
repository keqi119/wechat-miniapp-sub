import type {Prisma} from '@prisma/client';
import {luxuryAppId} from '../business-scope/policy';
import {designationHoldKind,verifiedOffer} from '../luxury-blindbox/designation-offer-state';
import {blindBoxKind} from '../luxury-blindbox/reservations';
import {blindBoxSupplyWindows} from '../luxury-blindbox/supply-cycles';
import {blindBoxR4RuleVersion} from '../luxury-blindbox/r4-documents';
import {rotationProof} from '../luxury-blindbox/rotation-policy';

const reservationSource={
 id:true,holdId:true,vehicleId:true,orderId:true,allocationId:true,customerId:true,appId:true,status:true,
 poolVersionId:true,ruleVersionId:true,startsAt:true,endsAt:true,expiresAt:true,
} as const;
const blindBoxHoldSelect={
 id:true,vehicleId:true,kind:true,status:true,expiresAt:true,orderId:true,
 capacityRole:true,designationOffer:{include:{designation:{select:{appId:true,status:true,sourceHash:true,
  custody:{select:{reservation:{select:reservationSource}}}}}}},
 blindBoxReservation:{select:reservationSource},
 blindBoxAllocation:{select:{
  id:true,currentHoldId:true,currentVehicleId:true,orderId:true,customerId:true,appId:true,status:true,sourceKey:true,
  poolVersionId:true,ruleVersionId:true,startsAt:true,endsAt:true,readinessSnapshot:true,reservations:{select:reservationSource},
 }},
} satisfies Prisma.VehicleHoldSelect;
type HoldSource=Prisma.VehicleHoldGetPayload<{select:typeof blindBoxHoldSelect}>;
type ReservationSource=NonNullable<HoldSource['blindBoxReservation']>;
type WorkflowStage='BOOKED_OUTBOUND'|'BOOKED_RETURN'|'DESIGNATION_OUTBOUND'|'DESIGNATION_RETURN'|'RESERVATION_HELD'|'AWAITING_DRAW'|'DRAWN'|'CONFIRMED';
const drawStages=new Map<string,WorkflowStage>([['READY','AWAITING_DRAW'],['DRAWN','DRAWN'],['CONFIRMED','CONFIRMED']]);

function holdDetails(holdId:string,reservation:ReservationSource,stage:WorkflowStage,expiresAt:Date|null,now:Date){
 const first=blindBoxSupplyWindows(reservation.ruleVersionId,reservation)[0];
 return {
  holdId,reservationId:reservation.id,orderId:reservation.orderId,allocationId:reservation.allocationId,poolVersionId:reservation.poolVersionId,stage,
  startsAt:first.startsAt.toISOString(),endsAt:first.endsAt.toISOString(),expiresAt:expiresAt?.toISOString()??null,
  ...(reservation.ruleVersionId===blindBoxR4RuleVersion?{cycle:'INITIAL' as 'INITIAL'|'ROTATION'}:{}),
  expiryReviewRequired:expiresAt!==null&&expiresAt<=now,globallyBlocksAdmission:true as const,
 };
}

function describeBlindBoxHold(hold:HoldSource,now:Date,rotationReservation?:ReservationSource){
 const {id,kind,vehicleId,expiresAt,orderId,blindBoxReservation,blindBoxAllocation}=hold;
 if(kind===designationHoldKind){
  const o=hold.designationOffer,r=o?.designation.custody.reservation;
  const booked=o?.status==='CONFIRMED'&&o.designation.status==='CONFIRMED'&&expiresAt===null;
  if(!o||!r||(!booked&&(o.status!=='HELD'||o.designation.status!=='REQUESTED'||!expiresAt||+o.expiresAt!==+expiresAt))||
   r.status!=='PROMOTED'||r.appId!==luxuryAppId||o.orderId!==orderId||r.orderId!==orderId||r.customerId!==o.customerId||
   r.ruleVersionId!==blindBoxR4RuleVersion)return;
  try{
   const s=verifiedOffer(o);
   const leg=s.legs.find(l=>l.stock.id===vehicleId&&l.holdId===hold.id&&l.role===hold.capacityRole);
   if(!leg||s.requestSourceHash!==o.designation.sourceHash||s.segmentId!==r.id)return;
   const stage=booked?(leg.role==='OUTBOUND'?'BOOKED_OUTBOUND':'BOOKED_RETURN'):
    leg.role==='OUTBOUND'?'DESIGNATION_OUTBOUND':'DESIGNATION_RETURN';
   return {...holdDetails(id,r,stage,expiresAt,now),startsAt:leg.startsAt,endsAt:leg.endsAt,cycle:'DESIGNATION' as const};
  }catch{return;}
 }
 if(kind==='LUXURY_BLIND_BOX_RESERVATION'){
  const row=blindBoxReservation;
  if(row?.appId===luxuryAppId&&row.status==='HELD'&&row.holdId===id&&row.vehicleId===vehicleId&&
   row.allocationId===null&&orderId===null&&expiresAt&&+row.expiresAt===+expiresAt&&row.expiresAt<=row.startsAt&&row.startsAt<row.endsAt){
   return holdDetails(id,row,'RESERVATION_HELD',expiresAt,now);
  }
  return;
 }
 const allocation=blindBoxAllocation,stage=drawStages.get(allocation?.status??'');
 if(!stage||kind!==blindBoxKind||!allocation||allocation.appId!==luxuryAppId||expiresAt!==null||
  allocation.currentHoldId!==id||allocation.currentVehicleId!==vehicleId||allocation.orderId!==orderId)return;
 if(allocation.sourceKey.startsWith('rotation:')&&allocation.ruleVersionId===blindBoxR4RuleVersion){
  const parsed=rotationProof.safeParse(allocation.readinessSnapshot),row=rotationReservation;
  if(!parsed.success||!row||allocation.sourceKey!=='rotation:'+parsed.data.custodyId||!row.allocationId||
   parsed.data.segmentReservationId!==row.id||parsed.data.vehicleId===vehicleId||row.appId!==allocation.appId||
   row.customerId!==allocation.customerId||row.orderId!==orderId||row.status!=='PROMOTED'||row.ruleVersionId!==allocation.ruleVersionId||
   row.poolVersionId!==allocation.poolVersionId||allocation.startsAt>=allocation.endsAt||allocation.endsAt>row.endsAt)return;
  return {...holdDetails(id,row,stage,null,now),cycle:'ROTATION' as const,allocationId:allocation.id,
   startsAt:allocation.startsAt.toISOString(),endsAt:allocation.endsAt.toISOString()};
 }
 const [row,...duplicates]=allocation.reservations;
 if(!row||duplicates.length||row.status!=='PROMOTED'||row.appId!==luxuryAppId||row.customerId!==allocation.customerId||
  row.allocationId!==allocation.id||row.orderId!==allocation.orderId||allocation.sourceKey!=='reservation:'+row.id||
  row.poolVersionId!==allocation.poolVersionId||row.ruleVersionId!==allocation.ruleVersionId||
  !(row.startsAt<row.endsAt)||+row.startsAt!==+allocation.startsAt||+blindBoxSupplyWindows(row.ruleVersionId,row)[0].endsAt!==+allocation.endsAt||
  stage==='AWAITING_DRAW'&&row.vehicleId!==vehicleId)return;
 return holdDetails(id,row,stage,null,now);
}

/** Display metadata only. The annual and admission readers keep their existing conservative hold intervals. */
export async function readAnnualBlindBoxHolds(tx:Prisma.TransactionClient,through:Date,now:Date){
 const holds=await tx.vehicleHold.findMany({
  where:{status:'HELD',createdAt:{lt:through},OR:[
   {kind:'LUXURY_BLIND_BOX_RESERVATION',blindBoxReservation:{appId:luxuryAppId}},
   {kind:designationHoldKind,designationOffer:{designation:{appId:luxuryAppId}}},
   {kind:blindBoxKind,blindBoxAllocation:{appId:luxuryAppId}},
  ]},
  select:blindBoxHoldSelect,
 });
 const result=new Map<string,{vehicleId:string;details?:ReturnType<typeof describeBlindBoxHold>}>();
 const custodyIds=holds.flatMap(h=>h.blindBoxAllocation?.sourceKey.startsWith('rotation:')?[h.blindBoxAllocation.sourceKey.slice(9)]:[]);
 const custodies=custodyIds.length?await tx.luxuryBlindBoxCustody.findMany({where:{id:{in:custodyIds}},
  select:{id:true,reservation:{select:reservationSource}}}):[];
 const bySource=new Map(custodies.map(c=>['rotation:'+c.id,c.reservation]));
 for(const hold of holds){
  if(hold.status!=='HELD')continue;
  const source=hold.kind==='LUXURY_BLIND_BOX_RESERVATION'?hold.blindBoxReservation:hold.kind===blindBoxKind?hold.blindBoxAllocation:
   hold.kind===designationHoldKind?hold.designationOffer?.designation:null;
  if(source?.appId!==luxuryAppId)continue;
  result.set(hold.id,{vehicleId:hold.vehicleId,details:describeBlindBoxHold(hold,now,bySource.get(hold.blindBoxAllocation?.sourceKey??''))});
 }
 return result;
}
