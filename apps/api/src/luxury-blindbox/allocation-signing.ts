import type {Prisma} from '@prisma/client';
import {hash} from '../common/data';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {loadElectronicArchiveProof} from '../electronic-documents/archive';
import type {ElectronicPreparationContext} from '../electronic-documents/prepare';
import type {ArchiveParty} from '../offline-documents/parties';
import {readLuxuryAgreementSnapshot} from '../partners/simple-agreements';
import {allocationDocumentKinds,allocationDocumentLabels,type AllocationDocumentKind} from './allocation-document-kinds';
import {approvedBlindBoxDocument,parseBlindBoxPackageSnapshot,type BlindBoxPackageSnapshot} from './package-policy';
import {drawRelease,releaseByType} from './draw-release';
import {flexRule,flexTerms} from './flex-policy';
import {requireSignedDraw} from './r4-contract';
import type {DrawCandidateSnapshot} from './draw';
import {rotationProof} from './rotation-policy';
import {parseBlindBoxR4Terms} from './r4-order-terms';
import {blindBoxAllocationSections} from './allocation-sheets';
import {depositApplicationInclude,depositPaymentCapacity} from '../billing/deposit-applications';
import {readEffectiveRotationDeadline} from './retention-policy';
import {allocationDisclosure} from './allocation-disclosure';
import {requireCurrentQualification} from '../customers/qualifications';

