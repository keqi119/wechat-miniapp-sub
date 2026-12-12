import {HttpException} from '@nestjs/common';
import {ZodError} from 'zod';
import {requireCurrentStaff} from '../auth/staff-session';
import {allowed} from '../auth/role-policy';
import {hash} from '../common/data';
import {ensure} from '../common/errors';
import {assertV31PreparationSourcesCurrent} from '../contract-terms/preparation';
import {freezeV31Sources, resolveV31Sources} from '../contract-terms/sources';
import {v31TemplateType} from '../contract-terms/template-map';
import {canonicalHash} from '../customers/types';
import type {ElectronicActor} from './access';
import {assertElectronicCooperationCurrent, electronicCooperationMissingFields, electronicCooperationMode} from './cooperation';
import {readCooperationPartyChecks,readCooperationPlatformSigningCondition} from './identities';
import {electronicPlatformParty} from './initial-terms';
import {approvedElectronicBody} from './print';
import {assertNoUnclosedSigning} from './repository';
import {assertSimpleCooperationFilesCurrent, cooperationTemplateRef, isSimpleElectronicCooperation, requireCurrentSimpleCooperationTemplate, type CooperationTemplateRef} from './simple-cooperation-files';
import {assertSimpleCooperationVehicleBindings, simpleCooperationVehicleFacts} from './simple-cooperation-document';
import {simpleCooperationDocumentType} from '../operations/simple-cooperation-template';
import type {SigningContext} from './types';
import type {CooperationNotice} from './cooperation-notice';
import {hasActualSigningEvidence} from './signing-evidence';

type CooperationRole='OWNER'|'PLATFORM';
type Blocker={code:string;message:string;signingRole?:CooperationRole;subjectId?:string};
type PlatformMode='AUTO'|'MANUAL'|'UNKNOWN';
type Capability={configured:boolean;signingEnabled:boolean};

const missingFields:Record<string,Blocker>={
 fileIds:{code:'COOPERATION_MISSING_AGREEMENT_FILE',message:'请在合作协议草稿上传本次协议原件'},
 partnerRateBps:{code:'COOPERATION_MISSING_RATE',message:'请在合作协议草稿填写分润比例'},
 vehicleIds:{code:'COOPERATION_MISSING_VEHICLES',message:'请在合作协议草稿选择本次合作车辆'},
 validFrom:{code:'COOPERATION_MISSING_START_DATE',message:'请在合作协议草稿填写合作起日'},
 validUntil:{code:'COOPERATION_MISSING_END_DATE',message:'请在合作协议草稿填写合作止日'},
};
const scopedFieldLabels:Record<string,string>={
 enterprise:'企业实名',identity:'企业主体资料',contractProfile:'企业签约资料',
 authorityEvidence:'签署权限凭证',signerAuthority:'登记法人及签署权限',
 collectionAccount:'分润收款账户',collectionAccountEvidence:'分润账户核验凭证',
 periodAndRate:'合作起止日及分润比例',scope:'车辆、产品及正文的约定范围',
 productDepositRules:'产品押金规则',calendarPolicy:'合作日历规则',vehicles:'协议适用车辆范围',
 rightsRestrictions:'车辆权利限制',period:'车辆授权期限',condition:'车辆车况资料',
 rightsEvidence:'车辆权利限制凭证',insurance:'车辆保险资料',
};

function businessBlocker(error:unknown):Blocker{
 if(!(error instanceof HttpException)||![400,403,404,409].includes(error.getStatus()))throw error;
 const value=error.getResponse() as {error?:Blocker};
 if(typeof value.error?.code!=='string'||typeof value.error.message!=='string')throw error;
 const {code,message,signingRole,subjectId}=value.error;
 return{code,message,...(signingRole==='OWNER'||signingRole==='PLATFORM'?{signingRole}:{}),...(typeof subjectId==='string'?{subjectId}:{})};
}

