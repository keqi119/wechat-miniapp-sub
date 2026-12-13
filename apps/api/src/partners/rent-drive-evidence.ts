import type {Handover,Order,Prisma,VehicleAssignment} from '@prisma/client';
import {luxuryAppId} from '../business-scope/policy';
import {canonicalHash} from '../customers/types';
import {verifyReceiptFact} from '../offline-documents/return-receipt-review';
import {readCompletedSegmentCustody} from '../luxury-subscription/scene-return';
import {readSceneServiceSource} from '../luxury-scenarios/service-source';
import {requireElectronicSwapChain} from '../vehicle-changes/electronic-source';
import {swapReceiptMeteringSource} from '../vehicle-changes/swap-receipt';
import {historicalLuxuryWindow} from './simple-agreements';
import {evidenceFor,sourceCheck,type SignedWindow,type Supply} from './rent-performance-policy';

type Tx=Prisma.TransactionClient;
type Chain=Awaited<ReturnType<typeof requireElectronicSwapChain>>;
type OrderProof={order:Order;chain:Chain;byAssignment:Map<string,Supply>};
export function rentEvidence(tx:Tx,now:Date){
 // Cache only inside this read/transaction, never across customers or requests.
 const orders=new Map<string,Promise<OrderProof>>();
 const windows=new Map<string,Promise<SignedWindow|null>>();
 async function readOrder(orderId:string):Promise<OrderProof>{
  const order=await tx.order.findUnique({where:{id:orderId}});
  sourceCheck(order&&order.originAppId===luxuryAppId&&order.contractMode==='ELECTRONIC'&&
   (order.businessKind==='LUXURY_MAINCAR'||order.businessKind==='LUXURY_BLIND_BOX'));
  const supplies:Supply[]=[];
  const chain=await requireElectronicSwapChain(tx,order,supplies);
  const byAssignment=new Map(supplies.map(v=>[v.assignmentId,v]));
  sourceCheck(chain.ready&&chain.original.archiveVersionId&&byAssignment.size===supplies.length);
  return {order,chain,byAssignment};
 }
 function checkedOrder(id:string){
  if(!orders.has(id))orders.set(id,readOrder(id));
  return orders.get(id)!;
 }
 function signed(owner:string,version:string,vehicle:string){
  const key=JSON.stringify([owner,version,vehicle]);
  if(!windows.has(key))windows.set(key,historicalLuxuryWindow(tx,version,vehicle,owner));
  return windows.get(key)!;
 }
 async function read(a:VehicleAssignment){
  const [{order,chain,byAssignment},delivery,returned]=await Promise.all([
   checkedOrder(a.orderId),tx.handover.findUnique({where:{id:a.deliveryHandoverId||''}}),
   tx.handover.findUnique({where:{id:a.returnHandoverId||''}}),
  ]);
  sourceCheck(delivery&&returned&&a.status==='CLOSED'&&a.endAt);
  const blind=order.businessKind==='LUXURY_BLIND_BOX';
  const supply=blind?byAssignment.get(a.id):await primarySupply(tx,order,chain,a,delivery);
  sourceCheck(supply);
  const proof=await signed(supply.ownerId,supply.agreementVersionId,a.vehicleId);
  sourceCheck(proof);
  const receipt=await returnEvidence(tx,order,a,returned,supply,blind);
  const sources=blind?{...supply,archiveIds:[chain.original.archiveVersionId,...supply.archiveIds]}:supply;
  const drive=evidenceFor({order,assignment:a,delivery,returned,receipt,supply:sources,proof,now:+now});
  return {drive,proof};
 }
 return {read,signed,checkedOrder};
}