type Tx=Prisma.TransactionClient;
const subjectType='BLIND_BOX_ALLOCATION';
type CheckedReturn=Awaited<ReturnType<typeof import('./designation-recovery').verifyRecoveryDelivery>>['forDocument'];
export async function readAllocationSigningSource(tx:Tx,allocationId:string,checkedReturn?:CheckedReturn){
 const row=await tx.luxuryBlindBoxAllocation.findUnique({where:{id:allocationId},include:{order:true,draws:{orderBy:{revision:'asc'}}}});
 const draw=row?.draws.at(-1);
 ensure(row&&row.status==='CONFIRMED'&&row.currentVehicleId&&draw&&draw.vehicleId===row.currentVehicleId&&draw.holdId===row.currentHoldId&&
  draw.revision+1===row.revision&&draw.modelKey===row.currentModelKey,409,'BLIND_BOX_DOCUMENT_VEHICLE_REQUIRED','请先由客户确认本次抽取的实车');
 const signed=await requireSignedDraw(tx,row.orderId);
 ensure(signed.appId===row.appId&&signed.customerId===row.customerId&&signed.contractId===row.contractId&&signed.ruleVersionId===row.ruleVersionId,
  409,'BLIND_BOX_ALLOCATION_DOCUMENT_SOURCE','配车单与本次已签合同不匹配');
 const plan=row.order.finalPlanSnapshot as any,pkg=parseBlindBoxPackageSnapshot(plan.blindBoxPackageSnapshot);
 const originalLessorId=plan.lessorSnapshot.ownerId as string;
 const snapshot=draw.candidateSnapshot as unknown as DrawCandidateSnapshot;
 const vehicle=snapshot.items.find(item=>item.key===draw.modelKey)?.vehicles.find(item=>item.vehicleId===draw.vehicleId);
 const actual=await tx.vehicle.findUniqueOrThrow({where:{id:draw.vehicleId},include:{modelDefinition:true}});
 ensure(pkg.snapshotHash===signed.packageHash&&vehicle&&vehicle.vehicleModelId===draw.vehicleModelId&&vehicle.modelYear===draw.modelYear&&
  vehicle.agreementVersionId===draw.agreementVersionId&&actual.modelDefinitionId===vehicle.vehicleModelId&&actual.modelDefinition?.modelYear===vehicle.modelYear,
  409,'BLIND_BOX_ALLOCATION_DOCUMENT_SOURCE','抽取结果与实车年款或合作协议不一致');
 const agreement=await readLuxuryAgreementSnapshot(tx,actual.id,{startsAt:row.startsAt,endsAt:row.endsAt});
 ensure(agreement&&agreement.ownerId===vehicle.lessorId&&agreement.agreementVersionId===vehicle.agreementVersionId&&agreement.contentHash===vehicle.agreementHash,
  409,'BLIND_BOX_ALLOCATION_DOCUMENT_AUTHORITY','本次实车的出租主体、合作授权或覆盖期间已变化');
 const base=await tx.electronicSigningTask.findUniqueOrThrow({where:{contractId:row.contractId},include:{archiveVersion:true}});
 const parties=base.archiveVersion.partiesSnapshot as unknown as ArchiveParty[];
 const orig=parties.find(p=>p.role==='OWNER'),platform=parties.find(p=>p.role==='PLATFORM');
 ensure(orig?.partyId===originalLessorId&&platform&&parties.find(p=>p.role==='CUSTOMER')?.partyId===row.customerId,409,'BLIND_BOX_ALLOCATION_DOCUMENT_SOURCE','原订阅合同的签署主体不匹配');
 const owner=await tx.vehicleOwner.findUniqueOrThrow({where:{id:vehicle.lessorId}});
 const signedParties=[...parties];
 if(owner.id!==originalLessorId){
  ensure(!parties.some(p=>p.partyId===owner.id),409,'BLIND_BOX_ALLOCATION_DOCUMENT_PARTIES','请核对实际出租方与其余签约主体');
  signedParties.push({role:'ACTUAL_OWNER',partyId:owner.id,name:owner.name,subjectType:owner.subjectType,creditCode:owner.creditCode??undefined});
 }
 const rot=row.sourceKey.startsWith('rotation:')?rotationProof.parse(row.readinessSnapshot):null;
 const resumed=row.sourceKey.startsWith('resume:')?await (await import('./flex-resume-events')).signedResume(tx,row):null;
 const {order:_order,draws:_draws,...allocation}=row;
 const restored=row.sourceKey.startsWith('recovery:')?
  checkedReturn?checkedReturn(tx,allocation):await (await import('./designation-recovery')).readRecovery(tx,row,new Date()):null;
 const segmentId=resumed?.proof.segmentReservationId??restored?.proof.segmentReservationId??rot?.segmentReservationId??plan.blindBoxReservation.id;
 const segment=await tx.luxuryBlindBoxReservation.findFirstOrThrow({where:{id:segmentId,orderId:row.orderId,customerId:row.customerId,status:'PROMOTED'}});
 const prior=rot?await tx.luxuryBlindBoxCustody.findFirstOrThrow({where:{id:rot.custodyId,contractId:row.contractId,orderId:row.orderId},}):null;
 const terms=parseBlindBoxR4Terms(plan.blindBoxQuote?.orderTerms,plan.months);
 const qualification=await requireCurrentQualification(tx,row.customerId,undefined,row.endsAt);
 const disclosure=await allocationDisclosure(tx,row.id,{customerId:row.customerId,appId:row.appId});
 ensure(disclosure.receiptAt,409,'BLIND_BOX_DISCLOSURE_REQUIRED','签署前请客户本人核对并确认收到本次实车、实际出租方及保险资料');
 const advertised=await tx.auditLog.findFirst({where:{actorType:'CUSTOMER',actorId:row.customerId,resourceId:row.id,
  resourceType:'luxury-blind-box-allocations',action:'BLIND_BOX_DRAW_DISCLOSED',data:{path:['fingerprint'],equals:snapshot.fingerprint}},orderBy:{createdAt:'asc'}});
 ensure(advertised&&advertised.createdAt<=draw.createdAt,409,'BLIND_BOX_DRAW_DISCLOSURE_REQUIRED','缺少本人抽取前的候选清单展示记录');
 const depositPayments=await tx.payment.findMany({where:{customerId:row.customerId,status:'SUCCEEDED',bill:{orderId:row.orderId,type:'DEPOSIT',sequence:0}},
  include:{refunds:true,depositApplications:{include:depositApplicationInclude}}});
 const depositPaid=depositPayments.reduce((sum,p)=>sum+p.amount,0);
 const depositAvailable=depositPayments.reduce((sum,p)=>sum+depositPaymentCapacity(p,p.depositApplications),0);
 const deadline=prior?await readEffectiveRotationDeadline(tx,prior):null;
 const flex=pkg.ruleVersionId===flexRule;
 const position=resumed?.proof.position??rot?.position??restored?.proof.position;
 if(resumed)ensure(position&&resumed.prior.returnedAt,409,'DRAW_BALANCE_SOURCE','请先核对再次启用时的余额和交还凭据');
 const facts={
  ...(flex?{term:flexTerms(plan.months),...(position?{position}:{})}:{}),
  orderId:row.orderId,customerId:row.customerId,allocationId:row.id,allocationRevision:row.revision,mainContractId:row.contractId,mainNumber:base.archiveVersion.contractNumber,
  packageName:pkg.name,packageVersion:pkg.version,poolVersionId:row.poolVersionId,packageHash:pkg.snapshotHash,ruleVersionId:pkg.ruleVersionId,
  segmentId,segmentEndAt:(resumed?new Date(resumed.proof.segmentEndAt):flex&&prior?prior.segmentEndAt:flex&&restored?new Date(restored.source.s.v.f.segmentEndAt):segment.endsAt).toISOString(),startsAt:row.startsAt.toISOString(),endsAt:row.endsAt.toISOString(),confirmedAt:row.updatedAt.toISOString(),
  ...(resumed?(await import('./flex-resume-events')).resumeArchive(resumed):{}),
  location:resumed?.proof.handoverLocation??restored?.proof.handoverLocation??rot?.handoverLocation??terms.handoverLocation,
  ...(restored?{recovery:{allocationId:restored.proof.priorAllocationId,designationId:restored.proof.designationId,
   oldVin:restored.source.s.v.f.manifest.vin,offerHash:restored.proof.offerHash,transferHash:restored.proof.transferHash,
   mechanism:(row.draws[0].candidateSnapshot as {mechanism:string}).mechanism}}:{}),
  originalLessorId,actualLessorId:owner.id,actualLessorName:owner.name,actualLessorCode:owner.creditCode,actualLessorAddress:owner.address,
  actualLessorPhone:owner.ordinaryContactPhone||owner.contactPhone,agreementVersionId:vehicle.agreementVersionId,agreementHash:vehicle.agreementHash,
  vehicleId:actual.id,vehicleModelId:draw.vehicleModelId,vin:actual.vin,plateNumber:actual.plateNumber,model:actual.brand+' '+actual.model,year:vehicle.modelYear,
  condition:actual.conditionDisclosure,qualificationId:qualification.id,terms,monthlyFen:pkg.monthlyFen,depositFen:pkg.depositFen,depositPaid,depositAvailable,kilometersPerMonth:pkg.kilometersPerMonth,
  drawPresentedAt:advertised.createdAt.toISOString(),disclosureHash:disclosure.fingerprint,disclosureReceivedAt:disclosure.receiptAt,
  draws:row.draws.map(d=>({id:d.id,modelKey:d.modelKey,modelYear:d.modelYear,points:d.pointsSpent,createdAt:d.createdAt.toISOString(),snapshot:d.candidateSnapshot as unknown as DrawCandidateSnapshot})),
  policies:disclosure.manifest.policies.map(p=>({id:p.id,insurer:p.insurer,number:p.number,start:p.start,end:p.end,
   coverage:p.coverage,terms:p.terms,fileIds:p.files.map(file=>file.id)})),
  rotation:prior&&rot&&deadline?{oldVin:prior.vin,allocationId:prior.allocationId,deadline:deadline.toISOString(),notice:rot.notice??null}:null,
 };
 ensure(facts.vin&&facts.plateNumber&&facts.condition?.trim()&&facts.actualLessorAddress?.trim()&&facts.actualLessorPhone?.trim(),409,'BLIND_BOX_ALLOCATION_DOCUMENT_FACTS','请补齐车况披露、车牌及实际出租方联系资料');
 return {row,package:pkg,facts,parties:signedParties,platformId:platform.partyId,kinds:allocationDocumentKinds(originalLessorId,owner.id)};
}
export type AllocationFacts=Awaited<ReturnType<typeof readAllocationSigningSource>>['facts'];

