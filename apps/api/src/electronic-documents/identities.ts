import {assertMaterialsCurrent} from '../owner-signing/identity-materials';
import {HttpException} from '@nestjs/common';
import {ensure} from '../common/errors';
import {audit} from '../common/data';
import {canonicalHash} from '../customers/types';
import {NINDA_PLATFORM_LEGAL_ENTITY} from '../common/platform-legal-entity';
import {readCustomerIdentityEvidence} from '../esign/customer-identity';
import {requireOwnerLegalRepresentative} from '../owner-h5/legal-representative';
import {assertElectronicParties,electronicAutoAuthorityReady,electronicHash,electronicId,electronicIdentityReady,requiredSignerRoles,selectSigningModes} from './policy';
import {readAutomaticSigningAuthority} from './authorization';
import type {ElectronicDocumentKind,SigningContext,SigningMode,SigningPartyInput,SignerRole} from './types';
const current=(date:any,now:Date,age=86400000)=>date instanceof Date&&Number.isFinite(date.getTime())&&date<=now&&now.getTime()-date.getTime()<age;
const ownerIdentityCode='ELECTRONIC_OWNER_IDENTITY_REQUIRED';
const ownerIdentityMessage='请由当前登记本人重新核验合作商身份和签署权限';
type CooperationPartyRole='OWNER'|'ACTUAL_OWNER'|'PLATFORM';
type CooperationPartyBlocker={code:string;message:string;signingRole:'OWNER'|'PLATFORM';subjectId:string};
type LegalOwnerContext=Awaited<ReturnType<typeof requireOwnerLegalRepresentative>>;
type SigningFactor={key:'identity'|'certificate'|'seal'|'authorization';label:string;state:'READY'|'BLOCKED'|'NOT_REQUIRED';message:string};

