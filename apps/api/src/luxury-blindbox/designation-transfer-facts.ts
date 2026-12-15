import type {LuxuryBlindBoxCustody,Prisma} from '@prisma/client';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {verifyReceiptFact} from '../offline-documents/return-receipt-review';
import {requireOnlineConfirmation} from '../operations/online-handover';
import {checkedArchives} from './designation-documents';
import {verifiedOffer} from './designation-offer-state';
import {settlementSource,type Settlement} from './designation-settlement-source';
import {checkTransferWindow,legs,nextTransfer,validTransfer,type Leg} from './designation-transfer-policy';

type Tx=Prisma.TransactionClient;
type DbRow=Prisma.LuxuryBlindBoxDesignationTransferGetPayload<{include:{handover:true}}>;
export function vehicleFor(v:Settlement,leg:Leg){
 const {f}=v;
 return leg==='ORIGINAL_RETURN'?{id:f.prior.vehicleId,vin:f.prior.vin,plate:f.prior.plate,model:f.prior.model,year:f.prior.year,
  lessorId:f.prior.lessorId,lessorName:f.prior.lessorName}:{id:f.stock.id,vin:f.manifest.vin,plate:f.manifest.plate,
  model:f.manifest.model,year:f.manifest.year,lessorId:f.stock.lessorId,lessorName:f.stock.lessorName};
}
type Proof={id:string;sha256:string;size:number;adminId:string|null}[];
export function transferFact(v:Settlement,leg:Leg,h:DbRow['handover'],proof:Proof,staff:string,commandHash:string,at:Date,previous:string|null){
 return {version:'B08-DESIGNATION-R4',leg,orderId:v.d.orderId,customerId:v.d.customerId,appId:v.d.appId,
  designationId:v.d.id,checkoutId:v.checkout.id,checkoutHash:v.checkout.sourceHash,receiptBinding:v.binding,vehicle:vehicleFor(v,leg),
  handoverId:h.id,revision:h.revision,actualAt:h.actualAt!.toISOString(),readingKm:h.readingKm,mode:h.confirmationMode,
  checklist:h.checklist,fileIds:h.fileIds,proof,manifestHash:h.manifestHash,createdBy:staff,commandHash,at:at.toISOString(),previous};
}

async function verifyEvidence(tx:Tx,row:DbRow,v:Settlement,previous:DbRow|undefined,now:Date){
 const h=row.handover,leg=row.leg as Leg,delivery=leg==='DESIGNATED_DELIVERY';
 validTransfer(legs.includes(leg)&&row.orderId===v.d.orderId&&row.customerId===v.d.customerId&&row.checkoutId===v.checkout.id&&
  h.id===row.handoverId&&h.orderId===row.orderId&&h.customerId===row.customerId&&h.vehicleId===vehicleFor(v,leg).id&&
  h.actualAt&&h.actualAt<=row.createdAt&&row.createdAt<=now&&h.revision===row.revision&&h.fileIds.length&&
  h.executionMode==='ELECTRONIC'&&!h.changeId&&!h.blindBoxAllocationId&&!h.blindBoxLeg&&
  h.type===(delivery?'SWAP_DELIVERY':'RETURN')&&h.confirmationMode===(delivery?'ONLINE_RECORD':'PHYSICAL_RECEIPT'));
 const files=await tx.storedFile.findMany({where:{id:{in:h.fileIds},adminId:row.createdBy,customerId:null,purpose:{in:['evidence','handover']}},
  orderBy:{id:'asc'},select:{id:true,sha256:true,size:true,adminId:true}});
 const fact=transferFact(v,leg,h,files,row.createdBy,row.commandHash,row.createdAt,previous?.sourceHash??null);
 validTransfer(files.length===h.fileIds.length&&row.sourceHash===canonicalHash(row.source)&&row.sourceHash===canonicalHash(fact));
 if(delivery){
  validTransfer(h.onlineRecordSnapshot&&canonicalHash(h.onlineRecordSnapshot)===h.manifestHash);
  if(h.status==='COMPLETED')await requireOnlineConfirmation(tx,h);
  else validTransfer(!h.assignmentId&&!h.completedAt);
  return null;
 }
 validTransfer(h.status==='COMPLETED'&&h.assignmentId&&h.completedAt);
 const receipt=await tx.vehicleReceiptEvent.findFirst({where:{orderId:row.orderId,handoverId:h.id,assignmentId:h.assignmentId,
  isCurrent:true,vehicleId:h.vehicleId,receivedAt:h.actualAt,readingKm:h.readingKm}});
 validTransfer(receipt&&canonicalHash(receipt.evidenceFileIds)===canonicalHash(h.fileIds)&&
  canonicalHash(receipt.evidenceSnapshot)===canonicalHash(files)&&canonicalHash(receipt.sourceSnapshot)===canonicalHash({
   checkoutId:v.checkout.id,sourceHash:row.sourceHash,manifestHash:h.manifestHash}));
 await verifyReceiptFact(tx,receipt);
 return receipt;
}

