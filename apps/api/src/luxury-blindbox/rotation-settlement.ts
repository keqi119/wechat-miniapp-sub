import type {Prisma} from '@prisma/client';
import {z} from 'zod';
import {ensure} from '../common/errors';
import {audit} from '../common/data';
import {canonicalHash} from '../customers/types';
import {lockOrder,requireContractReady} from '../offline-documents/readiness';
import {requireOnlineConfirmation} from '../operations/online-handover';
import {periods,shanghaiDay} from '../usage/rules';
import {assertActualDelivery,custodyClock} from './custody-facts';
import {returnedCustodyFacts} from './retention-billing';
import {rotationAssessment,rotationOverdueType,rotationReviewInput,type ReviewRow,type ConfirmedWindow} from './rotation-assessment';
import {deliveryProof,verifyRotationNotice} from './rotation-notice-policy';
import {rotationProof} from './rotation-policy';
import {flexRule} from './flex-policy';
import {verifiedDrawUse} from './segment-source';

type Tx=Prisma.TransactionClient;
type CustodyFacts=Awaited<ReturnType<typeof returnedCustodyFacts>>;
const submit=rotationReviewInput.extend({confirmed:z.literal(true),sourceHash:z.string().regex(/^[a-f0-9]{64}$/)});
const changed='BLIND_BOX_ROTATION_SOURCE_CHANGED';
const stale='交还、签署或归责依据已变化，请重新核对';
const mismatch='BLIND_BOX_NOTICE_MISMATCH';

async function delivery(tx:Tx,{signed,c}:CustodyFacts,now:Date){
 const assignment=await tx.vehicleAssignment.findFirst({where:{id:c.assignmentId,orderId:signed.orderId,customerId:signed.customerId,vehicleId:c.vehicleId},
  include:{vehicle:{select:{vin:true}}}});
 const handover=await tx.handover.findFirst({where:{id:c.deliveryHandoverId,orderId:signed.orderId,customerId:signed.customerId}});
 const segment=await tx.luxuryBlindBoxReservation.findFirst({where:{id:c.segmentReservationId,orderId:signed.orderId,customerId:signed.customerId,
  appId:signed.appId,ruleVersionId:signed.ruleVersionId,packageHash:signed.packageHash}});
 ensure(segment&&handover&&assignment&&assignment.vehicle.vin&&assignment.vehicle.vin===c.vin&&+assignment.startAt===+c.deliveredAt&&c.deliveredAt>=signed.effectiveAt,
  409,changed,stale);
 if(signed.ruleVersionId===flexRule){
  // Verify the original physical delivery and every prior leg. A pause changes
  // the projected end, never the first delivery or the signed expiry.
  const proof=await verifiedDrawUse(tx,signed.orderId,now);
  const leg=proof.custodies.find(item=>item.id===c.id);
  ensure(proof.r.id===segment.id&&proof.signed.contractId===signed.contractId&&leg&&
   leg.deliveryHandoverId===handover.id&&leg.assignmentId===assignment.id&&
   +leg.segmentEndAt===+c.segmentEndAt&&leg.returnedAt&&+leg.returnedAt===+c.returnedAt,409,changed,stale);
 }else{
  const day=shanghaiDay(signed.effectiveAt);
  const expires=+signed.effectiveAt+(+periods(day,12).at(-1)!.endDate-Date.parse(day));
  ensure(+c.segmentEndAt===Math.min(expires,+segment.endsAt),409,changed,stale);
 }
 ensure(+c.rotationDueAt===+custodyClock(c.deliveredAt,c.segmentEndAt).rotationDueAt,409,changed,stale);
 assertActualDelivery(handover,assignment,{startsAt:segment.startsAt,endsAt:c.segmentEndAt},now);
 await requireOnlineConfirmation(tx,handover);
 return {assignmentId:assignment.id,segmentId:segment.id,manifest:handover.manifestHash};
}