export async function requireElectronicCustomerIdentity(tx:any,customerId:string,now=new Date()){
 const customer=await tx.customer.findUnique({where:{id:customerId}}),account=await tx.eSignAccount.findUnique({where:{customerId}});
 const evidence=customer?await readCustomerIdentityEvidence(tx,customerId,customer.name,{requireProvider:true,now}):null;
 ensure(evidence?.verified&&evidence.snapshot&&account?.verifiedAt<=now&&current(account?.checkedAt,now)&&!account.verificationLeaseToken,409,'ELECTRONIC_IDENTITY_REQUIRED','请先完成本人法大大实名认证并刷新核验结果');
 return{customer,account,snapshot:evidence.snapshot};
}
function certificate(account:any,now:Date){
 ensure(account?.certStatus==='BOUND'&&electronicHash(account.certSubjectHash)&&account.certSerialNo&&electronicHash(account.certEvidenceHash)&&account.certValidFrom instanceof Date&&account.certValidUntil instanceof Date&&account.certValidFrom<=now&&account.certValidUntil>now&&current(account.certCheckedAt,now),409,'ELECTRONIC_CERTIFICATE_REQUIRED','签署证书缺少当前有效期核验，请重新核验法大大证书');
 return{subjectHash:account.certSubjectHash,serialNo:account.certSerialNo,status:'VALID',validFrom:account.certValidFrom.toISOString(),validUntil:account.certValidUntil.toISOString(),checkedAt:account.certCheckedAt.toISOString()};
}
export async function requireElectronicOwnerActor(tx:any,customerId:string,ownerId:string,now=new Date()){
 return checkedOwnerActor(tx,customerId,ownerId,now,false);
}
async function checkedOwnerActor(tx:any,customerId:string,ownerId:string,now:Date,cooperation:boolean){
 const context=await requireOwnerLegalRepresentative(tx,customerId,ownerId);
 return checkedOwnerContext(tx,context,customerId,ownerId,now,cooperation);
}
async function checkedOwnerContext(tx:any,context:LegalOwnerContext,customerId:string,ownerId:string,now:Date,cooperation:boolean){
 const {owner,member,profile}=context,a=owner.esignAccount,c=(a?.consentSnapshot??{}) as Record<string,unknown>;
 assertMaterialsCurrent(owner,profile,a,customerId);
 const noActiveCheck=!a?.leaseUntil||a.leaseUntil<=now;
 ensure(noActiveCheck&&!['PENDING','VERIFY_STARTING','VERIFY_UNKNOWN'].includes(a?.realNameStatus??''),409,cooperation?'ELECTRONIC_OWNER_IDENTITY_CHECK_PENDING':ownerIdentityCode,ownerIdentityMessage);
 ensure(member.status==='VERIFIED'&&owner.status==='VERIFIED'&&member.verifiedAt&&member.verifiedAt<=now&&a?.realNameStatus==='VERIFIED'&&a.managerCustomerId===customerId&&a.verifiedAt&&a.verifiedAt<=now&&a.verificationTransactionNo===member.verifiedSerialNo&&c?.ownerId===ownerId&&c.customerId===customerId&&c.legalRevision===profile.revision&&c.legalName===profile.name&&c.legalMobileHash===profile.mobileHash&&c.channel===(owner.subjectType==='INDIVIDUAL'?'OWNER_PERSONAL_H5':'OWNER_LEGAL_H5'),409,cooperation?'ELECTRONIC_OWNER_IDENTITY_BINDING_REQUIRED':ownerIdentityCode,ownerIdentityMessage);
 ensure(current(a.checkedAt,now),409,cooperation?'ELECTRONIC_OWNER_IDENTITY_REFRESH_REQUIRED':ownerIdentityCode,ownerIdentityMessage);
 if(owner.subjectType==='INDIVIDUAL'){
  const personal=await requireElectronicCustomerIdentity(tx,customerId,now);
  ensure(owner.name===personal.customer.name&&a.providerCustomerId===personal.account.providerCustomerId&&a.evidenceHash===personal.snapshot.identityHash,409,'ELECTRONIC_OWNER_IDENTITY_REQUIRED','自然人合作商与当前实名身份不一致');
 }else ensure(owner.subjectType==='ENTERPRISE'&&owner.creditCode&&electronicHash(a.evidenceHash),409,'ELECTRONIC_OWNER_IDENTITY_REQUIRED','企业主体资料不完整');
 return context;
}
/** Called after the individual has completed the ordinary Fadada personal flow. */
export async function bindIndividualOwnerIdentity(tx:any,customerId:string,ownerId:string,now=new Date()){
 const {owner,member,profile}=await requireOwnerLegalRepresentative(tx,customerId,ownerId),personal=await requireElectronicCustomerIdentity(tx,customerId,now);
 ensure(owner.subjectType==='INDIVIDUAL'&&owner.name===personal.customer.name&&profile.name===personal.customer.name,409,'ELECTRONIC_OWNER_IDENTITY_REQUIRED','仅登记自然人本人可绑定该合作商');certificate(personal.account,now);
 const a=personal.account,consentSnapshot={channel:'OWNER_PERSONAL_H5',ownerId,customerId,legalRevision:profile.revision,legalName:profile.name,legalMobileHash:profile.mobileHash,identityVersion:a.identityVersion,identityHash:a.verifiedIdentityHash};
 const data={providerCustomerId:a.providerCustomerId,managerCustomerId:customerId,verificationTransactionNo:a.verificationTransactionNo,realNameStatus:'VERIFIED',certStatus:a.certStatus,certSerialNo:a.certSerialNo,certValidFrom:a.certValidFrom,certValidUntil:a.certValidUntil,certEvidenceHash:a.certEvidenceHash,certSubjectHash:a.certSubjectHash,certCheckedAt:a.certCheckedAt,evidenceHash:a.verifiedIdentityHash,consentSnapshot,consentedAt:now,verifiedAt:a.verifiedAt,checkedAt:a.checkedAt,leaseToken:null,leaseUntil:null};
 await tx.ownerESignAccount.upsert({where:{ownerId},create:{ownerId,...data},update:data});await tx.ownerMember.update({where:{id:member.id},data:{status:'VERIFIED',verifiedAt:now,verifiedSerialNo:a.verificationTransactionNo}});await tx.vehicleOwner.update({where:{id:ownerId},data:{status:'VERIFIED'}});
 await audit(tx,customerId,'ELECTRONIC_PERSONAL_OWNER_BOUND','vehicle-owners',ownerId,{identityVersion:a.identityVersion,identityHash:a.verifiedIdentityHash},'CUSTOMER');return{verified:true};
}
async function personalParty(tx:any,subjectId:string,customerId:string,role:SignerRole,now:Date):Promise<SigningPartyInput>{
 const {account,snapshot}=await requireElectronicCustomerIdentity(tx,customerId,now);
 return{role,subjectId,subjectType:'INDIVIDUAL',providerCustomerId:account.providerCustomerId,identityVersion:snapshot.identityVersion,identityHash:snapshot.identityHash,identityVerified:true,certificate:certificate(account,now)};
}
async function ownerParty(tx:any,subjectId:string,role:CooperationPartyRole,now:Date,cooperation=false):Promise<SigningPartyInput>{
 const owner=await tx.vehicleOwner.findUnique({where:{id:subjectId},include:{esignAccount:true,legalRepresentative:true}});
 const account=ownerPartyAccount(owner,role,cooperation);
 await checkedOwnerActor(tx,account.managerCustomerId,subjectId,now,cooperation);
 if(owner.subjectType==='INDIVIDUAL')return personalParty(tx,subjectId,account.managerCustomerId,role,now);
 const seal=await ownerPartySeal(tx,subjectId,account,role,now);
 return enterpriseParty(owner,account,seal,role,certificate(account,now));
}
function ownerPartyAccount(owner:any,role:CooperationPartyRole,cooperation:boolean){
 const account=owner?.esignAccount;
 if(role==='PLATFORM')ensure(owner?.subjectType==='ENTERPRISE'&&owner.name===NINDA_PLATFORM_LEGAL_ENTITY&&process.env.FADADA_PLATFORM_CUSTOMER_ID&&account?.providerCustomerId===process.env.FADADA_PLATFORM_CUSTOMER_ID,409,'ELECTRONIC_PLATFORM_MISMATCH','平台账号必须独立绑定上海宁达信息科技有限公司');
 ensure(account?.managerCustomerId,409,cooperation?'ELECTRONIC_OWNER_IDENTITY_BINDING_REQUIRED':ownerIdentityCode,'请先由合作商本人完成法大大实名认证');
 return account;
}
async function ownerPartySeal(tx:any,subjectId:string,account:any,role:CooperationPartyRole,now:Date,requireUniqueActive=false){
 const seals=await tx.ownerSeal.findMany({where:{ownerId:subjectId,status:'ACTIVE',...(requireUniqueActive?{}:{providerCustomerId:account.providerCustomerId})},take:2});
 const seal=seals.length===1?seals[0]:null;
 const exactActive=!requireUniqueActive||seal?.ownerId===subjectId&&seal.status==='ACTIVE'&&seal.providerCustomerId===account.providerCustomerId&&electronicId(seal.providerSignatureId);
 ensure(seal&&exactActive&&seal.selectedBy===account.managerCustomerId&&seal.selectedAt&&seal.selectedAt<=now&&current(seal.checkedAt,now)&&electronicHash(seal.imageHash)&&(role!=='PLATFORM'||process.env.FADADA_PLATFORM_SIGNATURE_ID&&seal.providerSignatureId===process.env.FADADA_PLATFORM_SIGNATURE_ID),409,'ELECTRONIC_SEAL_REQUIRED','请由企业本人核验并选择本企业当前印章');
 return seal;
}
function enterpriseParty(owner:any,account:any,seal:any,role:CooperationPartyRole,proof:NonNullable<SigningPartyInput['certificate']>):SigningPartyInput{
 const subjectId=owner.id;
 return{role,subjectId,subjectType:'ENTERPRISE',providerCustomerId:account.providerCustomerId,identityVersion:owner.legalRepresentative.revision,identityHash:canonicalHash({subjectId,name:owner.name,creditCode:owner.creditCode,identityEvidenceHash:account.evidenceHash,legalRevision:owner.legalRepresentative.revision,legalEvidenceHash:owner.legalRepresentative.evidenceHash,sealImageHash:seal.imageHash}),identityVerified:true,certificate:proof,signatureId:seal.providerSignatureId};
}
function cooperationPartyBlocker(error:unknown,role:CooperationPartyRole,subjectId:string):CooperationPartyBlocker{
 ensure(role!=='ACTUAL_OWNER',409,'ELECTRONIC_PARTIES_MISMATCH','合作协议应由登记合作商及平台签署');
 if(!(error instanceof HttpException)||![403,409].includes(error.getStatus()))throw error;
 const failure=(error.getResponse() as {error?:{code:string;message:string}}).error;
 if(!failure?.code)throw error;
 const actor=role==='PLATFORM'?'宁达平台法人':'合作商当前登记法人';
 const guide=`请由${actor}进入合作商中心的法人办理页`;
 const messages:Record<string,string>={
  OWNER_LEGAL_REQUIRED:`请由${actor}使用登记的本人手机号登录合作商中心。`,
  OWNER_MATERIALS_CHANGED:`${guide}，按最新主体和法人资料重新完成实名认证。`,
  ELECTRONIC_OWNER_IDENTITY_BINDING_REQUIRED:`${guide}，核对主体和法人登记资料并完成实名认证。`,
  ELECTRONIC_OWNER_IDENTITY_CHECK_PENDING:`${guide}，查询当前认证结果后重试。`,
  ELECTRONIC_OWNER_IDENTITY_REFRESH_REQUIRED:`${guide}，点击“一键刷新”。`,
  ELECTRONIC_CERTIFICATE_REQUIRED:`${guide}，点击“一键刷新”，并确认企业证书有效。`,
  ELECTRONIC_SEAL_REQUIRED:`${guide}，点击“一键刷新”，并选择当前有效印章。`,
  ELECTRONIC_PLATFORM_MISMATCH:'请联系平台管理员核对宁达平台主体与签约服务的绑定配置。',
  ELECTRONIC_OWNER_IDENTITY_REQUIRED:`${guide}，核对实名和签署资料。`,
  ELECTRONIC_IDENTITY_REQUIRED:`${guide}，核对实名和签署资料。`
 };
 return{code:failure.code,message:messages[failure.code]??failure.message,signingRole:role,subjectId};
}
function localCooperationContext(input:SigningContext,now:Date){
 const context:SigningContext={...input};
 if(process.env.OWNER_AUTHORIZATION_SCOPE_VERSION==='3'&&!context.signaturePolicy&&!context.authorityCreatedBefore){
  context.autoSigningPolicyVersion=3;
  context.authorityCreatedBefore=now.toISOString();
 }
 return context;
}
function companyCooperationContext(platformSubjectId:string,now:Date){
 return localCooperationContext({kind:'COOPERATION',platformSubjectId,cooperationVersionId:null,vehicleIds:[]},now);
}
function cooperationAutomaticReady(party:SigningPartyInput,context:SigningContext,now:Date){
 return party.autoAuthority?.policyVersion===3&&electronicAutoAuthorityReady(party,context,now);
}
function legalCooperationRole(owner:LegalOwnerContext['owner']):CooperationPartyRole{
 return owner.subjectType==='ENTERPRISE'&&owner.name===NINDA_PLATFORM_LEGAL_ENTITY?'PLATFORM':'OWNER';
}
async function legalCooperationAccount(tx:any,legal:LegalOwnerContext,role:CooperationPartyRole,now:Date){
 const {owner,customer,profile}=legal,account=ownerPartyAccount(owner,role,true);
 ensure(account.managerCustomerId===customer.id,409,'ELECTRONIC_OWNER_IDENTITY_BINDING_REQUIRED','请由当前登记本人重新核验合作商身份和签署权限');
 await checkedOwnerContext(tx,legal,customer.id,owner.id,now,true);
 ensure(electronicId(account.providerCustomerId)&&Number.isSafeInteger(profile.revision)&&profile.revision>0,409,'ELECTRONIC_OWNER_IDENTITY_REQUIRED','签署主体资料不完整');
 return account;
}

