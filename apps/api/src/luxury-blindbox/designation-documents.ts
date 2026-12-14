import type {Prisma} from '@prisma/client';
import {ensure} from '../common/errors';
import {checkoutAvailability} from './designation-checkout-policy';
import {canonicalHash} from '../customers/types';
import {loadElectronicArchiveProof} from '../electronic-documents/archive';
import type {ElectronicPreparationContext} from '../electronic-documents/prepare';
import {readDesignationDisclosure} from './designation-disclosure';
import {designationKinds,designationLabels,designationSubject,type DesignationKind} from './designation-document-kinds';
import {designationParties,readSigningSource,unchangedSource,type DesignationSource,type DesignationScope} from './designation-document-source';
import {designationLines,designationSections,lateAuthorization} from './designation-sheets';
import {drawRelease} from './draw-release';
import {blindBoxR4RuleVersion} from './r4-documents';
import {requireBlindBoxInitialEnabled} from './initial-input';

type Tx=Prisma.TransactionClient;
type Bound={id:string;kind:DesignationKind;contractId:string;archiveVersionId:string;businessHash:string;orderId:string;customerId:string};
const key=(subjectId:string,kind:DesignationKind)=>({subjectType:designationSubject,subjectId,kind});
// B05 fixes the original lessor's return obligation. A different outbound supplier
// already signs B03/B04 and is not presumed to supply the separate return leg.
function signingParties(f:DesignationSource,kind:DesignationKind){
 return kind==='BLIND_BOX_DESIGNATED_RETURN'?f.parties.filter(p=>p.role!=='ACTUAL_OWNER'):f.parties;
}
function documentsFor(f:DesignationSource){
 const returning=!!f.manifest.returnWindow;
 unchangedSource(returning===!!f.returnBasis&&(!returning||f.returnPlan.kind!=='END_SEGMENT'&&
  f.manifest.returnWindow?.code==='B05'&&f.manifest.returnWindow.startsAt===f.returnPlan.startsAt&&
  f.manifest.returnWindow.endsAt===f.returnPlan.endsAt&&f.manifest.endsAt===f.returnPlan.startsAt));
 const required=designationKinds(f.manifest.requiresB03,returning);
 unchangedSource(f.templates.length===required.length&&required.every(k=>f.templates.some(t=>t.kind===k)));
 return required;
}
function documentSnapshot(f:DesignationSource,id:string,kind:DesignationKind){
 const template=f.templates.find(t=>t.kind===kind);
 ensure(template&&documentsFor(f).includes(kind)&&drawRelease(f.ruleVersionId??blindBoxR4RuleVersion).matchesRef(designationLabels[kind].role,template.ref),
  409,'BLIND_BOX_DESIGNATION_DOCUMENT','请按实际出租方核对本次应签文件');
 return {kind,signingId:id,template:template.ref,bodyHash:template.bodyHash,source:f};
}
export async function designationPreparation(tx:Tx,kind:DesignationKind,id:string,at=new Date()):Promise<ElectronicPreparationContext>{
 requireBlindBoxInitialEnabled();
 const f=await readSigningSource(tx,id,at);
 const doc=documentSnapshot(f,id,kind),businessHash=canonicalHash(doc);
 const archive=await tx.documentArchive.findUnique({where:{subjectType_subjectId_kind:key(id,kind)}});
 const contract=archive?await tx.contract.findFirst({where:{kind,offlineArchiveId:archive.id,orderId:f.orderId,customerId:f.customerId},
  orderBy:{createdAt:'desc'},include:{electronicTask:{include:{parties:true}}}}):null;
 return {...key(id,kind),archiveKind:kind,orderId:f.orderId,customerId:f.customerId,ownerId:f.ownerId,revision:f.offerRevision,
  contract,businessHash,parties:signingParties(f,kind),context:{kind,signaturePolicy:'MANUAL_ONLY',orderId:f.orderId,platformSubjectId:f.platformId,
   cooperationVersionId:f.stock.agreementVersionId,vehicleIds:[f.stock.id]},
  scope:{designationDocument:doc,vehicleFacts:[{id:f.stock.id,vin:f.manifest.vin,plateNumber:f.manifest.plate}]},
  templateId:doc.template.id,templateHash:doc.bodyHash,sections:designationSections(f,kind),variables:{}};
}