// A later delivery may legitimately have advanced the allocation revision. Bind to the
// exact authenticated receipt and the original candidate snapshot, never its display status.
async function verifiedNotices(tx:Tx,{signed,c}:CustodyFacts){
 const notices=await tx.luxuryBlindBoxRotationNotice.findMany({where:{custodyId:c.id,orderId:signed.orderId,customerId:signed.customerId,
  appId:signed.appId,receivedAt:{not:null},OR:[{withdrawnAt:null},{withdrawnAt:{gte:c.returnedAt},withdrawalCode:'ALLOCATION_CANCELLED'}]},
  orderBy:[{issuedAt:'asc'},{id:'asc'}]});
 const result=[];
 for(const n of notices){
  const a=await tx.luxuryBlindBoxAllocation.findFirst({where:{id:n.allocationId,sourceKey:'rotation:'+c.id,
   orderId:signed.orderId,customerId:signed.customerId,appId:signed.appId,contractId:signed.contractId,ruleVersionId:signed.ruleVersionId}});
  const parsed=rotationProof.safeParse(a?.readinessSnapshot);
  const payload=verifyRotationNotice(n);
  ensure(n.receivedAt&&n.issuedAt>=c.deliveredAt&&n.receivedAt<=c.returnedAt&&n.receiptHash&&parsed.success&&a&&
   payload.packageHash===signed.packageHash&&+a.startsAt===+n.exchangeAt&&+a.endsAt===Date.parse(payload.endsAt)&&
   a.endsAt<=c.segmentEndAt&&a.startsAt<a.endsAt,409,mismatch,stale);
  const proof=parsed.data;
  const receipt=deliveryProof({...n,withdrawnAt:null},n.receivedAt);
  const ack=proof.notice;
  ensure(receipt.receiptHash===n.receiptHash&&receipt.timely===n.timely&&proof.vehicleId===c.vehicleId&&
   proof.segmentReservationId===c.segmentReservationId&&proof.custodyId===c.id&&proof.fallback.id!==c.vehicleId&&
   proof.packageHash===signed.packageHash&&proof.handoverLocation===payload.handoverLocation&&
   (!proof.deadlineAt||proof.deadlineAt===payload.deadlineAt)&&ack?.receiptId===n.id&&ack.receiptHash===n.receiptHash&&
   ack.receivedAt===n.receivedAt.toISOString()&&ack.timely===n.timely&&ack.revision===n.revision&&
   ack.noticeDueAt===n.noticeDueAt.toISOString()&&ack.candidateFingerprint===n.candidateFingerprint&&
   canonicalHash(ack.items)===canonicalHash(payload.items),409,mismatch,stale);
  result.push({id:n.id,contentHash:n.contentHash,receiptHash:n.receiptHash,candidateFingerprint:n.candidateFingerprint,
   deadlineAt:payload.deadlineAt,receivedAt:ack.receivedAt,exchangeAt:payload.exchangeAt,endsAt:payload.endsAt,timely:receipt.timely});
 }
 return result;
}

async function reviewEvidence(tx:Tx,intervals:ReviewRow[],reviewer:string){
 const ids=[...new Set(intervals.map(i=>i.evidenceFileId))];
 if(!ids.length)return [];
 const files=await tx.storedFile.findMany({where:{id:{in:ids},adminId:reviewer,customerId:null,purpose:'evidence',fieldTaskId:null,
  assetPrivateFile:null,vehicleInspectionFile:null,vehicleDocumentFile:null,archiveFiles:{none:{}},electronicQuarantines:{none:{}},
  electronicSources:{none:{}},electronicFinals:{none:{}}},select:{id:true,sha256:true,size:true},orderBy:{id:'asc'}});
 ensure(files.length===ids.length&&files.every(file=>file.size>0&&/^[a-f0-9]{64}$/.test(file.sha256)),409,
  'BLIND_BOX_ROTATION_EVIDENCE','请为每项归责或排除记录上传本次核验凭据');
 return files;
}

