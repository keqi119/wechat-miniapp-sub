import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {ensure} from '../common/errors';
import {releaseCustodyOffer} from './designation-offer-release';
import {audit,hash,key} from '../common/data';
import {canonicalHash} from '../customers/types';
import {requireCurrentQualification} from '../customers/qualifications';
import {insuredWindowVersions} from '../insurance/delivery-coverage';
import {readSceneOccupancy} from '../luxury-scenarios/inventory';
import {readLuxuryAgreementSnapshot} from '../partners/simple-agreements';
import {depositApplicationInclude,depositPaymentCapacity} from '../billing/deposit-applications';
import {lockOrder} from '../offline-documents/readiness';
import {archiveCommand} from '../offline-documents/command';
import {requireSignedDraw} from './r4-contract';
import {flexRule} from './flex-policy';
import {drawRelease} from './draw-release';
import {verifiedCustodyHead} from './custody-chain';
import {requireDeliverySupply} from './retention-supply';
import {parseBlindBoxPackageSnapshot} from './package-policy';
import {initialId} from './initial-input';
import {parseBlindBoxR4Terms} from './r4-order-terms';
import {previewRetentionRent} from './rotation-pricing';
import {readEffectiveRotationDeadline,retentionBody,retentionWindow} from './retention-policy';

const instant=z.iso.datetime({offset:true}).transform(v=>new Date(v));
export const retentionInput=z.object({custodyId:initialId,startsAt:instant,endsAt:instant,
 handoverLocation:z.string().trim().min(2).max(200).regex(/^[^{}【】\r\n]+$/),idempotencyKey:key}).strict();
