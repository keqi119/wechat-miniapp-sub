import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {isCurrentLuxuryCommercialPolicy} from '../luxury-maincar/segmented-policy';
import {ordinaryBreachElapsed,isR4BreachOrder} from './customer-claims-policy';
import {breachAssignments,freezeRoadGround,isRoadGround} from './breach-traffic';
import {billBalanceInclude,balanceFromBill} from '../billing/bill-balance';
import {readTermination} from '../orders/termination';
import {verifyEvidence04} from '../orders/cancellation04-source';
import {assertIndependentStaffReview} from '../partners/capabilities';
import {isMonthlyMainCar} from './monthly-policy';
import {monthlySegmentEndAt} from './monthly-source';
export async function readBreachSources(tx:any,source:any){
 if(!isCurrentLuxuryCommercialPolicy(source.order))return null;
 const bills=await tx.bill.findMany({where:{orderId:source.order.id,customerId:source.order.customerId,status:'PENDING'},include:billBalanceInclude,orderBy:{dueDate:'asc'}});
 const road=isR4BreachOrder(source.order)?{documentRelease:source.order.finalPlanSnapshot.mainCarSnapshot.documentRelease,assignments:await breachAssignments(tx,source.order)}:{};
 return {...road,holderId:source.pin.ownerId,recipients:[{id:source.order.customerId,label:'乙方承租客户'},{id:source.pin.platformSubjectId,label:'丙方平台'}],bills:bills.filter((b:any)=>balanceFromBill(b).payableAmount>0).map((b:any)=>({id:b.id,title:(b.description||'本单待付费用')+' · 到期日 '+b.dueDate.toISOString().slice(0,10)}))};
}
export async function freezeBreachGround(tx:any,order:any,input:any){
 const b=input.breach;if(!b){ensure(!(isCurrentLuxuryCommercialPolicy(order)&&input.holderId===order.finalPlanSnapshot.lessorSnapshot.ownerId&&['UNCURED_RENT_DEFAULT','SERIOUS_BREACH'].includes(input.ground)),409,'BREACH_STRUCTURED_SOURCE_REQUIRED','本版合同的客户严重违约须明确结构化事实及对应来源');return null;}
 ensure(isCurrentLuxuryCommercialPolicy(order)&&input.holderId===order.finalPlanSnapshot.lessorSnapshot.ownerId,409,'BREACH_CONTRACT_REQUIRED','严重违约须由本合同出租方依适用条款主张');
 const at=Date.parse(input.effectAt);let dueAt:string|null=null,reference:any=null;
 if(b.category==='OVERDUE_PAYMENT'){
  ensure(input.ground==='UNCURED_RENT_DEFAULT',409,'BREACH_GROUND_MISMATCH');
  const bill=await tx.bill.findUnique({where:{id:b.billId??''},include:billBalanceInclude});ensure(bill?.orderId===order.id&&bill.customerId===order.customerId&&bill.status==='PENDING',409,'BREACH_DEBT_REQUIRED');
  const balance=balanceFromBill(bill);ensure(balance.payableAmount>0,409,'BREACH_DEBT_REQUIRED');
  dueAt=new Date(Date.parse(bill.dueDate.toISOString().slice(0,10)+'T00:00:00+08:00')+86400000).toISOString();reference={billId:bill.id,type:bill.type,amount:bill.amount,dueDate:bill.dueDate.toISOString(),unpaidAmount:balance.payableAmount};
 }else if(b.category==='OVERDUE_RETURN'){
  ensure(input.ground==='SERIOUS_BREACH',409,'BREACH_GROUND_MISMATCH');
  const segment=await tx.luxuryServiceSegment.findFirst({where:{orderId:order.id,status:'ACTIVE'},orderBy:{sequence:'desc'}});
  ensure(segment&&order.currentAssignmentId,409,'BREACH_RETURN_REQUIRED');
  if(isMonthlyMainCar(order)){
   const {subscriptionSource,assertSegmentSource}=await import('./read');
   const {subscription}=await subscriptionSource(tx,order.id);
   assertSegmentSource(segment,subscription);
   dueAt=monthlySegmentEndAt(segment,subscription.validUntil).toISOString();
  }else dueAt=new Date(+segment.endDate-8*3600000).toISOString();
  reference={segmentId:segment.id,segmentSnapshotHash:segment.snapshotHash,assignmentId:order.currentAssignmentId};
 }else if(isRoadGround(b.category)){
  reference=await freezeRoadGround(tx,order,input);
 }else ensure(['USE_VIOLATION','MATERIAL_RISK'].includes(b.category)&&input.ground==='SERIOUS_BREACH',409,'BREACH_GROUND_MISMATCH');
 if(dueAt)ensure(ordinaryBreachElapsed(Date.parse(dueAt),at),409,'BREACH_TOO_EARLY','普通欠费或迟还须超过三个自然日');
 return {schema:'LUXURY_CUSTOMER_BREACH_V2',category:b.category,clause:b.clause,dueAt,reference,determinedAt:input.effectAt};
}
export async function recheckRoadGround(tx:any,order:any,p:any){
 const b=p.breach;
 if(!isRoadGround(b?.category))return;
 const files=new Set(p.evidence.map((e:any)=>e.id));
 ensure(p.groundEvidenceFileIds.every((id:string)=>files.has(id)),409,'BREACH_GROUND_EVIDENCE_REQUIRED','本次违约事实缺少已核对的原始凭据');
 const current=await freezeRoadGround(tx,order,{...p,breach:b.reference?.facts});
 ensure(b.category===current.facts.category&&b.clause===current.facts.clause&&canonicalHash(current)===canonicalHash(b.reference),409,'BREACH_FACT_SOURCE_CHANGED','违约事实与车辆实际交付记录不一致');
}
export async function readBreachTermination(tx:any,order:any,id:string){
 ensure(isCurrentLuxuryCommercialPolicy(order),409,'BREACH_CONTRACT_REQUIRED');
 const chain=await readTermination(tx,id),r=chain.record,p=r.proposal,b=p.breach,e=chain.facts.find((f:any)=>f.kind==='EFFECTIVE'),latest=await tx.orderTermination.findFirst({where:{orderId:order.id},orderBy:{version:'desc'}});
 ensure(r.id===latest?.id&&r.orderId===order.id&&r.customerId===order.customerId&&r.kind==='UNILATERAL'&&p.holderId===order.finalPlanSnapshot.lessorSnapshot.ownerId&&b?.schema==='LUXURY_CUSTOMER_BREACH_V2'&&e&&e.payload.basis==='VERIFIED_GROUND_AND_NOTICE',409,'BREACH_TERMINATION_REQUIRED','须先核验严重违约的有效解除及通知');
 const review=chain.facts.find((f:any)=>f.kind==='VERIFIED'&&f.id===e.payload.reviewFactId);ensure(review&&review.factHash===e.payload.reviewFactHash,409,'BREACH_REVIEW_REQUIRED');
 await assertIndependentStaffReview(tx,review.actorId,[r.createdBy,...p.evidence.map((f:any)=>f.adminId).filter(Boolean)],'BREACH_INDEPENDENT_REVIEW');await verifyEvidence04(tx,p.evidence);
 await recheckRoadGround(tx,order,p);
 if(b.dueAt)ensure(ordinaryBreachElapsed(Date.parse(b.dueAt),Date.parse(b.determinedAt)),409,'BREACH_TOO_EARLY');
 return {terminationId:r.id,sourceHash:r.sourceHash,proposalHash:r.proposalHash,effectiveFactId:e.id,effectiveFactHash:e.factHash,effectiveAt:e.occurredAt.toISOString(),breach:b,evidence:p.evidence,proofHash:canonicalHash({sourceHash:r.sourceHash,proposalHash:r.proposalHash,effectiveFactHash:e.factHash})};
}

/** Customer cooperation with an ordinary receipt does not change the verified cause of termination. */
export async function assertNoEffectiveCustomerBreach(tx:any,order:any){
 if(!isCurrentLuxuryCommercialPolicy(order))return;
 const row=await tx.orderTermination.findFirst({where:{orderId:order.id,customerId:order.customerId},orderBy:{version:'desc'}});
 if(!row?.proposal?.breach)return;
 const chain=await readTermination(tx,row.id);
 ensure(!chain.facts.some((f:any)=>f.kind==='EFFECTIVE'),409,'RESPONSIBILITY_BREACH_SOURCE','客户严重违约解除须通过本单专门收车及严重违约结算处理，客户确认归还不改变责任来源');
}