/** Current registered person only. General readiness does not approve a particular agreement. */
export async function readLegalCooperationSigningReadiness(tx:any,legal:LegalOwnerContext,now=new Date()){
 const {owner,customer}=legal,role=legalCooperationRole(owner),enterprise=owner.subjectType==='ENTERPRISE';
 const items:SigningFactor[]=[],blockers:{code:string;message:string}[]=[];
 async function factor<T>(key:SigningFactor['key'],label:string,ready:string,check:()=>T|Promise<T>){
  try{const value=await check();items.push({key,label,state:'READY',message:ready});return value;}
  catch(error){const {code,message}=cooperationPartyBlocker(error,role,owner.id);blockers.push({code,message});items.push({key,label,state:'BLOCKED',message});}
 }
 const account=await factor('identity','企业及本人实名','当前登记主体及本人身份已核验。',()=>legalCooperationAccount(tx,legal,role,now));
 const cert=account?await factor('certificate','签署证书','签署证书的有效期及核验记录符合要求。',async()=>{
  const proof=enterprise?certificate(account,now):(await personalParty(tx,owner.id,customer.id,role,now)).certificate;
  ensure(proof&&electronicId(proof.serialNo),409,'ELECTRONIC_CERTIFICATE_REQUIRED','请重新核验当前签署证书');return proof;
 }):undefined;
 if(!account)items.push({key:'certificate',label:'签署证书',state:'BLOCKED',message:'请先完成当前主体和本人实名核验。'});
 const seal=enterprise&&account?await factor('seal','启用印章','当前启用印章归属及核验记录符合要求。',()=>ownerPartySeal(tx,owner.id,account,role,now,true)):undefined;
 if(!enterprise)items.push({key:'seal',label:'启用印章',state:'NOT_REQUIRED',message:'个人合作商由本人签署，无需企业印章。'});
 else if(!account)items.push({key:'seal',label:'启用印章',state:'BLOCKED',message:'请先完成当前主体和本人实名核验。'});
 if(role==='OWNER')items.push({key:'authorization',label:'自动签授权',state:'NOT_REQUIRED',message:'车辆合作协议由合作商本人逐份签署。'});
 else if(account&&cert&&seal){
  await factor('authorization','自动签授权','当前平台自动用印授权符合通用核验条件。',async()=>{
   const context=companyCooperationContext(owner.id,now);
   const party=enterpriseParty(owner,account,seal,role,cert);
   party.autoAuthority=await readAutomaticSigningAuthority(tx,party,context,now);
   ensure(cooperationAutomaticReady(party,context,now),409,'ELECTRONIC_AUTO_AUTHORITY_REQUIRED','平台自动签条件尚未齐备，请核对平台用印授权的有效状态、当前证书和启用印章。');
  });
 }else items.push({key:'authorization',label:'自动签授权',state:'BLOCKED',message:'请先通过实名、证书和印章核验，再核对平台用印授权。'});
 const evidenceCheckedAt=owner.esignAccount?.managerCustomerId===customer.id?owner.esignAccount.checkedAt?.toISOString()??null:null;
 return{role,state:items.some(item=>item.state==='BLOCKED')?'BLOCKED' as const:'READY' as const,checkedAt:now.toISOString(),
  evidenceCheckedAt,items,blockers,
  activeSeal:seal?{imagePath:`/owners/${encodeURIComponent(owner.id)}/active-seal/image`,checkedAt:seal.checkedAt.toISOString()}:null};
}