async function assess(tx:Tx,orderId:string,custodyId:string,reviewer:string,intervals:ReviewRow[],now:Date){
 const facts=await returnedCustodyFacts(tx,orderId,custodyId,now,false);
 const {signed,c,terms,receipt}=facts;
 const delivered=await delivery(tx,facts,now);
 const notices=await verifiedNotices(tx,facts);
 const files=await reviewEvidence(tx,intervals,reviewer);
 const windows:ConfirmedWindow[]=notices.filter(n=>n.timely).map(n=>({dueAt:Date.parse(n.deadlineAt),noticeDeliveredAt:Date.parse(n.receivedAt),
  noticeReceiptId:n.id,eligibleCandidateSnapshotId:n.candidateFingerprint,drawEntryEvidenceId:n.receiptHash,exchangeArrangementId:n.contentHash,
  usableUntil:Math.min(+c.returnedAt,Date.parse(n.endsAt))}));
 const history={vehicleId:c.vehicleId,handoverId:c.deliveryHandoverId,returnId:c.returnHandoverId,deliveredAt:+c.deliveredAt,
  serviceEndAt:+c.segmentEndAt,actualReturnAt:+c.returnedAt,retentions:terms};
 const {amountFen,events}=rotationAssessment(history,windows,intervals);
 const source={kind:rotationOverdueType,orderId,custodyId,customerId:signed.customerId,contractId:signed.contractId,packageHash:signed.packageHash,
  vin:c.vin as string,history,delivered,receiptId:receipt.id,receiptHash:receipt.factHash,notices,intervals,files,events,amountFen};
 return {source,sourceHash:canonicalHash(source)};
}
type Source=Awaited<ReturnType<typeof assess>>['source'];
function details(source:Source){
 return {custodyId:source.custodyId,vin:source.vin,deliveredAt:new Date(source.history.deliveredAt).toISOString(),
  returnedAt:new Date(source.history.actualReturnAt).toISOString(),dailyFen:99900,amountFen:source.amountFen,events:source.events};
}
// Build the public timeline from the frozen assessment, never from mutable
// allocation state. Omit reviewer, file references and internal statements.
function timeline(source:Source){
 return {
  notices:source.notices.map(({receivedAt,deadlineAt,exchangeAt,endsAt,timely})=>({receivedAt,deadlineAt,exchangeAt,endsAt,timely})),
  exclusions:source.intervals.filter(i=>i.kind!=='CUSTOMER').map(({startsAt,endsAt,kind})=>({startsAt,endsAt,kind}))
 };
}
function view(source:Source,sourceHash:string,billId?:string|null){
 return {...details(source),settled:billId!==undefined,billId:billId??null,sourceHash,
  ...timeline(source)};
}
function readStored(row:{source:unknown;sourceHash:string;customerId:string;orderId:string;custodyId:string;amount:number}){
 const source=row.source as Source;
 ensure(source?.kind===rotationOverdueType&&row.sourceHash===canonicalHash(source)&&source.customerId===row.customerId&&
  source.orderId===row.orderId&&source.custodyId===row.custodyId&&source.amountFen===row.amount,409,changed,stale);
 return source;
}
export async function readRotationReview(tx:Tx,orderId:string,custodyId:string,reviewer:string,now:Date){
 const prior=await tx.luxuryBlindBoxRotationSettlement.findFirst({where:{custodyId,orderId}});
 if(prior){
  const original=readStored(prior);
  const current=await assess(tx,orderId,custodyId,prior.reviewedBy,original.intervals,now);
  ensure(prior.sourceHash===current.sourceHash,409,changed,stale);
  return view(original,prior.sourceHash,prior.billId);
 }
 const {source,sourceHash}=await assess(tx,orderId,custodyId,reviewer,[],now);
 return view(source,sourceHash);
}
export async function previewRotationReview(tx:Tx,orderId:string,custodyId:string,reviewer:string,now:Date,body:unknown){
 const {intervals}=rotationReviewInput.parse(body);
 const {source,sourceHash}=await assess(tx,orderId,custodyId,reviewer,intervals,now);
 return view(source,sourceHash);
}

