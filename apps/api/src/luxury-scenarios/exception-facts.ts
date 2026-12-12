import {frozenRestorationCalendar} from './scheduling-policy';
import {canonicalHash} from '../customers/types';
import {ensure} from '../common/errors';
import {assertMainCarSnapshot} from '../luxury-maincar/policy';
import {sceneServiceEndAt,readSceneServiceSource as readServiceStage} from './service-source';
import {verifiedSwapReceipt,requireDeferralSource} from './exception-evidence';
import {calculateRemedyTimeline} from './exception-timeline';
import {requireNoEffectiveExtension} from './natural-expiry';
import {currentPhysicalReceipt} from '../offline-documents/vehicle-receipt';
import {readTermination} from '../orders/termination';
import {readSignedRemedyChanges} from './exception-amendments';
import {type ExceptionFacts,type ResponsibilitySegment} from './exception-policy';

type FactBody={caseId:string;revision:number;actorId:string;kind:string;sourceJson:any};
export type CaseFact=FactBody & {id:string;sourceHash:string};
export function factHash({caseId,revision,actorId,kind,sourceJson}:FactBody){
 return canonicalHash({caseId,revision,actorId,kind,sourceJson});
}
export function currentFacts(caseId:string,rows:CaseFact[]){
 const active=new Map<string,CaseFact>();
 for(const [index,r] of rows.entries()){
  ensure(r.caseId===caseId&&r.revision===index+1&&factHash(r)===r.sourceHash,409,'EXCEPTION_SOURCE_CHANGED','异常事实来源不一致');
  const predecessor=r.sourceJson.replaces;
  if(predecessor){
   const old=active.get(predecessor.id);
   ensure(old&&r.kind==='RESPONSIBILITY'&&old.kind===r.kind&&old.sourceHash===predecessor.hash,409,'EXCEPTION_SOURCE_CHANGED','更正须引用当前事实版本');
   active.delete(old.id);
  }
  active.set(r.id,r);
 }
 return [...active.values()];
}
export function responseToOffer(facts:CaseFact[],id:string,hash:string){
 const offer=facts.find(r=>r.id===id&&r.kind==='TEMPORARY_OFFER'&&r.sourceHash===hash);
 ensure(offer&&!facts.some(r=>['TEMPORARY_ACCEPTED','TEMPORARY_DECLINED'].includes(r.kind)&&r.sourceJson.offerId===id),409,'TEMPORARY_OFFER_CHANGED','请核对当前尚未响应的临代方案');return offer;
}
export async function confirmedSource(tx:any,b:any){
 const scope={orderId:b.orderId,customerId:b.customerId};
 const out=await tx.orderChange.findFirst({where:{...scope,scenarioId:b.id,kind:'LUXURY_SCENE',leg:'OUTBOUND',status:'APPLIED'}});
 const quote=out?.activeQuoteId&&await tx.delayQuote.findFirst({where:{id:out.activeQuoteId,changeId:out.id,status:'CONFIRMED'}});
 const s=quote?.snapshot,main=assertMainCarSnapshot(b.mainCarSnapshotJson);
 ensure(b.reason==='CUSTOMER_SCENE'&&quote?.confirmedAt&&quote.commercialHash===canonicalHash(s)&&s.scenarioId===b.id&&s.reason===b.reason&&s.orderId===b.orderId&&s.customerId===b.customerId&&s.schema==='LUXURY_SCENE_V1'&&s.mainCarSnapshotHash===main.snapshotHash&&b.mainCarSnapshotHash===main.snapshotHash&&canonicalHash(s.rule)===canonicalHash(main.scenePolicy)&&Date.parse(s.endAt)===+b.endAt&&s.price.serviceEndAt===+b.serviceEndAt&&s.termsSourceId===b.termsSourceId&&s.price.returnDisposition===b.returnDisposition,409,'EXCEPTION_QUOTE_SOURCE','须核对实际出程、已确认场景报价及归还约定');
 const original=await tx.delayQuote.findFirst({where:{id:b.confirmedOutboundQuoteId,changeId:out.id,commercialHash:b.confirmedOutboundQuoteHash}});
 ensure(original?.confirmedAt&&canonicalHash(original.snapshot)===original.commercialHash,409,'EXCEPTION_QUOTE_SOURCE','原始确认报价来源不符');
 return {out,quote,s,main};
}
async function completedAssignment(tx:any,scope:object,changeId:string,vehicleId:string){
 const a=await tx.vehicleAssignment.findFirst({where:{...scope,changeId,vehicleId}});
 if(!a)return null;
 const h=await tx.handover.findFirst({where:{...scope,id:a.deliveryHandoverId,assignmentId:a.id,changeId,vehicleId,status:'COMPLETED'}});
 ensure(h?.completedAt&&h.actualAt?.getTime()===+a.startAt,409,'EXCEPTION_PHYSICAL_SOURCE','实车交付与分配不一致');return {a,h};
}
async function assignmentReturnSource(tx:any,scope:object,a:any){
 if(!a.endAt)return null;
 ensure(a.status==='CLOSED'&&a.returnHandoverId,409,'EXCEPTION_PHYSICAL_SOURCE','已结束的车辆分配缺少接收来源');
 const h=await tx.handover.findFirst({where:{...scope,id:a.returnHandoverId,assignmentId:a.id,vehicleId:a.vehicleId,type:{in:['SWAP_RETURN','RETURN']}}});
 ensure(h,409,'EXCEPTION_PHYSICAL_SOURCE');
 const event=h.type==='SWAP_RETURN'&&h.changeId?await verifiedSwapReceipt(tx,h.changeId):await currentPhysicalReceipt(tx,a.orderId);
 if(event&&event.assignmentId===a.id&&event.handoverId===h.id&&event.vehicleId===a.vehicleId&&+event.receivedAt===+a.endAt)return {id:event.id,hash:canonicalHash(event)};
 ensure(h.status==='COMPLETED'&&h.completedAt&&h.actualAt?.getTime()===+a.endAt,409,'EXCEPTION_PHYSICAL_SOURCE');
 return {id:h.id,hash:h.manifestHash};
}
export async function readTemporaryPossessions(tx:any,scope:object,facts:CaseFact[],asOf:number){
 const result=[];
 for(const response of facts.filter(r=>r.kind==='TEMPORARY_ACCEPTED')){
  const offer=facts.find(r=>r.id===response.sourceJson.offerId&&r.kind==='TEMPORARY_OFFER'&&r.sourceHash===response.sourceJson.offerHash);
  ensure(offer,409,'TEMPORARY_OFFER_CHANGED');
  const acceptedAt=response.sourceJson.respondedAt;
  const bound=facts.find(f=>f.kind==='TEMPORARY_DELIVERY'&&f.sourceJson.responseId===response.id);
  if(!bound||acceptedAt>asOf)continue;
  const ref=bound.sourceJson;
  ensure(ref.offerId===offer.id,409,'TEMPORARY_OFFER_CHANGED');
  const a=await tx.vehicleAssignment.findFirst({where:{...scope,id:ref.assignmentId,vehicleId:offer.sourceJson.vehicleId,deliveryHandoverId:ref.handoverId}});
  ensure(a,409,'EXCEPTION_PHYSICAL_SOURCE');
  const h=await tx.handover.findFirst({where:{...scope,id:a.deliveryHandoverId,assignmentId:a.id,vehicleId:a.vehicleId,status:'COMPLETED'}});
  ensure(h?.completedAt&&h.actualAt?.getTime()===+a.startAt&&h.manifestHash===ref.manifestHash&&(!a.endAt||+a.endAt>acceptedAt),409,'EXCEPTION_PHYSICAL_SOURCE');
  if(+a.startAt>asOf)continue;
  let end=a.endAt?+a.endAt:null;
  const event=await tx.swapReceiptEvent.findFirst({where:{orderId:a.orderId,customerId:a.customerId,assignmentId:a.id,vehicleId:a.vehicleId},select:{changeId:true}});
  if(event){const head=await verifiedSwapReceipt(tx,event.changeId);ensure(head?.assignmentId===a.id,409,'EXCEPTION_PHYSICAL_SOURCE');end=+head.receivedAt;}
  const physical=await currentPhysicalReceipt(tx,a.orderId);
  if(physical?.assignmentId===a.id&&physical.vehicleId===a.vehicleId)end=+physical.receivedAt;
  if(a.endAt&&+a.endAt<=asOf)await assignmentReturnSource(tx,scope,a);
  result.push({monthlyFen:offer.sourceJson.monthlyFen,acceptedAt,deliveredAt:+a.startAt,endedAt:end!==null&&end<=asOf?end:null,acceptanceId:response.id,deliveryId:h.id});
 }
 return result;
}
export async function assembleException(tx:any,ctx:any,asOf:number){
 const {order,booking:b,record,facts}=ctx;
 ensure(Number.isSafeInteger(asOf)&&asOf<=Date.now()&&asOf>=+b.endAt,409,'EXCEPTION_AS_OF','核算时点须介于应归还与当前时间之间');
 const {out,quote,s,main}=await confirmedSource(tx,b);
 const {stage,snapshot}=await readServiceStage(tx,order,b.termsSourceId);
 ensure(stage.snapshotHash===s.termsSourceHash&&sceneServiceEndAt(snapshot)===+b.serviceEndAt,409,'EXCEPTION_TERMS_CHANGED');
 if(asOf>=+b.serviceEndAt)await requireNoEffectiveExtension(tx,order,{orderId:order.id,customerId:b.customerId,sequence:stage.sequence});
 const scope={orderId:order.id,customerId:b.customerId};
 const ret=await tx.orderChange.findFirst({where:{...scope,scenarioId:b.id,kind:'LUXURY_SCENE',leg:'RETURN'}});
 const car=s.candidates.find((v:any)=>v.role==='OUTBOUND');
 ensure(car,409,'EXCEPTION_PHYSICAL_SOURCE');
 const scene=await completedAssignment(tx,scope,out.id,car.vehicleId);
 ensure(scene&&out.targetVehicleId===car.vehicleId&&out.deliveryHandoverId===scene.h.id&&+out.actualCompletedAt===+scene.a.startAt,409,'EXCEPTION_PHYSICAL_SOURCE','须有本场景实际交付及对应实车分配');
 const receipt=ret&&await verifiedSwapReceipt(tx,ret.id);
 if(receipt)ensure(scene&&receipt.orderId===order.id&&receipt.vehicleId===scene.a.vehicleId&&receipt.assignmentId===scene.a.id,409,'EXCEPTION_PHYSICAL_SOURCE');
 const finalReceipt=scene?await currentPhysicalReceipt(tx,order.id):null;
 const finalSource=finalReceipt?.assignmentId===scene?.a.id&&finalReceipt?.vehicleId===scene?.a.vehicleId?finalReceipt:null;
 const assignmentReturn=scene.a.endAt&&+scene.a.endAt<=asOf?await assignmentReturnSource(tx,scope,scene.a):null;
 const returnedAt=receipt?.receivedAt??finalSource?.receivedAt??scene.a.endAt;
 const amendments=await readSignedRemedyChanges(tx,b,quote,asOf);
 const stops:NonNullable<ExceptionFacts['compensationStop']>[]=[...amendments.stops];
 if(ret?.status==='APPLIED'){
  const delivery=await completedAssignment(tx,scope,ret.id,ret.targetVehicleId);
  ensure(delivery&&delivery.h.id===ret.deliveryHandoverId,409,'EXCEPTION_PHYSICAL_SOURCE');
  stops.push({kind:'MAINCAR_RESTORED',at:+delivery.a.startAt,evidenceId:delivery.h.id});
 }
 const terminations=await tx.orderTermination.findMany({where:scope,select:{id:true}});
 for(const t of terminations){
  const chain=await readTermination(tx,t.id),effective=chain.facts.find((f:any)=>f.kind==='EFFECTIVE');
  if(effective)stops.push({kind:'CONTRACT_TERMINATED',at:+effective.occurredAt,evidenceId:effective.id});
 }
 const stop=stops.filter(s=>s.at<=asOf).sort((a,b)=>a.at-b.at)[0];
 const possessions=await readTemporaryPossessions(tx,scope,facts,asOf);
 const segments:ResponsibilitySegment[]=[];
 for(const row of (facts as CaseFact[]).filter(r=>r.kind==='RESPONSIBILITY')){
  const stored=row.sourceJson;
  const f=stored,endAt=Math.min(f.endAt??asOf,asOf);
  if(f.startAt>=endAt)continue;
  const seg={kind:f.kind,startAt:f.startAt,endAt,evidenceId:row.id};
  if(f.kind==='CUSTOMER_DEFERRED_HANDOVER'){
   const decision=requireDeferralSource(ctx,f.deferral,f.startAt,f.endAt);
   const notice=(facts as CaseFact[]).find(n=>n.id===decision.sourceJson.notice.id&&n.kind==='READY_NOTICE'&&n.sourceHash===decision.sourceJson.notice.hash);
   ensure(notice?.sourceJson.readyEvidence.sha256===decision.sourceJson.readyEvidence.sha256&&notice?.sourceJson.notificationId===decision.sourceJson.notificationId,409,'EXCEPTION_DEFERRED_EVIDENCE');
   segments.push({...seg,readyEvidenceId:notice!.sourceJson.readyEvidence.id,noticeEvidenceId:notice!.sourceJson.notificationId});continue;
  }
  segments.push(seg);
 }
 const holidayCalendar=await frozenRestorationCalendar(tx,main,s);
 const physicalFacts:ExceptionFacts={...(holidayCalendar?{holidayCalendar}:{}),...(s.serviceScope?{serviceScope:s.serviceScope}:{}),reason:'CUSTOMER_SCENE',policyVersion:main.scenePolicy.policyVersion as ExceptionFacts['policyVersion'],ruleHash:s.rule.document.contentHash,effectiveReturnAt:+b.endAt,effectiveReturnSourceId:quote.id,serviceEndAt:+b.serviceEndAt,serviceEndSourceId:stage.id,returnDisposition:b.returnDisposition,actualReturnAt:returnedAt&&+returnedAt<=asOf?+returnedAt:null,asOf,mainMonthlyFen:s.mainMonthlyFen,occupiedMonthlyFen:s.sceneMonthlyFen,dailyUpgradeFen:s.price.dailyUpgradeFen,graceUsedMs:0,segments:segments.sort((a,b)=>a.startAt-b.startAt),...(stop?{compensationStop:stop}:{})};
 const previousExecutions=await tx.luxurySettlement.findMany({where:{caseId:record.id,status:'EXECUTED'},select:{id:true,sourceHash:true},orderBy:{id:'asc'}});
 const returnReceipt=receipt??finalSource;
 const physicalSource={
  sceneAssignmentId:scene.a.id,deliveryHandoverId:scene.h.id,deliveryManifestHash:scene.h.manifestHash,
  assignmentReturn,returnReceiptId:returnReceipt?.id??null,returnReceiptHash:returnReceipt?canonicalHash(returnReceipt):null
 };
 const sourceJson={
  schema:'LUXURY_FULFILLMENT_V1',caseId:record.id,...scope,bookingId:b.id,quoteId:quote.id,quoteHash:quote.commercialHash,
  amendments:amendments.sources,extensions:amendments.extensions,possessions,physicalFacts,physicalSource,
  factSources:(facts as CaseFact[]).filter(f=>f.kind!=='EXIT_REQUESTED').map(f=>({id:f.id,hash:f.sourceHash})),previousExecutions
 };
 const sourceHash=canonicalHash(sourceJson);
 let value;try{value=calculateRemedyTimeline(physicalFacts,amendments.extensions,possessions);}catch(_){ensure(false,409,'EXCEPTION_INTERVAL_INVALID','责任区间、时点或依据冲突');}
 return {sourceJson,sourceHash,calculationJson:{...value,lines:value.lines.map((l,i)=>({...l,key:sourceHash+':'+i+':'+l.kind}))}};
}