export async function requireLegalCooperationActiveSeal(tx:any,legal:LegalOwnerContext,now=new Date()){
 const {owner}=legal,role=legalCooperationRole(owner);
 ensure(owner.subjectType==='ENTERPRISE',404,'OWNER_SEAL_IMAGE_UNAVAILABLE','当前没有可查看的启用印章');
 const account=await legalCooperationAccount(tx,legal,role,now);
 return ownerPartySeal(tx,owner.id,account,role,now,true);
}
async function signingParty(tx:any,subjectId:string,role:SignerRole,context:SigningContext,now:Date){
 const cooperation=context.kind==='COOPERATION';
 const party=role==='CUSTOMER'?await personalParty(tx,subjectId,subjectId,role,now):await ownerParty(tx,subjectId,role,now,cooperation);
 if(party.subjectType==='ENTERPRISE')party.autoAuthority=await readAutomaticSigningAuthority(tx,party,context,now);
 return party;
}
export async function readCooperationPlatformSigningCondition(tx:any,platformSubjectId:string,now:Date){
 const context=companyCooperationContext(platformSubjectId,now);
 const party=await signingParty(tx,platformSubjectId,'PLATFORM',context,now);
 return electronicIdentityReady(party,now)&&cooperationAutomaticReady(party,context,now);
}
export async function resolveSigningParties(tx:any,archiveVersionId:string,now=new Date(),completed:SigningPartyInput[]=[]):Promise<SigningPartyInput[]>{
 const version=await tx.archiveVersion.findUnique({where:{id:archiveVersionId},include:{archive:true}}),context:SigningContext=version?.scopeSnapshot?.electronicContext;
 ensure(version?.executionMode==='ELECTRONIC'&&!version.invalidatedAt&&context,409,'ELECTRONIC_SOURCE_REQUIRED','本版电子合同尚未准备');
 const frozen=version.partiesSnapshot;assertElectronicParties(Array.isArray(frozen)?frozen.map((p:any)=>({role:p.role,subjectId:p.partyId})):[],context.kind);
 const result:SigningPartyInput[]=[];
 for(const role of requiredSignerRoles(context.kind)){
  const p=frozen.find((item:any)=>item.role===role);
  const signed=completed.find(item=>item.role===role);
  if(signed){ensure(signed.subjectId===p.partyId&&signed.subjectType===p.subjectType,409,'ELECTRONIC_PARTIES_MISMATCH','历史已签主体不匹配');result.push(signed);continue;}
  if(role==='OWNER')ensure(p.partyId===version.archive.ownerId,409,'ELECTRONIC_PARTIES_MISMATCH','合作商归属不匹配');
  if(role==='PLATFORM')ensure(p.partyId===context.platformSubjectId,409,'ELECTRONIC_PLATFORM_MISMATCH','平台主体不匹配');
  try {
   const resolved=role==='CUSTOMER'?await personalParty(tx,p.partyId,p.partyId,role,now):await ownerParty(tx,p.partyId,role,now,context.kind==='COOPERATION');
   ensure(resolved.subjectType===p.subjectType,409,'ELECTRONIC_PARTIES_MISMATCH','签署主体类型已变化');
   const actual=role==='CUSTOMER'?await tx.customer.findUnique({where:{id:p.partyId}}):await tx.vehicleOwner.findUnique({where:{id:p.partyId}});
   ensure(!p.name||p.name===actual?.name,409,'ELECTRONIC_PARTIES_MISMATCH','冻结合同主体名称与当前实名资料不一致');
   if(resolved.subjectType==='ENTERPRISE')resolved.autoAuthority=await readAutomaticSigningAuthority(tx,resolved,context,now);
   ensure(electronicIdentityReady(resolved,now),409,'ELECTRONIC_IDENTITY_REQUIRED','签署实名条件尚未齐备');result.push(resolved);
  }catch(error){
   if(context.kind!=='COOPERATION'||role==='CUSTOMER'||!(error instanceof HttpException))throw error;
   throw new HttpException({error:cooperationPartyBlocker(error,role,p.partyId)},error.getStatus());
  }
 }
 return result;
}