async function checkSigningParties(tx:any,ownerId:string,version:any,task:any,now:Date){
 let platform:Awaited<ReturnType<typeof electronicPlatformParty>>;
 try{
  platform=await electronicPlatformParty(tx);
  if(!version&&platform.partyId===ownerId)return{blockers:[],platformMode:'UNKNOWN' as const};
  ensure(platform.partyId!==ownerId&&(!task||task.platformSubjectId===platform.partyId),409,'ELECTRONIC_PLATFORM_MISMATCH','请核对宁达独立的企业签署账号及本协议平台主体');
 }catch(error){
  return{blockers:[{...businessBlocker(error),signingRole:'PLATFORM' as const}],platformMode:'UNKNOWN' as const};
 }
 const context:SigningContext=task?.snapshot?.context??{
  kind:'COOPERATION',platformSubjectId:platform.partyId,cooperationVersionId:version?.id??null,vehicleIds:version?.vehicleIds??[],
  ...(version?.electronicTerms?.v31Sources?.virtualAcceptanceScopeId?{signaturePolicy:'MANUAL_ONLY' as const}:{}),
 };
 return readCooperationPartyChecks(tx,{kind:'COOPERATION',context,parties:[
  {role:'OWNER',partyId:ownerId},{role:'PLATFORM',partyId:platform.partyId},
 ]},now);
}

/** The counterparty sees only the result, never corporate signing records. */
export async function readCooperationCounterpartSummary(tx:any,ownerId:string,now:Date){
 let ready=false;
 try{
  const platform=await electronicPlatformParty(tx);
  if(platform.partyId!==ownerId)ready=!!await readCooperationPlatformSigningCondition(tx,platform.partyId,now);
 }catch(error){businessBlocker(error);}
 return ready?{state:'READY' as const,message:'平台签署条件已核验。'}:{state:'BLOCKED' as const,message:'平台签署条件待平台处理。'};
}

async function checkV31Source(tx:any,version:any,agreement:any,task:any,blockers:Blocker[]){
 const result=await resolveV31Sources(tx,{kind:'COOPERATION',resourceId:version.id,revision:agreement.revision,businessHash:version.contentHash});
 for(const field of result.missing){
  const prefix=field.field.split('.')[0],key=field.field.split('.').pop()!;
  const signingRole=prefix==='OWNER'||prefix==='PLATFORM'?prefix:undefined;
  const label=prefix==='vehicle'&&key==='identity'?'车辆VIN及登记所有人':scopedFieldLabels[key];
  const message=field.reason==='资料未确认'?(label?`请补齐并核验${label}`:'请核对本版协议所需的来源资料'):field.reason;
  blockers.push({code:field.field,message,...(signingRole?{signingRole,subjectId:field.sourceResource?.id??undefined}:{})});
 }
 const frozen=task?.archiveVersion;
 if(frozen&&!result.missing.length)assertV31PreparationSourcesCurrent(frozen.scopeSnapshot?.v31Sources,freezeV31Sources(result.snapshot));
 const virtual=(result.snapshot as any)?.virtualAcceptance;
 const scope=virtual?await tx.virtualAcceptanceScope.findUnique({where:{id:virtual.scopeId}}):null;
 const templateId=frozen?.templateId??scope?.cooperationTemplateId;
 const type=v31TemplateType('COOPERATION');
 const template=templateId?await tx.legalDocument.findUnique({where:{id:templateId}}):await tx.legalDocument.findFirst({where:{type,status:'PUBLISHED'},orderBy:{version:'desc'}});
 ensure(template?.type===type,409,'LEGAL_NOT_APPROVED','请先审定并启用公用文件中的《车辆合作协议主文 V3.1》');
 if(frozen)ensure(template.version===frozen.templateVersion&&hash(template.content)===frozen.scopeSnapshot?.templateHash,409,'V31_TEMPLATE_CHANGED','协议冻结的合作正文版本已变化，请核对并另建草稿');
 try{approvedElectronicBody(template,'COOPERATION');}
 catch(error){
  if(!(error instanceof SyntaxError||error instanceof ZodError))throw error;
  ensure(false,409,'V31_TEMPLATE_INVALID','车辆合作协议主文格式不完整，请维护已审定的模板');
 }
}