// The initial and each resumed segment have separate frozen delivery authority.
// A confirmed scene leg carries its own actual lessor, even for the trip back.
async function primarySupply(tx:Tx,order:Order,chain:Chain,a:VehicleAssignment,h:Handover):Promise<Supply>{
 sourceCheck(h.luxurySegmentId&&h.changeId===a.changeId);
 const segment=await readSceneServiceSource(tx,order,h.luxurySegmentId);
 sourceCheck(segment.serviceScope==='SEGMENT'&&segment.stage.id===h.luxurySegmentId);
 let source:Supply['source']='MAIN',lessor=segment.stage.snapshot.lessorSnapshot;
 const archiveIds=[chain.original.archiveVersionId];
 if(a.changeId){
  const change=await tx.orderChange.findUnique({where:{id:a.changeId}});
  sourceCheck(change&&change.orderId===order.id&&change.customerId===a.customerId&&change.status==='APPLIED'&&
   change.kind==='LUXURY_SCENE'&&change.targetVehicleId===a.vehicleId&&change.deliveryHandoverId===h.id&&
   (change.leg==='OUTBOUND'||change.leg==='RETURN')&&change.activeQuoteId&&change.scenarioId);
  const version=await tx.orderTermsVersion.findFirst({where:{orderId:order.id,quoteId:change.activeQuoteId}});
  const snapshot=version?.snapshot as any,leg=snapshot?.scenarioLeg;
  sourceCheck(version&&leg?.scenarioId===change.scenarioId&&leg.leg===change.leg&&leg.quoteId===change.activeQuoteId&&
   leg.archiveVersionId&&chain.amendmentVersionIds.includes(leg.archiveVersionId)&&+version.effectiveAt===+a.startAt);
  archiveIds.push(leg.archiveVersionId);
  lessor=snapshot.lessorSnapshot;
  source=leg.leg==='OUTBOUND'?'SCENE':'RESTORE';
 }else{
  const frozen=segment.stage.snapshot.revenueRuleSnapshot;
  sourceCheck(segment.stage.assignmentId===a.id&&segment.stage.vehicleId===a.vehicleId&&segment.delivery.id===h.id&&
   frozen?.luxuryTerm&&lessor?.luxuryTerm&&canonicalHash(frozen.luxuryTerm)===canonicalHash(lessor.luxuryTerm)&&
   frozen.agreementVersionId===lessor.agreementVersionId&&frozen.contentHash===lessor.agreementHash&&
   frozen.partnerRateBps===lessor.partnerRateBps&&frozen.ownerId===lessor.ownerId&&frozen.vehicleId===a.vehicleId);
 }
 sourceCheck(lessor?.luxuryTerm&&lessor.executionMode==='ELECTRONIC'&&lessor.vehicleId===a.vehicleId&&
  lessor.mode==='SIMPLE_AGREEMENT'&&lessor.ownerId&&lessor.agreementVersionId&&lessor.agreementHash);
 return {source,assignmentId:a.id,segmentId:h.luxurySegmentId,vehicleId:a.vehicleId,vin:lessor.luxuryTerm.vin,
  ownerId:lessor.ownerId,agreementVersionId:lessor.agreementVersionId,contentHash:lessor.agreementHash,
  term:lessor.luxuryTerm,rate:lessor.partnerRateBps,archiveIds};
}

async function returnEvidence(tx:Tx,order:Order,a:VehicleAssignment,h:Handover,supply:Supply,blind:boolean){
 if(blind){
  sourceCheck(h.type==='RETURN'&&h.confirmationMode==='PHYSICAL_RECEIPT');
  const r=await tx.vehicleReceiptEvent.findFirst({where:{assignmentId:a.id,orderId:a.orderId,handoverId:h.id,isCurrent:true}});
  sourceCheck(r&&r.factHash&&r.vehicleId===a.vehicleId&&a.endAt&&+r.receivedAt===+a.endAt&&r.readingKm===a.endReadingKm);
  // The blind box chain has verified the receipt files against B08.
  return {receiptId:r.id,receiptHash:r.factHash};
 }
 if(h.type==='SWAP_RETURN'){
  const metering=await swapReceiptMeteringSource(tx,{assignment:a,vehicleId:a.vehicleId,
   endHandoverId:h.id,endAt:a.endAt,endReadingKm:a.endReadingKm});
  sourceCheck(metering?.receipt);
  return {receiptId:metering.receipt.eventId as string,receiptHash:metering.receipt.factHash as string,
   correctedSwap:!!metering.receipt.reviewId};
 }
 sourceCheck(h.type==='RETURN'&&h.luxurySegmentId===supply.segmentId);
 const segment=await tx.luxuryServiceSegment.findUniqueOrThrow({where:{id:supply.segmentId}});
 const fact=await readCompletedSegmentCustody(tx,order,segment);
 const receipt=await tx.vehicleReceiptEvent.findUnique({where:{id:fact.receiptId}});
 sourceCheck(receipt&&receipt.factHash&&fact.handoverId===h.id&&receipt.isCurrent&&a.endAt&&+fact.receivedAt===+a.endAt&&receipt.factHash===fact.receiptHash);
 await verifyReceiptFact(tx,receipt);
 return {receiptId:receipt.id,receiptHash:receipt.factHash};
}