export async function archiveAllocationDocument(tx:Tx,task:{id:string;kind:AllocationDocumentKind;archiveVersionId:string;contractId:string;orderId:string;customerId:string;businessHash:string}){
 const proof=await loadElectronicArchiveProof(tx,task.archiveVersionId);
 const version=await tx.archiveVersion.findUniqueOrThrow({where:{id:task.archiveVersionId},include:{archive:true}});
 ensure(proof?.taskId===task.id&&proof.kind===task.kind&&proof.businessHash===task.businessHash&&version.archive.subjectType===subjectType&&
  version.archive.orderId===task.orderId&&version.archive.kind===task.kind&&version.archive.currentApprovedVersionId===version.id,409,'BLIND_BOX_ALLOCATION_DOCUMENT_SOURCE');
 const updated=await tx.contract.updateMany({where:{id:task.contractId,orderId:task.orderId,customerId:task.customerId,kind:task.kind,
  documentHash:task.businessHash,documentId:version.templateId,offlineArchiveId:version.archiveId,
  OR:[{signedFileId:null},{signedFileId:proof.finalFile.id}]},data:{status:'SIGNED',signedFileId:proof.finalFile.id}});
 ensure(updated.count===1,409,'BLIND_BOX_ALLOCATION_DOCUMENT_SOURCE','签后文件与订单或配车文书不一致');
}