// Archive provider evidence as it was signed. A late callback cannot reopen or extend a reservation.
async function frozenProof(tx:Tx,id:string,task:Bound,now:Date){
 const proof=await loadElectronicArchiveProof(tx,task.archiveVersionId,now);
 const version=await tx.archiveVersion.findUniqueOrThrow({where:{id:task.archiveVersionId},include:{archive:true,electronicTask:true}});
 const signing=await tx.luxuryBlindBoxDesignationSigning.findUniqueOrThrow({where:{id}});
 const f=signing.source as unknown as DesignationSource,doc=documentSnapshot(f,id,task.kind),a=version.archive;
 const participants=signingParties(f,task.kind);
 const snap=version.scopeSnapshot as {designationDocument?:unknown;templateHash?:string};
 ensure(proof&&proof.taskId===task.id&&proof.kind===task.kind&&proof.businessHash===task.businessHash&&
  a.kind===task.kind&&a.subjectId===id&&a.subjectType===designationSubject&&a.orderId===task.orderId&&a.ownerId===f.ownerId&&
  a.currentApprovedVersionId===version.id&&version.templateId===doc.template.id&&version.templateVersion===doc.template.version&&
  snap.templateHash===doc.bodyHash&&version.businessSnapshotHash===task.businessHash&&version.electronicTask?.contractId===task.contractId&&
  version.electronicTask.id===task.id&&task.orderId===f.orderId&&task.customerId===f.customerId&&signing.offerId===f.offerId&&
  signing.receiptId===f.receiptId&&canonicalHash(f)===signing.sourceHash&&canonicalHash(doc)===task.businessHash&&
  canonicalHash(snap.designationDocument??null)===task.businessHash&&canonicalHash(version.partiesSnapshot)===canonicalHash(participants)&&
  proof.parties.length===participants.length&&participants.every(p=>proof.parties.some(q=>q.role===p.role&&q.subjectId===p.partyId&&q.mode==='MANUAL')),
  409,'BLIND_BOX_DESIGNATION_ARCHIVE','本次文书与原报价、实际出租方或归档文件不符');
 return {version,proof};
}

export async function archiveDesignation(tx:Tx,task:Bound){
 const version=await tx.archiveVersion.findUniqueOrThrow({where:{id:task.archiveVersionId},include:{archive:true}});
 const {proof}=await frozenProof(tx,version.archive.subjectId,task,new Date());
 const updated=await tx.contract.updateMany({where:{id:task.contractId,orderId:task.orderId,customerId:task.customerId,kind:task.kind,
   executionMode:'ELECTRONIC',documentHash:task.businessHash,documentId:version.templateId,offlineArchiveId:version.archiveId,
   OR:[{signedFileId:null},{signedFileId:proof.finalFile.id}]},data:{status:'SIGNED',signedFileId:proof.finalFile.id}});
 ensure(updated.count===1,409,'BLIND_BOX_DESIGNATION_ARCHIVE','签署原件未能绑定本次换车协议');
}

export async function requireDesignationArchives(tx:Tx,id:string,at:Date){
 return (await archivedDesignation(tx,id,at)).proof;
}
export async function archivedDesignation(tx:Tx,id:string,at:Date){
 const f=await readSigningSource(tx,id,at);
 return {f,proof:await checkedArchives(tx,id,at,f)};
}

