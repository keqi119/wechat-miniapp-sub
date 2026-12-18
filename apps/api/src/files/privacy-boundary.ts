import type {Prisma} from '@prisma/client';
import {ensure} from '../common/errors';
import {simpleCooperationFileWhere} from '../electronic-documents/cooperation-file-reference';

// Keep the individual filters intact, including nested JSON and retained evidence.
// A hit anywhere in a group requires ordinary per-file checks to identify its owner.
function anyOf<T>(ids:string[],predicate:(id:string)=>T){
 return ids.length===1?predicate(ids[0]):{OR:ids.map(id=>predicate(id))};
}
const byFile=(ids:string[])=>anyOf(ids,fileId=>({fileId}));

async function cooperationEvidence(tx:Prisma.TransactionClient,ids:string[]){
 const multiple=anyOf(ids,id=>({evidenceFileIds:{has:id}}));
 const individual=anyOf(ids,evidenceFileId=>({evidenceFileId}));
 if(await tx.partnerIdentityBinding.count({where:multiple})
  ||await tx.partnerVerification.count({where:multiple})
  ||await tx.partnerVehicleBindingProposal.count({where:individual})
  ||await tx.ownerVehicle.count({where:individual})
  ||await tx.partnerVehicleBindingHistory.count({where:individual}))return true;
 const wanted=new Set(ids);
 function evidence(payload:unknown):boolean{
  if(!payload||typeof payload!=='object')return false;
  if(Array.isArray(payload))return payload.some(evidence);
  return Object.entries(payload).some(([key,value])=>
   ['subjectEvidenceFileIds','authorizationEvidenceFileIds','evidenceFileIds'].includes(key)&&
   Array.isArray(value)&&value.some(id=>wanted.has(id))||evidence(value));
 }
 const [drafts,submissions]=await Promise.all([
  tx.partnerCooperationDraft.findMany({select:{payload:true}}),
  tx.partnerCooperationSubmission.findMany({select:{subjectEvidenceFileIds:true,representatives:true,domainVersions:true}}),
 ]);
 return drafts.some(row=>evidence(row.payload))||submissions.some(evidence);
}

async function privateBindings(tx:Prisma.TransactionClient,ids:string[]){
 const where=byFile(ids),single=ids.length===1,first={fileId:ids[0]};
 const [financial,archive,source,insurance,cooperation,agreement,asset,renewalEvidence,vehicleDocument,inspection,lifecycleEvidence]=await Promise.all([
  single?tx.partnerSettlementFile.findUnique({where:first}):tx.partnerSettlementFile.findFirst({where,select:{fileId:true,kind:true}}),
  tx.archiveFile.count({where}),
  tx.archiveVersion.count({where:anyOf(ids,sourceFileId=>({sourceFileId}))}),
  tx.insurancePolicyFile.count({where}),
  cooperationEvidence(tx,ids),
  tx.partnerAgreementVersion.count({where:anyOf(ids,simpleCooperationFileWhere)}),
  single?tx.assetPrivateFile.findUnique({where:first,select:{fileId:true}}):tx.assetPrivateFile.findFirst({where,select:{fileId:true}}),
  tx.orderRenewalCancellation.count({where:anyOf(ids,id=>({OR:[
   {signatureEvidenceFileIds:{has:id}},{mutualAgreementEvidenceFileIds:{has:id}},
  ]}))}),
  tx.vehicleDocumentFile.count({where}),
  tx.vehicleInspectionFile.count({where}),
  tx.renewalCancellationFact.count({where:anyOf(ids,id=>({payload:{path:['evidence'],array_contains:[{id}]}}))}),
 ]);
 return {financial,asset,inspection:!!inspection,vehicleDocument:!!vehicleDocument,
  versioned:!!(archive||source||insurance||agreement),cooperation,renewalEvidence:!!(renewalEvidence||lifecycleEvidence)};
}

/** The same retained private bindings govern media reads and publication readiness. */
export async function filePrivacyBoundary(tx:Prisma.TransactionClient,id:string){
 ensure(!await tx.electronicFileQuarantine.count({where:{fileId:id}}),403,'ELECTRONIC_QUARANTINE_PRIVATE','隔离签署证据不可通过普通文件入口读取');
 return privateBindings(tx,[id]);
}

// This says nothing about ownership, MIME, integrity or permission to serve a file.
export const photoBatchSize=32;
export async function hasNoPrivateBindings(tx:Prisma.TransactionClient,ids:string[]){
 if(!ids.length||ids.length>photoBatchSize||ids.some(id=>!id))return false;
 if(await tx.electronicFileQuarantine.count({where:byFile(ids)}))return false;
 return !Object.values(await privateBindings(tx,ids)).some(Boolean);
}