export async function allocationPreparation(tx:Tx,kind:AllocationDocumentKind,allocationId:string):Promise<ElectronicPreparationContext>{
 const source=await readAllocationSigningSource(tx,allocationId),f=source.facts;
 ensure(source.kinds.includes(kind),409,'BLIND_BOX_ALLOCATION_DOCUMENT_KIND','请按实际出租方选择本次配车文书');
 const role=allocationDocumentLabels[kind].role,ref=source.package.documents[role];
 const doc=await tx.legalDocument.findUniqueOrThrow({where:{id:ref.id}});
 const release=drawRelease(source.package.ruleVersionId);
 ensure(release.matchesRef(role,ref)&&release.matches(role,doc)&&
  canonicalHash(approvedBlindBoxDocument(doc,role,new Date())??null)===canonicalHash(ref),409,'BLIND_BOX_ALLOCATION_DOCUMENT_TEMPLATE','请启用本单冻结的配车文书版本');
 const archive=await tx.documentArchive.findUnique({where:{subjectType_subjectId_kind:{subjectType,subjectId:allocationId,kind}}});
 const contract=archive?await tx.contract.findFirst({where:{kind,offlineArchiveId:archive.id,orderId:f.orderId,customerId:f.customerId},orderBy:{createdAt:'desc'},include:{electronicTask:{include:{parties:true}}}}):null;
 return {kind,archiveKind:kind,subjectType,subjectId:allocationId,orderId:f.orderId,customerId:f.customerId,ownerId:f.originalLessorId,revision:f.allocationRevision,contract,
  businessHash:canonicalHash({kind,ref,facts:f,parties:source.parties}),parties:source.parties,
  context:{kind,signaturePolicy:'MANUAL_ONLY',orderId:f.orderId,platformSubjectId:source.platformId,cooperationVersionId:f.agreementVersionId,vehicleIds:[f.vehicleId]},
  scope:{allocationDocument:{kind,allocationId,template:ref,facts:f},vehicleFacts:[{id:f.vehicleId,vin:f.vin,plateNumber:f.plateNumber}]},
  sections:blindBoxAllocationSections(f),variables:{},templateId:ref.id,templateHash:hash(doc.content)};
}

type FrozenTemplate=BlindBoxPackageSnapshot['documents']['allocation'];
type FrozenVersion={templateId:string|null;templateVersion:number|null;scopeSnapshot:unknown;partiesSnapshot:unknown;businessSnapshotHash:string|null};
const bindingFields=['allocationId','allocationRevision','orderId','mainContractId','customerId','packageHash','vehicleId','vin',
 'originalLessorId','actualLessorId','agreementVersionId','agreementHash','disclosureHash'] as const;
type DeliveryBinding=Pick<AllocationFacts,typeof bindingFields[number]>&Partial<Pick<AllocationFacts,'resume'|'position'>>;