/** Source resolution reads only non-secret enterprise identity references; no provider calls. */
export async function readEnterpriseIdentitySource(tx:any,ownerId:string){
 return tx.vehicleOwner.findUnique({where:{id:ownerId},select:{id:true,revision:true,status:true,name:true,subjectType:true,creditCode:true,address:true,contactPhone:true,ordinaryContactPhone:true,contactRevision:true,contractProfile:true,esignAccount:{select:{realNameStatus:true,checkedAt:true,managerCustomerId:true,evidenceHash:true,providerCustomerId:true,consentSnapshot:true}},legalRepresentative:{select:{id:true,revision:true,name:true,evidenceHash:true}}}});
}

/** Same current identity/authority rules as dispatch, without manufacturing an archive. */
export async function preparationSigningParties(tx:any,source:any,now=new Date()){
 const result:SigningPartyInput[]=[];
 for(const role of requiredSignerRoles(source.kind)){
  const p=source.parties.find((p:any)=>p.role===role);ensure(p,409,'ELECTRONIC_PARTIES_MISMATCH');
  try{result.push(await signingParty(tx,p.partyId,role,source.context,now));}
  catch(error){
   if(!(error instanceof HttpException))throw error;
   const failure=source.kind==='COOPERATION'&&role!=='CUSTOMER'?cooperationPartyBlocker(error,role,p.partyId):{...(error.getResponse() as any).error,signingRole:role,subjectId:p.partyId};
   throw new HttpException({error:failure},error.getStatus());
  }
 }return result;
}