export async function readTransferFacts(tx:Tx,orderId:string,designationId:string,now:Date){
 const checkout=await tx.luxuryBlindBoxDesignationCheckout.findFirst({where:{orderId,status:'CONFIRMED',offer:{designationId,
  status:{in:['CONFIRMED','COMPLETED']}}}});
 ensure(checkout?.paymentId&&checkout.confirmedAt&&checkout.paidAt,404,'NOT_FOUND','未找到本单已确认的换车预约');
 const v=await settlementSource(tx,{orderId,designationId,paymentId:checkout.paymentId});
 const {d,offer,s,f}=v,original=verifiedOffer(offer);
 validTransfer(!v.unapplied&&v.checkout.id===checkout.id&&offer.orderId===orderId&&offer.designationId===designationId&&
  (d.status==='CONFIRMED'&&offer.status==='CONFIRMED'||d.status==='CLOSED'&&offer.status==='COMPLETED')&&
  f.prior.custodyId===d.custodyId&&f.prior.vehicleId===original.vehicleId&&f.prior.assignmentId===original.assignmentId&&
  f.prior.handoverId===original.deliveryHandoverId&&canonicalHash(f.stock)===canonicalHash(original.legs[0].stock)&&
  f.fingerprint===s.fingerprint&&checkout.paidAt<=checkout.confirmedAt&&checkout.confirmedAt<=now);
 const archive=await checkedArchives(tx,checkout.signingId,checkout.paidAt,f);
 validTransfer(canonicalHash(archive)===canonicalHash(s.proof));
 const rows=await tx.luxuryBlindBoxDesignationTransfer.findMany({where:{checkoutId:checkout.id},include:{handover:true}});
 rows.sort((a,b)=>legs.indexOf(a.leg as Leg)-legs.indexOf(b.leg as Leg)||a.revision-b.revision);
 const active:DbRow[]=[];
 let prior:DbRow|undefined,originalReceipt:string|null=null,designatedReceipt:string|null=null;
 for(const r of rows){
  const prev=prior?.leg===r.leg?prior:null;
  validTransfer(r.revision===(prev?.revision??0)+1&&r.handover.previousHandoverId===(prev?.handoverId??null)&&
   (!prev||prev.leg==='DESIGNATED_DELIVERY'&&prev.handover.status==='SUPERSEDED'&&prev.handover.customerResponse==='OBJECT')&&
   (!prior||prior.createdAt<=r.createdAt));
  const receipt=await verifyEvidence(tx,r,v,prior,now);
  checkTransferWindow({leg:r.leg as Leg,actualAt:r.handover.actualAt!,startsAt:d.startsAt,endsAt:d.endsAt,now,paidAt:checkout.confirmedAt,
   priorAt:active.at(-1)?.handover.actualAt??null});
  if(r.leg==='ORIGINAL_RETURN')originalReceipt=receipt!.id;
  if(r.leg==='DESIGNATED_RETURN')designatedReceipt=receipt!.id;
  if(r.handover.status!=='SUPERSEDED')active.push(r);
  prior=r;
 }
 validTransfer(!prior||prior.handover.status!=='SUPERSEDED');
 const nextLeg=nextTransfer(active.map(r=>({leg:r.leg,status:r.handover.status})));
 const version=canonicalHash({binding:v.binding,status:d.status,stage:v.stage,paidRevision:v.revision,
  chain:active.map(r=>[r.sourceHash,r.handover.status,r.handover.assignmentId])});
 return {v,active,version,nextLeg,original,originalReceipt,designatedReceipt,previous:prior?.sourceHash??null};
}
export type TransferFacts=Awaited<ReturnType<typeof readTransferFacts>>;