async function checkDraft(tx:any,version:any,agreement:any,task:any,blockers:Blocker[],now:Date){
 if(version.executionMode!=='ELECTRONIC'){
  blockers.push({code:'COOPERATION_NOT_ELECTRONIC',message:'本版属于线下登记，请在合作协议查看该版文件'});
  return;
 }
 if(version.electronicTerms?.kind!=='COOPERATION'){
  blockers.push({code:'V31_COOPERATION_TEMPLATE_UNAVAILABLE',message:'当前合作变更或终止尚无已审定的正文'});
  return;
 }
 try{
  await assertElectronicCooperationCurrent(tx,version.id,version.contentHash);
  const fields=electronicCooperationMissingFields(version);
  blockers.push(...fields.map(field=>missingFields[field]));
  if(fields.length)return;
  if(!task)await assertNoUnclosedSigning(tx,'PARTNER_AGREEMENT',agreement.id);
  if(isSimpleElectronicCooperation(version)){
   const template=cooperationTemplateRef(version)?await requireCurrentSimpleCooperationTemplate(tx,version,now,task?.archiveVersion):undefined;
   if(!template)await assertSimpleCooperationFilesCurrent(tx,version);
   await assertSimpleCooperationVehicleBindings(tx,version);
   const facts=await simpleCooperationVehicleFacts(tx,version.vehicleIds);
   if(task)ensure(canonicalHash(task.archiveVersion.scopeSnapshot?.vehicleFacts??null)===canonicalHash(facts),409,'ELECTRONIC_VEHICLE_CHANGED','本版协议的车辆资料已变化，请核对后重新制单');
  }else await checkV31Source(tx,version,agreement,task,blockers);
 }catch(error){blockers.push(businessBlocker(error));}
}

async function readSimpleTemplateSummary(tx:any,reference:CooperationTemplateRef|undefined,task:any){
 if(!reference)return null;
 if(task){
  const archive=task.archiveVersion,frozen=archive.scopeSnapshot?.cooperationTemplate;
  const matches=frozen?.id===reference.id&&frozen.version===reference.version&&frozen.hash===reference.hash&&
   archive.templateId===reference.id&&archive.templateVersion===reference.version&&typeof frozen.title==='string';
  return matches?{id:reference.id,version:reference.version,title:frozen.title}:null;
 }
 const draft=await tx.legalDocument.findUnique({where:{id:reference.id},select:{id:true,type:true,title:true,version:true}});
 return draft?.type===simpleCooperationDocumentType&&draft.version===reference.version?{id:draft.id,version:draft.version,title:draft.title}:null;
}

type CooperationHistoryEvent={
 kind:'DOCUMENT_PREPARED'|'SIGNING_STARTED'|'DOCUMENT_UPLOADED'|'SMS_SENT'|'PARTY_SIGNED'|'FILED'|'ARCHIVED'|'WITHDRAWN'|'RETIRED';
 at:string;
 role?:CooperationRole;
};