export const retentionConfirmation=z.object({revision:z.number().int().nonnegative(),sourceHash:z.string().regex(/^[a-f0-9]{64}$/),idempotencyKey:key}).strict();
export const retentionBillType='BLIND_BOX_RETENTION_RENT';
const fmt=(at:Date)=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',dateStyle:'short',timeStyle:'medium',hourCycle:'h23'}).format(at);
export async function retentionSource(tx:any,orderId:string,input:Pick<z.infer<typeof retentionInput>,'custodyId'|'startsAt'|'endsAt'|'handoverLocation'>,now:Date,except?:string,stayRequestHash?:string){
 await lockOrder(tx,orderId);
 const signed=await requireSignedDraw(tx,orderId);
 const order=await tx.order.findUniqueOrThrow({where:{id:orderId}});
 const custody=await tx.luxuryBlindBoxCustody.findFirst({where:{id:input.custodyId,orderId,customerId:signed.customerId,contractId:signed.contractId}});
 ensure(custody&&!custody.returnedAt&&order.status==='ACTIVE'&&order.currentAssignmentId===custody.assignmentId,409,'BLIND_BOX_RETENTION_CUSTODY','留用只可办理当前实际在用车辆');
 const {startsAt,endsAt}=input, vehicleId=custody.vehicleId;
 await tx.$queryRaw`SELECT id FROM "Vehicle" WHERE id=${vehicleId} FOR UPDATE`;
 const car=await tx.vehicle.findFirst({where:{id:vehicleId,vin:custody.vin,status:'IN_USE',reservedOrderId:orderId,holdId:null,virtualAcceptanceScopeId:null,
  operationalRestrictions:{none:{status:'ACTIVE',scopes:{has:'ALLOCATION'}}},assignments:{some:{id:custody.assignmentId,status:'ACTIVE',customerId:signed.customerId,orderId}}},include:{modelDefinition:true}});
 ensure(car?.modelDefinition?.modelYear,409,'BLIND_BOX_RETENTION_VEHICLE','当前车辆状态、档案或排单限制不支持留用');
 const deadline=await readEffectiveRotationDeadline(tx,custody);
 const prior=await tx.luxuryBlindBoxRetention.findMany({where:{custodyId:custody.id,...(except?{id:{not:except}}:{}),status:{in:['AWAITING_SIGNATURE','EFFECTIVE','REVIEW']}},select:{startsAt:true,endsAt:true}});
 retentionWindow(now,startsAt,endsAt,deadline,custody.segmentEndAt,prior);
 const rotation=await tx.luxuryBlindBoxAllocation.findUnique({where:{sourceKey:'rotation:'+custody.id}});
 ensure(!rotation||['READY','CANCELLED'].includes(rotation.status),409,'BLIND_BOX_RETENTION_EXCHANGE','已有抽取或确认的轮换车辆，请先协调轮换安排');
 const blocks=await readSceneOccupancy(tx,[vehicleId],startsAt,endsAt);
 ensure(!blocks.some(b=>b.start<endsAt&&b.end>startsAt),409,'BLIND_BOX_RETENTION_STOCK','留用期间存在其他排单、预约或维修');
 const agreement=await readLuxuryAgreementSnapshot(tx,vehicleId,{startsAt,endsAt});
 const plan=order.finalPlanSnapshot,pkg=parseBlindBoxPackageSnapshot(plan.blindBoxPackageSnapshot);
 ensure(agreement,409,'BLIND_BOX_RETENTION_LESSOR','供车授权未覆盖本次完整留用期间');
 const owner=await tx.vehicleOwner.findFirst({where:{id:agreement.ownerId,status:{not:'SUSPENDED'}}});
 const head=await verifiedCustodyHead(tx,order,signed.contractId,plan.partiesSnapshot,now);
 const original=plan.partiesSnapshot.find((p:any)=>p.role==='OWNER');
 const crossSupply=requireDeliverySupply(head?.supply,custody,original,owner);
 // B01 freezes the credit code in lessorSnapshot, not in the signer list.
 const issuer=crossSupply?await tx.vehicleOwner.findUnique({where:{id:original.partyId}}):owner;
 ensure(issuer&&issuer.status!=='SUSPENDED'&&issuer.id===plan.lessorSnapshot.ownerId&&issuer.name===original.name&&
  issuer.subjectType===original.subjectType&&(issuer.creditCode??null)===(plan.lessorSnapshot.creditCode??null),
  409,'BLIND_BOX_RETENTION_LESSOR','订阅出租方资料已变化');
 const policies=await insuredWindowVersions(tx,vehicleId,startsAt,endsAt);
 ensure(policies?.length,409,'BLIND_BOX_RETENTION_INSURANCE','请核验覆盖完整留用期的保险及原件');
 const versions=await tx.insurancePolicyVersion.findMany({where:{id:{in:policies}},select:{fileIds:true}});
 const bindings=await tx.insurancePolicyFile.findMany({where:{vehicleIds:{has:vehicleId},fileId:{in:[...new Set<string>(versions.flatMap((p:any)=>p.fileIds))]}},select:{fileId:true}});
 const attachments=await tx.storedFile.findMany({where:{id:{in:bindings.map((b:any)=>b.fileId)}},select:{id:true,sha256:true},orderBy:{id:'asc'}});
 ensure(attachments.length,409,'BLIND_BOX_RETENTION_INSURANCE','本车保险原件未绑定');
 const qualification=await requireCurrentQualification(tx,signed.customerId,undefined,endsAt);
 const depositPayments=await tx.payment.findMany({where:{customerId:signed.customerId,status:'SUCCEEDED',bill:{orderId,type:{in:['DEPOSIT','DEPOSIT_ADJUSTMENT']}}},include:{refunds:true,depositApplications:{include:depositApplicationInclude}}});
 const depositAvailable=depositPayments.reduce((n:number,p:any)=>n+depositPaymentCapacity(p,p.depositApplications),0);
 const template=await tx.legalDocument.findUnique({where:{id:pkg.documents.designated.id}});
 retentionBody(template,'VEHICLE_SWAP',true);
 ensure(template.type===pkg.documents.designated.type&&template.version===pkg.documents.designated.version&&
  drawRelease(signed.ruleVersionId).matchesRef('designated',pkg.documents.designated),409,'BLIND_BOX_RETENTION_TEMPLATE');
 const terms=parseBlindBoxR4Terms(plan.blindBoxQuote.orderTerms,plan.months);
 const preview=previewRetentionRent({vehicleId,handoverId:custody.deliveryHandoverId,returnedAt:null,deliveredAt:+custody.deliveredAt,serviceEndAt:+custody.segmentEndAt},+startsAt,+endsAt);
 let duration;
 if(signed.ruleVersionId===flexRule){
  const proof=await (await import('./segment-source')).verifiedDrawUse(tx,orderId,now);
  const pause=await (await import('./flex-pause-events')).pauseLog(tx,proof);
  const request=(await (await import('./flex-stay-events')).stayLog(tx,pause.head)).byCar.get(custody.id);
  if(!except)ensure(request?.action==='REQUEST'?request.eventHash===stayRequestHash:!stayRequestHash,
   409,'DRAW_STAY_PENDING','请从客户原车留用申请核对时间并出具报价');
  if(pause.last?.action==='APPROVE'){
   const plan=pause.last.source as {plannedAt:number};
   ensure(+endsAt<=plan.plannedAt,409,'DRAW_STAY_PAUSE','留用不能超过已安排的暂停交还时间');
  }
  const {balance:b}=await (await import('./flex-account')).flexAccount(tx,proof,now,false,pause);
  const remainingAtStartMs=b.totalLeftMs-(+startsAt-+now);
  ensure(b.state==='ACTIVE'&&proof.custodies.at(-1)?.id===custody.id&&b.expiresAt&&+endsAt<=b.expiresAt&&
   +endsAt-+startsAt<=remainingAtStartMs,409,'DRAW_RETENTION_DURATION','留用须在剩余订阅用时和原使用有效期内');
  duration={remainingAtStartMs,expiresAt:b.expiresAt};
 }
 const source={...(duration?{kind:'R5_RETENTION',duration,...(stayRequestHash?{stayRequestHash}:{})}:{kind:'R4_RETENTION'}),...(crossSupply?{crossSupply}:{}),orderId,customerId:signed.customerId,contractId:signed.contractId,packageHash:pkg.snapshotHash,packageName:pkg.name,
  custodyId:custody.id,segmentId:custody.segmentReservationId,deliveryId:custody.deliveryHandoverId,vehicleId,vin:custody.vin,plate:car.plateNumber,
  model:car.modelDefinition.name,year:car.modelDefinition.modelYear,ownerId:owner.id,ownerName:owner.name,agreementId:agreement.agreementVersionId,agreementHash:agreement.contentHash,
  ...(agreement.luxuryTerm?{cooperationTermHash:agreement.luxuryTerm.termHash,cooperationArchiveId:agreement.luxuryTerm.archiveVersionId}:{}),
  period:{startsAt:startsAt.toISOString(),endsAt:endsAt.toISOString(),deadlineAt:deadline.toISOString(),segmentEndAt:custody.segmentEndAt.toISOString()},
  template:{...pkg.documents.designated,bodyHash:hash(template.content)},insurance:attachments,policies,qualificationId:qualification.id,
  depositFen:pkg.depositFen,availableDepositFen:depositAvailable,estimatedFen:preview.estimatedRetentionFen,monthlyFen:pkg.monthlyFen,handoverLocation:input.handoverLocation,
  returnPlan:+endsAt===+custody.segmentEndAt?'用车段末归还原车':'原套餐内正常轮换，提前72小时通知并提供可执行的交接安排',collection:{payee:terms.payee,collectionAgent:terms.collectionAgent,refundPayer:terms.refundPayer,refundAgent:terms.refundAgent,channel:terms.channel,authorityReference:terms.authorityReference}};
 return {source,sourceHash:canonicalHash(source),order,custody,template};
}
export async function createRetentionOffer(tx:any,orderId:string,body:unknown,actor:{id:string;role:string},now:Date,stayRequestHash?:string){
 const input=retentionInput.parse(body);
 return archiveCommand(tx,actor,orderId,'BLIND_BOX_RETENTION_OFFER',{...input,startsAt:input.startsAt.toISOString(),endsAt:input.endsAt.toISOString()},async()=>{
  const {source,sourceHash}=await retentionSource(tx,orderId,input,now,undefined,stayRequestHash);
  const existing=await tx.luxuryBlindBoxRetention.findUnique({where:{orderId_sourceHash:{orderId,sourceHash}}});
  if(existing)return {id:existing.id,revision:existing.revision,status:existing.status};
  const offer=await tx.luxuryBlindBoxRetention.create({data:{id:'b04_'+randomUUID(),orderId,customerId:source.customerId,custodyId:source.custodyId,vehicleId:source.vehicleId,ownerId:source.ownerId,
   startsAt:input.startsAt,endsAt:input.endsAt,source,sourceHash,createdBy:actor.id}});
  await audit(tx,actor.id,'BLIND_BOX_RETENTION_OFFER','orders',orderId,{retentionId:offer.id,sourceHash});
  return {id:offer.id,revision:offer.revision,status:offer.status};
 });
}
export async function verifyRetentionOffer(tx:any,offer:any,at:Date){
 const verified=await retentionSource(tx,offer.orderId,{custodyId:offer.custodyId,startsAt:offer.startsAt,endsAt:offer.endsAt,handoverLocation:offer.source.handoverLocation},at,offer.id,offer.source.stayRequestHash);
 ensure(verified.sourceHash===offer.sourceHash&&canonicalHash(offer.source)===offer.sourceHash,409,'BLIND_BOX_RETENTION_CHANGED','车辆、档期、保险或商务条件有变化，请重新报价确认');
 return verified;
}
export async function confirmRetentionOffer(tx:any,orderId:string,id:string,customerId:string,body:unknown,now:Date){
 const input=retentionConfirmation.parse(body);
 await lockOrder(tx,orderId);
 const offer=await tx.luxuryBlindBoxRetention.findFirst({where:{id,orderId,customerId}});
 ensure(offer,404,'NOT_FOUND','本单无此留用报价');
 return archiveCommand(tx,{id:customerId,role:'CUSTOMER'},id,'BLIND_BOX_RETENTION_CONFIRM',input,async()=>{
  ensure(offer.status==='OFFERED'&&offer.revision===input.revision&&offer.sourceHash===input.sourceHash,409,'BLIND_BOX_RETENTION_CHANGED','请重新读取留用报价');
  await verifyRetentionOffer(tx,offer,now);
  await releaseCustodyOffer(tx,orderId,offer.custodyId,now,customerId,'已确认原车留用安排','CUSTOMER');
  const contract=await tx.contract.create({data:{orderId,customerId,executionMode:'ELECTRONIC',kind:'AMENDMENT',documentHash:offer.sourceHash,documentId:offer.source.template.id,templateVersion:offer.source.template.version}});
  const row=await tx.luxuryBlindBoxRetention.update({where:{id,revision:input.revision},data:{customerConfirmedAt:now,status:'AWAITING_SIGNATURE',contractId:contract.id,revision:{increment:1}}});
  await audit(tx,customerId,'BLIND_BOX_RETENTION_PRICE_CONFIRMED','orders',orderId,{id,contractId:contract.id,sourceHash:offer.sourceHash},'CUSTOMER');
  return {id,status:row.status,revision:row.revision};
 });
}
export const retentionTime=fmt;
