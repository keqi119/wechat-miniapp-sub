import {randomUUID} from 'node:crypto';
import type {LuxuryBlindBoxReservation,Prisma} from '@prisma/client';
import {z} from 'zod';
import {fullyReturnedReceipt} from '../billing/receipt-state';
import {audit} from '../common/data';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {verifiedSubscriptionEffectiveAt} from '../electronic-documents/subscription';
import {annualExpiry} from '../luxury-subscription/rules';
import {lockOrder,readContractReady} from '../offline-documents/readiness';
import {legalContentHash} from '../operations/legal-template';
import {parseBlindBoxPackageSnapshot} from './package-policy';
import {readPublishedBlindBoxPackage} from './package-service';
import {blindBoxKind,blindBoxReservationOrderSource,type BlindBoxReservation,type BlindBoxReservationStore} from './reservations';
import {blindBoxFundingInclude,readBlindBoxInitialFunds} from './reservations-funding';
import {lockBlindBoxVehicles,readBlindBoxSegmentCapacity} from './stock';
import {blindBoxSupplyWindows} from './supply-cycles';
import {isDrawRule} from './draw-release';

type Tx=Prisma.TransactionClient;
const reservationHoldKind='LUXURY_BLIND_BOX_RESERVATION';
const stateSchema=z.enum(['HELD','EXPIRED','PROMOTED','CANCELLED']);
const supplierSchema=z.object({
 id:z.string().min(1),modelId:z.string().min(1),agreementVersionId:z.string().min(1),agreementHash:z.string().regex(/^[a-f0-9]{64}$/),
 lessorId:z.string().min(1),lessorName:z.string().min(1),
}).strict();
const planSourceSchema=z.object({
 blindBoxReservation:z.record(z.string(),z.unknown()),
 monthlyFeeAmount:z.number().int(),depositAmount:z.number().int(),
 lessorSnapshot:z.object({ownerId:z.string(),vehicleId:z.string(),agreementVersionId:z.string(),agreementHash:z.string()}),
});

function reservationFromRow(row:LuxuryBlindBoxReservation):BlindBoxReservation{
 const packageSnapshot=parseBlindBoxPackageSnapshot(row.packageSnapshot);
 const supply=supplierSchema.safeParse(row.supplySnapshot),status=stateSchema.safeParse(row.status);
 ensure(supply.success&&status.success&&supply.data.id===row.vehicleId&&packageSnapshot.snapshotHash===row.packageHash&&packageSnapshot.ruleVersionId===row.ruleVersionId,
  409,'BLIND_BOX_RESERVATION_SOURCE','档期预留的冻结来源不完整，请联系运营核对');
 return {...row,packageSnapshot,supplySnapshot:supply.data,status:status.data};
}

async function lockVehicle(tx:Tx,vehicleId:string){
 await tx.$queryRaw`SELECT id FROM "Vehicle" WHERE id=${vehicleId} FOR UPDATE`;
}

async function heldRow(tx:Tx,row:BlindBoxReservation){
 const hold=await tx.vehicleHold.findFirst({where:{
  id:row.holdId,blindBoxReservationId:row.id,vehicleId:row.vehicleId,kind:reservationHoldKind,status:'HELD',expiresAt:row.expiresAt,
 }});
 ensure(hold,409,'BLIND_BOX_HOLD_CHANGED','预留车辆已发生变化，请联系运营核对');
 return hold;
}

async function releaseTemporaryHold(tx:Tx,row:BlindBoxReservation,now:Date){
 const released=await tx.vehicleHold.updateMany({
  where:{id:row.holdId,blindBoxReservationId:row.id,vehicleId:row.vehicleId,kind:reservationHoldKind,status:'HELD',expiresAt:row.expiresAt},
  data:{status:'RELEASED',releasedAt:now},
 });
 ensure(released.count===1,409,'BLIND_BOX_HOLD_CHANGED','预留车辆已发生变化，请联系运营核对');
}