// Replay actual B08 between package allocations. A quote never counts as a delivery.
export async function exchangeHead(tx:Tx,c:LuxuryBlindBoxCustody,now:Date,
 verifiedSupplies?:import('../partners/rent-performance-policy').Supply[]){
 const leg=await tx.luxuryBlindBoxDesignationTransfer.findFirst({where:{handoverId:c.returnHandoverId!,orderId:c.orderId,leg:'ORIGINAL_RETURN'},
  select:{checkout:{select:{offer:{select:{designationId:true}}}}}});
 validTransfer(leg);
 const facts=await readTransferFacts(tx,c.orderId,leg.checkout.offer.designationId,now);
 const head=await verifyExchangeHead(tx,c,facts);
 if(verifiedSupplies&&head.count){
  const {active,v}=facts,drive=active[1].handover;
  validTransfer(drive.assignmentId&&drive.vehicleId===v.f.stock.id&&v.f.manifest.vin);
  verifiedSupplies.push({source:'DESIGNATED',assignmentId:drive.assignmentId,segmentId:c.segmentReservationId,
   ownerId:v.f.stock.lessorId,vehicleId:v.f.stock.id,vin:v.f.manifest.vin,agreementVersionId:v.f.stock.agreementVersionId,
   contentHash:v.f.stock.agreementHash,archiveIds:v.s.proof.map(p=>p.versionId)});
 }
 return head;
}
export async function verifyExchangeHead(tx:Tx,c:LuxuryBlindBoxCustody,{active,v,originalReceipt}:TransferFacts){
 const [out,drive,back]=active.map(r=>r.handover);
 validTransfer(c.id===v.d.custodyId&&c.contractId===v.d.contractId&&c.customerId===v.d.customerId&&c.vehicleId===v.f.prior.vehicleId&&
  c.vin===v.f.prior.vin&&out?.id===c.returnHandoverId&&out.assignmentId===c.assignmentId&&c.receiptEventId===originalReceipt&&
  c.returnedAt&&+c.returnedAt===+out.actualAt!&&c.assignmentId===v.f.prior.assignmentId&&c.segmentReservationId===v.request.segmentId);
 if(drive?.status!=='COMPLETED')return {vehicleId:c.vehicleId,assignmentId:null,count:0,returnedAt:null};
 validTransfer(drive.assignmentId&&drive.vehicleId);
 const a=await tx.vehicleAssignment.findUnique({where:{id:drive.assignmentId}});
 validTransfer(a&&a.orderId===c.orderId&&a.customerId===c.customerId&&a.vehicleId===drive.vehicleId&&a.deliveryHandoverId===drive.id&&
  +a.startAt===+drive.actualAt!&&a.startReadingKm===drive.readingKm&&
  (back?a.status==='CLOSED'&&a.endAt&&+a.endAt===+back.actualAt!&&a.returnHandoverId===back.id&&back.assignmentId===a.id&&
   back.vehicleId===a.vehicleId&&a.endReadingKm===back.readingKm:a.status==='ACTIVE'&&!a.endAt&&!a.returnHandoverId));
 return {vehicleId:a.vehicleId,assignmentId:back?null:a.id,count:1,returnedAt:back?.actualAt??null};
}