export async function checkedArchives(tx:Tx,id:string,at:Date,f:DesignationSource){
 const result=[];
 for(const kind of documentsFor(f)){
  const archive=await tx.documentArchive.findUnique({where:{subjectType_subjectId_kind:key(id,kind)}});
  const task=archive?.currentApprovedVersionId?await tx.electronicSigningTask.findUnique({
   where:{archiveVersionId:archive.currentApprovedVersionId},include:{contract:true}}):null;
  const c=task?.contract;
  ensure(archive&&task&&task.status==='ARCHIVED'&&task.archivedAt&&task.archivedAt<=at&&c?.status==='SIGNED'&&c.id===task.contractId&&
   task.kind===kind&&task.orderId===f.orderId&&task.customerId===f.customerId&&c.kind===kind&&c.offlineArchiveId===archive.id&&
   c.documentHash===task.businessHash&&c.executionMode==='ELECTRONIC'&&c.orderId===f.orderId&&c.customerId===f.customerId,
   409,'BLIND_BOX_DESIGNATION_DOCUMENT_REQUIRED','请完成本报价 '+designationLabels[kind].code+' 的全部签署与归档');
  const {version,proof}=await frozenProof(tx,id,{...task,kind,orderId:f.orderId,customerId:f.customerId,contractId:c.id},at);
  unchangedSource(proof.finalFile.id===c.signedFileId&&version.templateId===c.documentId&&version.templateVersion===c.templateVersion&&
   proof.parties.every(p=>Date.parse(p.providerSignedAt)>=Date.parse(f.receivedAt)&&Date.parse(p.providerSignedAt)<Date.parse(f.manifest.expiresAt)));
  result.push({kind,taskId:task.id,contractId:c.id,versionId:version.id,hash:task.businessHash});
 }
 return result;
}

export async function signingView(tx:Tx,scope:DesignationScope,owner:{customerId:string;appId:string}|null,now:Date){
 const d=await readDesignationDisclosure(tx,scope,owner,now);
 const s=await tx.luxuryBlindBoxDesignationSigning.findUnique({where:{offerId:d.row.id},select:{id:true}});
 const f=s?await readSigningSource(tx,s.id,now,d):null;
 const info=f??await designationParties(tx,d);
 const head={...scope,fingerprint:d.fingerprint,offerRevision:d.row.revision,receiptAt:d.receipt?.receivedAt.toISOString()??null,
  parties:info.parties.filter(p=>p.role!=='CUSTOMER').map(({name,role})=>({name,role}))};
 if(!s||!f)return {...head,signing:null};
 const documents=[];
 for(const kind of documentsFor(f)){
  const task=await tx.electronicSigningTask.findFirst({where:{orderId:scope.orderId,customerId:d.row.customerId,kind,
   archiveVersion:{archive:key(s.id,kind)}},orderBy:{createdAt:'desc'},select:{id:true,kind:true,status:true,revision:true,businessHash:true}});
  if(task)unchangedSource(task.businessHash===canonicalHash(documentSnapshot(f,s.id,kind)));
  documents.push({kind,code:designationLabels[kind].code,id:task?.id??null,status:task?.status??'PENDING',revision:task?.revision??0});
 }
 const ready=documents.every(x=>x.status==='ARCHIVED');
 if(ready)await checkedArchives(tx,s.id,now,f);
 const issue=ready?checkoutAvailability(f.terms,f.baseTerms.channel,now):'';
 const checkout=ready?await tx.luxuryBlindBoxDesignationCheckout.findUnique({where:{signingId:s.id},select:{status:true}}):null;
 const paymentMessage=checkout&&checkout.status!=='AWAITING_PAYMENT'?'本单已有收款记录，请联系平台核对，暂勿重复支付。':issue;
 return {...head,signing:{id:s.id,revision:f.offerRevision,ready,canPay:ready&&!paymentMessage,paymentMessage,documents,channel:f.baseTerms.channel,
  lines:designationLines(f),authorizationEndsAt:f.terms.authorizationEndsAt,...(f.terms.lateAuthority?{lateAuthority:lateAuthorization(f)}:{})}};
}