async function moveVehicleHold(tx:Tx,row:BlindBoxReservation,holdId:string|null){
 const moved=await tx.vehicle.updateMany({
  where:{id:row.vehicleId,holdId:row.holdId,reservedOrderId:null},data:{holdId,revision:{increment:1}},
 });
 ensure(moved.count===1,409,'BLIND_BOX_HOLD_CHANGED','预留车辆已发生变化，请联系运营核对');
}

/** The caller must run the complete lifecycle command in a single Serializable transaction. */
export function blindBoxReservationStore(tx:Tx):BlindBoxReservationStore{
 let reviewedWindows:Awaited<ReturnType<typeof readBlindBoxSegmentCapacity>>['evidence']|undefined;
 return {
  lockOrder:orderId=>lockOrder(tx,orderId),
  async findRequest(owner,key){
   // Serialize replays even when concurrent callers request different fallback cars.
   await tx.$queryRaw`SELECT id FROM "Customer" WHERE id=${owner.customerId} FOR UPDATE`;
   const row=await tx.luxuryBlindBoxReservation.findFirst({where:{customerId:owner.customerId,appId:owner.appId,idempotencyKey:key}});
   return row?reservationFromRow(row):null;
  },
  async readReservation(id){
   const row=await tx.luxuryBlindBoxReservation.findUnique({where:{id}});
   return row?reservationFromRow(row):null;
  },
  async lockReservation(id,owner){
   const scope={id,...(owner?{customerId:owner.customerId,appId:owner.appId}:{})};
   const matched=await tx.luxuryBlindBoxReservation.findFirst({where:scope,select:{id:true}});
   if(!matched)return null;
   await tx.$queryRaw`SELECT id FROM "LuxuryBlindBoxReservation" WHERE id=${id} FOR UPDATE`;
   const row=await tx.luxuryBlindBoxReservation.findFirst({where:scope});
   return row?reservationFromRow(row):null;
  },
  async readPublishedPackage(versionId){
   await tx.$queryRaw`SELECT id FROM "LuxuryBlindBoxPackageVersion" WHERE id=${versionId} FOR SHARE`;
   const {id,...snapshot}=await readPublishedBlindBoxPackage(tx,versionId);
   ensure(id===versionId,409,'BLIND_BOX_PACKAGE_SOURCE_INVALID','盲盒包版本与冻结来源不一致');
   return snapshot;
  },
  async lockEligibleStock(vehicleId,packageSnapshot,window,now){
   if(isDrawRule(packageSnapshot.ruleVersionId))await lockBlindBoxVehicles(tx,{scope:packageSnapshot.scope,current:null});
   else await lockVehicle(tx,vehicleId);
   const capacity=await readBlindBoxSegmentCapacity(tx,{...window,scope:packageSnapshot.scope},packageSnapshot.ruleVersionId,now,{vehicleId});
   if(isDrawRule(packageSnapshot.ruleVersionId))reviewedWindows=capacity.evidence;
   return capacity.vehicles[0]??null;
  },
  async createReservation(draft){
   const created=await tx.luxuryBlindBoxReservation.create({data:{...draft,holdId:randomUUID(),status:'HELD'}});
   await tx.vehicleHold.create({data:{
    id:created.holdId,vehicleId:created.vehicleId,kind:reservationHoldKind,blindBoxReservationId:created.id,expiresAt:created.expiresAt,
   }});
   const claimed=await tx.vehicle.updateMany({
    where:{id:created.vehicleId,status:'PUBLISHED',catalogPublished:true,luxurySupply:{isNot:{excluded:true}},reservedOrderId:null,holdId:null},
    data:{holdId:created.holdId,revision:{increment:1}},
   });
   ensure(claimed.count===1,409,'BLIND_BOX_NO_STOCK','该实车无法履行本次完整档期，请重核车源');
   if(reviewedWindows)await audit(tx,'blind-box-reservations','BLIND_BOX_SEGMENT_SUPPLY_CHECKED','luxury-blind-box-reservations',
    created.id,{windows:reviewedWindows,firstHeldVehicleId:created.vehicleId},'SYSTEM');
   return reservationFromRow(created);
  },
  async requireHeldStock(row,now){
   await lockVehicle(tx,row.vehicleId);
   const hold=await heldRow(tx,row);
   const attached=await tx.vehicle.findFirst({
    where:{id:row.vehicleId,holdId:hold.id,reservedOrderId:null},select:{id:true},
   });
   const {vehicles:[stock]}=await readBlindBoxSegmentCapacity(tx,{startsAt:row.startsAt,endsAt:row.endsAt,scope:row.packageSnapshot.scope},row.ruleVersionId,now,{
    vehicleId:row.vehicleId,lessorId:row.supplySnapshot.lessorId,ownHold:{id:hold.id,vehicleId:row.vehicleId},
   });
   ensure(attached&&stock&&canonicalHash(stock)===canonicalHash(row.supplySnapshot),
    409,'BLIND_BOX_HOLD_CHANGED','预留车辆或合作授权已发生变化，请联系运营核对');
  },
  async verifyOrderSource(row,orderId){
   const order=await tx.order.findFirst({where:{
    id:orderId,customerId:row.customerId,originAppId:row.appId,businessKind:blindBoxKind,vehicleId:row.vehicleId,contractMode:'ELECTRONIC',
    application:{customerId:row.customerId,vehicleId:row.vehicleId,originAppId:row.appId},
    ...(!row.orderId?{status:'AWAITING_SIGNATURE'}:{}),
   },select:{finalPlanSnapshot:true}});
   const plan=planSourceSchema.safeParse(order?.finalPlanSnapshot);
   if(!plan.success)return false;
   const {lessorSnapshot:lessor,blindBoxReservation,monthlyFeeAmount,depositAmount}=plan.data;
   return canonicalHash(blindBoxReservation)===canonicalHash(blindBoxReservationOrderSource(row))&&
    monthlyFeeAmount===row.packageSnapshot.monthlyFen&&depositAmount===row.packageSnapshot.depositFen&&
    lessor.ownerId===row.supplySnapshot.lessorId&&lessor.vehicleId===row.vehicleId&&
    lessor.agreementVersionId===row.supplySnapshot.agreementVersionId&&lessor.agreementHash===row.supplySnapshot.agreementHash;
  },
  async bindOrder(row,orderId){
   const updated=await tx.luxuryBlindBoxReservation.update({
    where:{id:row.id,status:'HELD',revision:row.revision,AND:{orderId:null}},data:{orderId,revision:{increment:1}},
   });
   await audit(tx,'blind-box-reservations','BLIND_BOX_ORDER_BOUND','luxury-blind-box-reservations',row.id,{orderId},'SYSTEM');
   return reservationFromRow(updated);
  },
  async hasUnresolvedOrderFunds(row){
   const receipts=await tx.payment.findMany({where:{
    bill:{orderId:row.orderId!,customerId:row.customerId},status:{in:['CREATING','PENDING','SUCCEEDED']},
   },include:{refunds:true}});
   return receipts.some(payment=>!fullyReturnedReceipt(payment));
  },
  async verifyPromotionProof(row,now){
   const orderId=row.orderId!;
   const order=await tx.order.findFirst({where:{id:orderId,status:{in:['AWAITING_PAYMENT','AWAITING_HANDOVER']}},select:{id:true}});
   if(!order)return null;
   const ready=await readContractReady(tx,orderId,'DELIVERY');
   if(!ready.ready||!ready.versionId||!('contractId' in ready)||!ready.contractId||
    !('finalFileId' in ready)||typeof ready.finalFileId!=='string'||!ready.finalFileId||
    !('taskId' in ready)||typeof ready.taskId!=='string'||!ready.taskId)return null;
   const template=row.packageSnapshot.documents.subscription;
   const [contract,archive,task,document,identity,bills]=await Promise.all([
    tx.contract.findFirst({where:{id:ready.contractId,orderId,customerId:row.customerId,kind:'SUBSCRIPTION',executionMode:'ELECTRONIC',status:'SIGNED'},
     select:{id:true,documentId:true,templateVersion:true,signedFileId:true}}),
    tx.archiveVersion.findUnique({where:{id:ready.versionId},select:{id:true,templateId:true,templateVersion:true}}),
    tx.electronicSigningTask.findUnique({where:{id:ready.taskId},include:{parties:true}}),
    tx.legalDocument.findUnique({where:{id:template.id}}),
    tx.wechatIdentity.findUnique({where:{customerId_appId:{customerId:row.customerId,appId:row.appId}},select:{openId:true}}),
    tx.bill.findMany({where:{orderId,customerId:row.customerId,OR:[{type:'DEPOSIT',sequence:0},{type:'SUBSCRIPTION',sequence:{gte:1,lte:row.segmentMonths}}]},
     include:blindBoxFundingInclude}),
   ]);
   if(!contract||contract.signedFileId!==ready.finalFileId||contract.documentId!==template.id||contract.templateVersion!==template.version||
    archive?.templateId!==template.id||archive.templateVersion!==template.version||!document||document.type!==template.type||
    !['PUBLISHED','RETIRED'].includes(document.status)||!document.confirmedBy||!document.confirmedAt||!document.publishedAt||
    document.confirmedAt>document.publishedAt||document.publishedAt>now||legalContentHash(document)!==template.contentHash||
    !identity?.openId||!task)return null;
   const effectiveAt=verifiedSubscriptionEffectiveAt(task);
   if(effectiveAt>row.startsAt||annualExpiry(effectiveAt)<row.endsAt)return null;
   const funds=readBlindBoxInitialFunds(row,bills,identity.openId,effectiveAt);
   return funds?{...funds,contractId:contract.id,signedFileId:ready.finalFileId,archiveVersionId:archive.id}:null;
  },
  async release(row,status,now){
   await lockVehicle(tx,row.vehicleId);
   await releaseTemporaryHold(tx,row,now);
   await moveVehicleHold(tx,row,null);
   const updated=await tx.luxuryBlindBoxReservation.update({
    where:{id:row.id,status:'HELD',revision:row.revision},data:{status,revision:{increment:1}},
   });
   await audit(tx,'blind-box-reservations','BLIND_BOX_CAPACITY_RELEASED','luxury-blind-box-reservations',row.id,{status,holdId:row.holdId,orderId:row.orderId},'SYSTEM');
   return reservationFromRow(updated);
  },
  async promote(row,proof,now){
   const orderId=row.orderId!,allocationId=randomUUID(),holdId=randomUUID();
   await tx.luxuryBlindBoxAllocation.create({data:{
    id:allocationId,orderId,customerId:row.customerId,appId:row.appId,contractId:proof.contractId,poolVersionId:row.poolVersionId,
    ruleVersionId:row.ruleVersionId,sourceKey:'reservation:'+row.id,poolSnapshot:row.packageSnapshot.scope,
    readinessSnapshot:{...proof,reservationId:row.id,packageHash:row.packageHash},
    ...blindBoxSupplyWindows(row.ruleVersionId,row)[0],status:'READY',currentVehicleId:row.vehicleId,currentHoldId:holdId,
   }});
   await releaseTemporaryHold(tx,row,now);
   await tx.vehicleHold.create({data:{id:holdId,vehicleId:row.vehicleId,kind:blindBoxKind,orderId,blindBoxAllocationId:allocationId}});
   await moveVehicleHold(tx,row,holdId);
   const updated=await tx.luxuryBlindBoxReservation.update({
    where:{id:row.id,status:'HELD',revision:row.revision},data:{status:'PROMOTED',allocationId,revision:{increment:1}},
   });
   await audit(tx,'blind-box-reservations','BLIND_BOX_CAPACITY_PROMOTED','luxury-blind-box-reservations',row.id,{orderId,allocationId,holdId,...proof},'SYSTEM');
   return reservationFromRow(updated);
  },
 };
}