async function cooperationSigningHistory(tx:any,task:any,notices:CooperationNotice[]|undefined):Promise<CooperationHistoryEvent[]>{
 const initiated=await tx.auditLog.findFirst({
  where:{action:'ELECTRONIC_START',resourceType:'electronic-documents',resourceId:task.id},
  orderBy:{createdAt:'asc'},select:{createdAt:true},
 });
 const history:CooperationHistoryEvent[]=[];
 function add(kind:CooperationHistoryEvent['kind'],at:Date|null|undefined,role?:CooperationRole){
  if(at instanceof Date&&Number.isFinite(at.getTime()))history.push({kind,at:at.toISOString(),...(role?{role}:{})});
 }
 add('DOCUMENT_PREPARED',task.createdAt);
 add('SIGNING_STARTED',initiated?.createdAt);
 if(task.uploadStatus==='UPLOADED')add('DOCUMENT_UPLOADED',task.uploadedAt);
 for(const role of ['OWNER','PLATFORM'] as const){
  const notice=notices?.find(item=>item.role===role);
  if(notice?.state==='SENT'&&notice.sentAt)add('SMS_SENT',new Date(notice.sentAt),role);
 }
 for(const role of ['OWNER','PLATFORM'] as const){
  const party=task.parties.find((item:{role:string})=>item.role===role);
  if(hasActualSigningEvidence(party))add('PARTY_SIGNED',party.providerSignedAt,role);
 }
 if(task.filingStatus==='CONFIRMED')add('FILED',task.filedAt);
 add('ARCHIVED',task.archivedAt);
 add('WITHDRAWN',task.withdrawnAt);
 add('RETIRED',task.retiredAt);
 return history.sort((left,right)=>left.at.localeCompare(right.at));
}