/** Report both parties' last recorded readiness without a provider request or write. */
export async function readCooperationPartyChecks(
 tx:any,
 source:{kind:ElectronicDocumentKind;context:SigningContext;parties:readonly {role:string;partyId:string}[]},
 now=new Date()
):Promise<{blockers:CooperationPartyBlocker[];platformMode:SigningMode|'UNKNOWN'}>{
 ensure(source.kind==='COOPERATION'&&source.context.kind===source.kind,409,'ELECTRONIC_KIND_INVALID','此类记录不属于车辆合作协议');
 assertElectronicParties(source.parties.map(p=>({role:p.role as SignerRole,subjectId:p.partyId})),source.kind);
 const context=localCooperationContext(source.context,now);
 const blockers:CooperationPartyBlocker[]=[],parties:SigningPartyInput[]=[];
 for(const role of ['OWNER','PLATFORM'] as const){
  const subjectId=source.parties.find(p=>p.role===role)!.partyId;
  try {
   if(role==='PLATFORM')ensure(subjectId===context.platformSubjectId,409,'ELECTRONIC_PLATFORM_MISMATCH','平台主体不匹配');
   const party=await signingParty(tx,subjectId,role,context,now);
   ensure(electronicIdentityReady(party,now),409,'ELECTRONIC_IDENTITY_REQUIRED','签署实名条件尚未齐备');
   parties.push(party);
  }catch(error){blockers.push(cooperationPartyBlocker(error,role,subjectId));}
 }
 return{blockers,platformMode:blockers.length?'UNKNOWN':selectSigningModes(parties,now,context).modes.PLATFORM!};
}