export async function settleRotationReview(tx:Tx,orderId:string,custodyId:string,reviewer:string,now:Date,body:unknown,
 race?:Prisma.PrismaClientKnownRequestError){
 const input=submit.parse(body);
 await lockOrder(tx,orderId);
 const {source,sourceHash}=await assess(tx,orderId,custodyId,reviewer,input.intervals,now);
 ensure(sourceHash===input.sourceHash,409,changed,stale);
 const prior=await tx.luxuryBlindBoxRotationSettlement.findUnique({where:{custodyId},include:{
  bill:{select:{orderId:true,customerId:true,type:true,amount:true,idempotencyKey:true}}}});
 if(prior){
  readStored(prior);
  ensure(prior.sourceHash===sourceHash&&prior.orderId===orderId,409,changed,'本车本次轮换已结算，请核对原始记录');
  const bill=prior.bill;
  ensure(prior.amount===0?!prior.billId:bill&&bill.orderId===orderId&&bill.customerId===source.customerId&&
   bill.type===rotationOverdueType&&bill.amount===prior.amount&&bill.idempotencyKey==='b08:'+custodyId,409,changed,stale);
  return view(source,sourceHash,prior.billId);
 }
 if(race)throw race;
 ensure(source.events.length,409,'BLIND_BOX_ROTATION_ON_TIME','未发生轮换期限届满后占用，无须核定超期费用');
 const {amountFen:amount,customerId}=source;
 let billId=null;
 if(amount>0){
  await requireContractReady(tx,orderId,'PAYMENT');
  await assertNoOtherOverdue(tx,orderId);
  const count=await tx.bill.aggregate({where:{orderId,type:rotationOverdueType},_max:{sequence:true}});
  const bill=await tx.bill.create({data:{orderId,customerId,type:rotationOverdueType,sequence:(count._max.sequence??0)+1,amount,
   description:'轮换超期费 · '+source.vin+' · 已扣除非归责时段及宽限',reviewedBy:reviewer,reviewedAt:now,createdBy:reviewer,
   dueDate:new Date(shanghaiDay(now)),idempotencyKey:'b08:'+custodyId,status:'PENDING'}});
  billId=bill.id;
 }
 await tx.luxuryBlindBoxRotationSettlement.create({data:{custodyId,orderId,customerId,billId,amount,
  source:source as Prisma.InputJsonObject,sourceHash,reviewedBy:reviewer,createdAt:now}});
 await audit(tx,reviewer,'BLIND_BOX_ROTATION_SETTLED','orders',orderId,{custodyId,billId,amountFen:amount,sourceHash});
 return view(source,sourceHash,billId);
}
export async function customerRotationReviews(tx:Tx,orderId:string,customerId:string){
 const rows=await tx.luxuryBlindBoxRotationSettlement.findMany({where:{orderId,customerId},orderBy:[{createdAt:'desc'},{id:'desc'}]});
 return {items:rows.map(r=>{
  const source=readStored(r);
  return {orderId,...details(source),...timeline(source),billId:r.billId};
 })};
}
export function isManualRotationFee(description:string){
 return /迟还|晚还|延迟归还|逾期(?:还车|归还|用车)|超时(?:费|附加|占用|归还|还车)|超期(?:费|附加|占用|用车|归还|还车|违约)|原车留用|轮换(?:超|迟|延|违约|费)/.test(description.replace(/\s/g,''));
}
export async function assertNoOtherOverdue(tx:Tx,orderId:string){
 const fees=await tx.bill.findMany({where:{orderId,type:{in:['EXTRA_FEE','RETURN_SETTLEMENT']},status:{not:'VOID'}},select:{description:true}});
 ensure(!fees.some(f=>isManualRotationFee(f.description??'')),409,'BLIND_BOX_ROTATION_FEE_MANAGED','存在相近的手工费用，请先核对归还时段，避免重复计费');
}
export async function guardRotationOverdueBill(tx:Tx,bill:any,order:any,now:Date){
 const row=await tx.luxuryBlindBoxRotationSettlement.findUnique({where:{billId:bill.id}});
 ensure(row&&order.businessKind==='LUXURY_BLIND_BOX'&&bill.type===rotationOverdueType&&bill.orderId===order.id&&
  bill.customerId===order.customerId&&row.orderId===order.id&&row.customerId===order.customerId&&row.createdAt<=now&&
  row.amount===bill.amount&&row.amount>0&&bill.idempotencyKey==='b08:'+row.custodyId,409,changed,stale);
 const source=readStored(row);
 const current=await assess(tx,order.id,row.custodyId,row.reviewedBy,source.intervals,now);
 ensure(row.sourceHash===current.sourceHash,409,changed,stale);
 await assertNoOtherOverdue(tx,order.id);
 return current.source;
}