/** This projection uses stored facts only. Sending and reconciliation are separate explicit commands. */
export async function readCooperationWorkspace<T extends {finalFileAvailable:boolean}>(
 tx:any,actor:ElectronicActor,ownerId:string,versionId:string|undefined,capability:Capability,now:Date,viewTask:(task:any)=>T,
 readNotices?:(task:{id:string;parties:{role:string;mode:string}[]})=>Promise<CooperationNotice[]|undefined>,
){
 ensure(actor.kind==='ADMIN'&&actor.role&&Number.isInteger(actor.authVersion),403,'FORBIDDEN','请以后台员工身份查询');
 const staff=await requireCurrentStaff(tx,{id:actor.id,role:actor.role,authVersion:actor.authVersion},'partners',false);
 ensure(allowed(staff.role,'electronic-documents',false),403,'FORBIDDEN','当前岗位无电子合同办理权限');
 const canWrite=allowed(staff.role,'partners',true)&&allowed(staff.role,'electronic-documents',true);
 const owner=await tx.vehicleOwner.findUnique({where:{id:ownerId},select:{id:true,status:true}});
 ensure(owner,404,'NOT_FOUND','合作商不存在');

 const version=versionId?await tx.partnerAgreementVersion.findUnique({where:{id:versionId}}):null;
 ensure(!versionId||version?.id===versionId&&version.ownerId===ownerId,404,'NOT_FOUND','合作协议版本不存在');
 const agreement=version?await tx.partnerAgreement.findUnique({where:{id:version.agreementId}}):null;
 ensure(!version||agreement?.ownerId===ownerId,404,'NOT_FOUND','合作协议不存在');
 const task=version?await tx.electronicSigningTask.findUnique({where:{cooperationVersionId:version.id},include:{parties:true,sealGrant:true,archiveVersion:{include:{archive:true}}}}):null;
 if(task){
  const archive=task.archiveVersion?.archive;
  ensure(task.cooperationVersionId===version.id&&task.ownerId===ownerId&&task.kind===version.electronicTerms?.kind&&
   task.businessHash===version.contentHash&&task.sourceFileId&&task.sourceFileId===task.archiveVersion?.sourceFileId&&
   task.archiveVersion.businessSnapshotHash===task.businessHash&&task.archiveVersion.executionMode==='ELECTRONIC'&&
   archive?.ownerId===ownerId&&archive.subjectType==='PARTNER_AGREEMENT'&&archive.subjectId===agreement.id&&archive.kind===task.kind,
  409,'ELECTRONIC_REFERENCE_MISMATCH','签署任务与本合作商、本协议版本或归档不匹配');
 }
 const visibleTask=task?viewTask(task):null;
 const boundVehicleCount=version?.vehicleIds.length?await tx.partnerAgreementVehicle.count({where:{
  ownerId,releasedAt:null,agreementId:version.agreementId,agreementVersionId:version.id,vehicleId:{in:version.vehicleIds},
 }}):0;
 const simpleTemplateRef=cooperationTemplateRef(version);
 const mode=version?.executionMode!=='ELECTRONIC'?'OFFLINE':simpleTemplateRef?'TEMPLATE':isSimpleElectronicCooperation(version)?'UPLOADED':'V31';
 const simpleTemplate=await readSimpleTemplateSummary(tx,simpleTemplateRef,task);
 const scope=version?{
  status:version.status,agreementId:agreement.id,agreementRevision:agreement.revision,vehicleCount:version.vehicleIds.length,
  boundVehicleCount,mode,partnerRateBps:version.partnerRateBps,platformRateBps:version.partnerRateBps===null?null:10000-version.partnerRateBps,
  ...(simpleTemplateRef?{template:simpleTemplate}:{}),
 }:null;
 const archivedTemplate=mode==='V31'&&task?.archiveVersion.templateId?await tx.legalDocument.findUnique({where:{id:task.archiveVersion.templateId},select:{id:true,type:true,title:true,version:true}}):null;
 const template=simpleTemplate??(archivedTemplate?.type===v31TemplateType('COOPERATION')&&archivedTemplate.version===task.archiveVersion.templateVersion?
  {id:archivedTemplate.id,title:archivedTemplate.title,version:archivedTemplate.version}:null);

 const checks:{blockers:Blocker[];platformMode:PlatformMode}={blockers:[],platformMode:'UNKNOWN'};
 const closed=task&&(task.retiredAt||task.withdrawnAt||['ARCHIVED','WITHDRAWN','DECLINED','EXPIRED','RETIRED'].includes(task.status));
 const preparing=(!version||version.status==='DRAFT')&&(!task||task.status==='PREPARED'&&task.uploadStatus==='NOT_STARTED'&&!closed);
 if(preparing){
  if(owner.status==='SUSPENDED')checks.blockers.push({code:'PARTNER_SUSPENDED',message:'合作商已停用，请先处理主体状态'});
  if(!electronicCooperationMode()&&!version?.electronicTerms?.v31Sources?.virtualAcceptanceScopeId)checks.blockers.push({code:'ESIGN_INITIATION_DISABLED',message:'当前环境未开放新的电子合作签署'});
  if(!capability.configured||!capability.signingEnabled)checks.blockers.push({code:'ELECTRONIC_PROVIDER_UNAVAILABLE',message:'电子签署服务尚未就绪，请联系平台管理员'});
  if(version&&!task&&!process.env.CONTRACT_CJK_FONT_PATH)checks.blockers.push({code:'CJK_FONT_REQUIRED',message:'合作协议生成所需中文字体未配置，请联系平台管理员'});
  if(version)await checkDraft(tx,version,agreement,task,checks.blockers,now);
  if(!version||(version.executionMode==='ELECTRONIC'&&version.electronicTerms?.kind==='COOPERATION'&&!electronicCooperationMissingFields(version).length)){
   const signing=await checkSigningParties(tx,ownerId,version,task,now);
   checks.blockers.push(...signing.blockers);
   checks.platformMode=signing.platformMode;
  }
 }else{
  const mode=task?.parties.find((party:any)=>party.role==='PLATFORM')?.mode;
  if(mode==='AUTO'||mode==='MANUAL')checks.platformMode=mode;
 }
 const allowedActions={prepare:!!(canWrite&&version&&preparing&&!task&&!checks.blockers.length)};
 const signingNotices=task?await readNotices?.(task):undefined;
 const taskView=visibleTask?{
  ...visibleTask,template,uploadStatus:task.uploadStatus,signingNotices,history:await cooperationSigningHistory(tx,task,signingNotices),
  allowedActions:{
   start:!!(canWrite&&preparing&&task.status==='PREPARED'&&!checks.blockers.length),
   sync:!!(canWrite&&!closed&&!preparing),
   readSource:!!task.sourceFileId,
   readArchive:visibleTask.finalFileAvailable,
   withdraw:!!(canWrite&&!closed),
  },
 }:null;
 return{ownerId,versionId:version?.id??null,checks,scope,task:taskView,allowedActions};
}