export function assertFrozenAllocationDocument(kind:AllocationDocumentKind,ref:FrozenTemplate,version:FrozenVersion,identity:DeliveryBinding){
 const role=allocationDocumentLabels[kind].role;
 const scope=version.scopeSnapshot as {templateHash?:string;allocationDocument?:{kind:string;allocationId:string;template:unknown;facts?:DeliveryBinding&{ruleVersionId?:string}}}|null;
 const document=scope?.allocationDocument,facts=document?.facts;
 const release=releaseByType(role,ref.type);
 ensure(release?.matchesRef(role,ref)&&(facts?.ruleVersionId===release.rule||(!facts?.ruleVersionId&&release.rule!==flexRule))&&version.templateId===ref.id&&version.templateVersion===ref.version&&
  scope?.templateHash===hash(release.texts[role].content)&&document?.kind===kind&&document.allocationId===identity.allocationId&&
  canonicalHash(document.template??null)===canonicalHash(ref)&&facts&&bindingFields.every(field=>facts[field]===identity[field])&&
  canonicalHash(facts.resume??null)===canonicalHash(identity.resume??null)&&
  (!(identity.resume||identity.position)||canonicalHash(facts.position??null)===canonicalHash(identity.position??null))&&
  Array.isArray(version.partiesSnapshot)&&canonicalHash({kind,ref,facts,parties:version.partiesSnapshot})===version.businessSnapshotHash,
  409,'BLIND_BOX_DELIVERY_DOCUMENT_SOURCE','签署时冻结的文书、实车、保险披露或出租方与本次交付不一致');
}

export async function requireBlindBoxDeliveryDocuments(tx:Tx,allocationId:string,orderId:string,vehicleId:string,at:Date,checkedReturn?:CheckedReturn){
 const source=await readAllocationSigningSource(tx,allocationId,checkedReturn);
 ensure(source.row.orderId===orderId&&source.facts.vehicleId===vehicleId,409,'BLIND_BOX_DELIVERY_DOCUMENT_SOURCE','配车文书与本次交付不一致');
 return verifyDeliveryArchives(tx,source,at);
}

// A completed VIN must remain verifiable after the vehicle is released, the insurance
// expires, or its lessor changes. The caller supplies the facts pinned to that draw.
export async function verifyDeliveryArchives(tx:Tx,source:{
 row:{id:string;orderId:string;customerId:string};kinds:AllocationDocumentKind[];package:BlindBoxPackageSnapshot;
 facts:DeliveryBinding;parties:Pick<ArchiveParty,'role'|'partyId'>[];
},at:Date){
 const {id:allocationId,orderId}=source.row;
 async function checked(kind:AllocationDocumentKind){
  const key={subjectType,subjectId:allocationId,kind};
  const archive=await tx.documentArchive.findUnique({where:{subjectType_subjectId_kind:key}});
  const version=archive?.currentApprovedVersionId?await tx.archiveVersion.findUnique({where:{id:archive.currentApprovedVersionId},
   include:{electronicTask:{include:{contract:true}}}}):null;
  const task=version?.electronicTask,contract=task?.contract;
  ensure(archive?.orderId===orderId&&version?.archiveId===archive.id&&task&&contract?.status==='SIGNED'&&
   task.status==='ARCHIVED'&&task.archivedAt&&task.archivedAt<=at&&task.kind===kind&&contract.kind===kind&&
   task.orderId===orderId&&contract.orderId===orderId&&task.customerId===source.row.customerId&&contract.customerId===source.row.customerId&&
   task.contractId===contract.id&&contract.offlineArchiveId===archive.id&&contract.documentId===version.templateId&&
   contract.templateVersion===version.templateVersion&&contract.documentHash===version.businessSnapshotHash&&task.businessHash===version.businessSnapshotHash,
   409,'BLIND_BOX_DELIVERY_DOCUMENT_REQUIRED','交付前请完成'+allocationDocumentLabels[kind].code+'各方签署和归档');
  assertFrozenAllocationDocument(kind,source.package.documents[allocationDocumentLabels[kind].role],version,source.facts);
  const proof=await loadElectronicArchiveProof(tx,task.archiveVersionId,at);
  ensure(proof&&proof.taskId===task.id&&proof.kind===kind&&proof.finalFile.id===contract.signedFileId&&proof.businessHash===version.businessSnapshotHash&&
   source.parties.every(p=>proof.parties.some(actual=>actual.role===p.role&&actual.subjectId===p.partyId)),
   409,'BLIND_BOX_DELIVERY_DOCUMENT_REQUIRED','签署时间、归档原件或签署主体与本次交付不一致');
  return {contractId:contract.id as string,signedFileId:proof.finalFile.id,archiveVersionId:proof.archiveVersionId};
 }
 return {allocation:await checked(source.kinds[0]),crossLessor:source.kinds[1]?await checked(source.kinds[1]):null};
}
