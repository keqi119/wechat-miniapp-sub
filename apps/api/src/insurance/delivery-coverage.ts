import {createHash} from 'node:crypto';
import {promises as fs} from 'node:fs';
import {resolve,sep} from 'node:path';
import {projectRoot} from '../common/config';
import {validMime} from '../files/storage';
import {evaluateCoverage} from './coverage';
import {effectivePolicyVersion} from './registration-facts';
import type {CoverageResult,InsuranceTx} from './types';
import type {InsurancePolicy,InsurancePolicyVersion} from '@prisma/client';

const requiredTypes=[['COMPULSORY_TRAFFIC','交强险'],['COMMERCIAL','商业险']] as const;
function coveredPolicyCodes(v:Pick<InsurancePolicyVersion,'status'|'policyType'|'coverageItems'>){
 const explicit=requiredTypes.some(([type])=>type===v.policyType);
 if(v.status==='REGISTERED'||explicit)return [v.policyType];
 const items=Array.isArray(v.coverageItems)?v.coverageItems:[];
 return items.map((item:any)=>item?.code).filter((code:unknown)=>requiredTypes.some(([type])=>type===code));
}
export function coverageLabels(v:Parameters<typeof coveredPolicyCodes>[0]){
 const codes=coveredPolicyCodes(v);
 return requiredTypes.filter(([type])=>codes.includes(type)).map(([,label])=>label);
}
const uploadRoot=resolve(process.env.UPLOAD_DIR||resolve(projectRoot,'var/uploads'));
async function originalIsIntact(file:any){return !!await verifiedPolicyBytes(file);}
// Use the same storage boundary, file-type and digest check for archived copies.
export async function verifiedPolicyBytes(file:any):Promise<Buffer|false>{
 if(!file||!['application/pdf','image/jpeg','image/png'].includes(file.mimeType)||!Number.isSafeInteger(file.size)||file.size<=0||file.size>10*1024*1024||!/^[a-f0-9]{64}$/.test(file.sha256)||typeof file.storagePath!=='string'||!resolve(file.storagePath).startsWith(uploadRoot+sep))return false;
 try{
  const [root,path]=await Promise.all([fs.realpath(uploadRoot),fs.realpath(file.storagePath)]);
  if(!path.startsWith(root+sep))return false;const stat=await fs.stat(path);if(!stat.isFile()||stat.size!==file.size)return false;
  const bytes=await fs.readFile(path);return bytes.length===file.size&&validMime(bytes,file.mimeType)&&createHash('sha256').update(bytes).digest('hex')===file.sha256?bytes:false;
 }catch{return false;}
}

/** Actual-delivery guard. Never inferred from publication status or a previous readiness response. */
export async function deliveryCoverageAt(tx:InsuranceTx,vehicleId:string,productVersionId:string,at:Date):Promise<CoverageResult>{
 const blockers:CoverageResult['blockers']=[],policyVersionIds:string[]=[],requirementIds:string[]=[];
 if(!Number.isFinite(at.getTime()))return{ready:false,blockers:[{code:'INSURANCE_TIME_INVALID',label:'请核对实际交付时间',resourceType:'vehicles',resourceId:vehicleId}],policyVersionIds,requirementIds};
 const [vehicle,product]=await Promise.all([tx.vehicle.findUnique({where:{id:vehicleId},select:{modelDefinitionId:true}}),tx.productVersion.findUnique({where:{id:productVersionId},select:{id:true}})]);
 if(!vehicle||!product)return{ready:false,blockers:[{code:!vehicle?'INSURANCE_VEHICLE_MISSING':'INSURANCE_PRODUCT_MISSING',label:!vehicle?'被保车辆不存在':'对应产品版本不存在',resourceType:!vehicle?'vehicles':'products',resourceId:!vehicle?vehicleId:productVersionId}],policyVersionIds,requirementIds};
 const policies=await policiesForVehicle(tx,vehicleId);
 return verifiedCoverageAt(tx,vehicleId,vehicle.modelDefinitionId,productVersionId,at,policies);
}

/** First monthly delivery only. Keep the effective instant and evidence for
 * the handover, and recheck the entire first service period from that instant. */
export async function firstDeliveryCoverageAt(tx:InsuranceTx,vehicleId:string,productVersionId:string,actualAt:Date):Promise<CoverageResult>{
 const effective=await deliveryCoverageAt(tx,vehicleId,productVersionId,actualAt);
 if(effective.blockers.some(b=>!b.code.startsWith('DELIVERY_INSURANCE_')))return effective;
 const period=await inspectCustomerCoverage(tx,vehicleId,actualAt,new Date(+actualAt+30*86400000),actualAt);
 if(period.ready)return effective;
 return {...effective,ready:false,blockers:period.issues.map(issue=>({
  code:issue.code,label:issue.message,resourceType:'vehicles',resourceId:vehicleId,
 }))};
}

const policiesForVehicle=(tx:InsuranceTx,vehicleId:string)=>tx.insurancePolicy.findMany({
 where:{versions:{some:{vehicleIds:{has:vehicleId}}}},include:{versions:true},
});
type PolicyVersions=Array<InsurancePolicy&{versions:InsurancePolicyVersion[]}>;

/** Coverage can change at an endorsement, policy start or expiry anywhere inside the interval. */
export async function vehicleInsuredForWindow(tx:InsuranceTx,vehicleId:string,startsAt:Date,endsAt:Date){
 return !!await insuredWindowVersions(tx,vehicleId,startsAt,endsAt);
}

/** Only an attachment restricted to this vehicle can be offered to its customer. */
export function singleVehicleDisclosureFiles(files:{fileId:string;vehicleIds:string[]}[],vehicleId:string){
 return files.filter(f=>f.vehicleIds.length===1&&f.vehicleIds[0]===vehicleId).map(f=>f.fileId);
}

export async function customerInsuredWindow(tx:InsuranceTx,vehicleId:string,startsAt:Date,endsAt:Date){
 return !!await customerInsuredVersions(tx,vehicleId,startsAt,endsAt);
}

export async function customerInsuredVersions(tx:InsuranceTx,vehicleId:string,startsAt:Date,endsAt:Date){
 const ids=await insuredWindowVersions(tx,vehicleId,startsAt,endsAt);
 return ids&&await disclosableCoverage(tx,vehicleId,ids)?ids:null;
}

async function disclosableCoverage(tx:InsuranceTx,vehicleId:string,ids:string[]){
 if(!ids.length)return false;
 const versions=await tx.insurancePolicyVersion.findMany({where:{id:{in:ids}},select:{policyId:true,fileIds:true}});
 for(const v of versions){
  const bindings=await tx.insurancePolicyFile.findMany({where:{policyId:v.policyId,fileId:{in:v.fileIds},vehicleIds:{has:vehicleId}}});
  if(!singleVehicleDisclosureFiles(bindings,vehicleId).length)return false;
 }
 return versions.length===ids.length;
}

export async function insuredWindowVersions(tx:InsuranceTx,vehicleId:string,startsAt:Date,endsAt:Date){
 const data=await coverageTimeline(tx,vehicleId,startsAt,endsAt);
 if(!data)return null;
 const {vehicle,policies,dates}=data;
 const versions=new Set<string>();
 for(const at of dates.slice(0,-1)){
  const result=await verifiedCoverageAt(tx,vehicleId,vehicle.modelDefinitionId,'',new Date(at),policies);
  if(!result.ready)return null;
  for(const id of result.policyVersionIds)versions.add(id);
 }
 return [...versions].sort();
}

async function coverageTimeline(tx:InsuranceTx,vehicleId:string,startsAt:Date,endsAt:Date){
 if(!(startsAt<endsAt))return null;
 const [vehicle,policies]=await Promise.all([
  tx.vehicle.findUnique({where:{id:vehicleId},select:{modelDefinitionId:true}}),policiesForVehicle(tx,vehicleId),
 ]);
 if(!vehicle)return null;
 const boundaries=new Set([+startsAt,+endsAt]);
 for(const policy of policies)for(const v of policy.versions){
  for(const at of [v.effectiveAt,v.startAt,v.endAt])if(startsAt<at&&at<endsAt)boundaries.add(+at);
 }
 return {vehicle,policies,dates:[...boundaries].sort((a,b)=>a-b)};
}

/** Forecast windows are continuous only across adjacent proven intervals.
 * A single uncovered minute splits them, even when the calendar day is the same. */
export async function customerInsuranceWindows(tx:InsuranceTx,vehicleId:string,startsAt:Date,endsAt:Date){
 const data=await coverageTimeline(tx,vehicleId,startsAt,endsAt);
 const windows:{start:Date;end:Date}[]=[];
 if(!data)return windows;
 const {vehicle,policies,dates}=data;
 for(let i=0;i+1<dates.length;i++){
  const start=new Date(dates[i]),end=new Date(dates[i+1]);
  const result=await verifiedCoverageAt(tx,vehicleId,vehicle.modelDefinitionId,'',start,policies);
  if(!result.ready||!await disclosableCoverage(tx,vehicleId,result.policyVersionIds))continue;
  const previous=windows[windows.length-1];
  if(previous&&+previous.end===+start)previous.end=end;
  else windows.push({start,end});
 }
 return windows;
}

type Reason='GAP'|'ORIGINAL'|'DISCLOSURE'|'UNVERIFIED';
type Kind=(typeof requiredTypes)[number][0];
type CoverageIssue={code:string;target:'insurance';insuranceType:Kind;reason:Reason;from:string;until:string;message:string};
type PointDetails={
 active:Set<string>;verified:Set<string>;unverified:Set<string>;undisclosed:Set<string>;
 fileChecks:Map<string,Promise<boolean>>;
};
function details(fileChecks:PointDetails['fileChecks']):PointDetails{
 return {active:new Set(),verified:new Set(),unverified:new Set(),undisclosed:new Set(),fileChecks};
}
function beijing(at:number){
 return new Date(at+8*3600000).toISOString().slice(0,19).replace('T',' ');
}
function coverageIssue(type:Kind,label:string,reason:Reason,start:number,end:number):CoverageIssue{
 const detail={
  GAP:'保障缺口',ORIGINAL:'保单原件缺失或校验未通过',
  DISCLOSURE:'缺少可向客户披露的单车附件',UNVERIFIED:'登记或复核证据不完整',
 }[reason];
 const range=beijing(start)+' 至 '+beijing(end)+'（北京时间，截止时刻不含）';
 return {code:'INSURANCE_'+type+'_'+reason,target:'insurance',insuranceType:type,reason,
  from:new Date(start).toISOString(),until:new Date(end).toISOString(),message:label+detail+'，'+range};
}

// Policy validity, original evidence and permission to disclose a single car are
// separate facts. Check each half-open interval once, including endorsements.
// No policy numbers, IDs or attachment metadata go into the issues.
export async function inspectCustomerCoverage(tx:InsuranceTx,vehicleId:string,startsAt:Date,endsAt:Date,now:Date){
 const data=await coverageTimeline(tx,vehicleId,startsAt,endsAt);
 if(!data||!Number.isFinite(+now))throw new Error('INSURANCE_WINDOW_UNVERIFIED');
 const {vehicle,policies,dates}=data,files:PointDetails['fileChecks']=new Map();
 const spans=new Map<string,{type:Kind;label:string;reason:Reason;start:number;end:number}>();
 const issues:CoverageIssue[]=[],versions=new Set<string>();
 async function point(at:Date){
  const info=details(files);
  const result=await verifiedCoverageAt(tx,vehicleId,vehicle.modelDefinitionId,'',at,policies,info);
  return {info,result};
 }
 let current:PointDetails|undefined;
 for(let i=0;i+1<dates.length;i++){
  const start=dates[i],end=dates[i+1],{info,result}=await point(new Date(start));
  if(+now>=start&&+now<end)current=info;
  for(const id of result.policyVersionIds)versions.add(id);
  for(const [type,label] of requiredTypes){
   const why:Reason|null=!info.verified.has(type)?
    (info.active.has(type)?info.unverified.has(type)?'UNVERIFIED':'ORIGINAL':'GAP'):
    info.undisclosed.has(type)?'DISCLOSURE':null;
   if(!why)continue;
   const key=type+why,prior=spans.get(key);
   if(prior?.end===start){prior.end=end;continue;}
   if(prior)issues.push(coverageIssue(type,label,why,prior.start,prior.end));
   spans.set(key,{type,label,reason:why,start,end});
  }
 }
 for(const {type,label,reason,start,end} of spans.values())issues.push(coverageIssue(type,label,reason,start,end));
 issues.sort((a,b)=>a.from.localeCompare(b.from)||a.code.localeCompare(b.code));
 const present=current??(await point(now)).info;
 const currentTypes=requiredTypes.filter(([type])=>present.verified.has(type)).map(([type])=>type);
 return {ready:issues.length===0,currentValid:currentTypes.length===requiredTypes.length,currentTypes,issues,
  policyVersionIds:issues.length?[]:[...versions].sort()};
}

async function verifiedCoverageAt(tx:InsuranceTx,vehicleId:string,modelDefinitionId:string|null,productVersionId:string,at:Date,policies:PolicyVersions,info?:PointDetails):Promise<CoverageResult>{
 const blockers:CoverageResult['blockers']=[],policyVersionIds:string[]=[],requirementIds:string[]=[],types=new Set<string>();
 for(const policy of policies){
  const v:any=effectivePolicyVersion(policy.versions,at);if(!v||!v.vehicleIds?.includes(vehicleId)||v.changeKind==='CANCELLATION'||new Date(v.startAt)>at||new Date(v.endAt)<=at)continue;
  const classified=coveredPolicyCodes(v);
  if(info)for(const type of classified)info.active.add(type);
  if(!evaluateCoverage({vehicleId,modelDefinitionId,productVersionId,requirements:[],versions:policy.versions},at).ready){
   if(info&&Array.isArray(v.fileIds)&&v.fileIds.length)for(const type of classified)info.unverified.add(type);
   continue;
  }
  if(!classified.some(type=>requiredTypes.some(([required])=>required===type)))continue;
  const ids:string[]=v.fileIds;if(new Set(ids).size!==ids.length)continue;
  const [files,bindings]=await Promise.all([tx.storedFile.findMany({where:{id:{in:ids}}}),tx.insurancePolicyFile.findMany({where:{policyId:policy.id,fileId:{in:ids}}})]);
  if(files.length!==ids.length)continue;let valid=true;
  for(const f of files){
   const b=bindings.find(row=>row.fileId===f.id),frozen=v.status==='REGISTERED'?v.registrationSnapshot.files.find((row:any)=>row.id===f.id):null;
   if(!b||b.policyId!==policy.id||!b.vehicleIds.some(id=>v.vehicleIds.includes(id))||f.purpose!=='insurance'||f.customerId||!f.adminId||f.adminId!==b.uploadedBy||frozen&&(frozen.sha256!==f.sha256||frozen.size!==f.size||frozen.mimeType!==f.mimeType||!frozen.vehicleIds.every((id:string)=>b.vehicleIds.includes(id)))){valid=false;break;}
   const intact=info?.fileChecks.get(f.id)??originalIsIntact(f);
   info?.fileChecks.set(f.id,intact);
   if(!await intact){valid=false;break;}
  }
  const ownFiles=bindings.filter(b=>b.vehicleIds.includes(vehicleId)).map(b=>b.fileId);
  if(!ownFiles.length||v.status==='APPROVED'&&!v.reviewChecks?.some((proof:any)=>proof.vehicleId===vehicleId&&ownFiles.includes(proof.fileId)))valid=false;
  if(valid){
   const canDisclose=singleVehicleDisclosureFiles(bindings,vehicleId).length>0;
   for(const type of classified){
    types.add(type);info?.verified.add(type);
    if(!canDisclose)info?.undisclosed.add(type);
   }
   policyVersionIds.push(v.id);
  }
 }
 for(const [type,label] of requiredTypes)if(!types.has(type))blockers.push({code:'DELIVERY_INSURANCE_'+type+'_REQUIRED',label:`交付前请补齐实际交付时有效的${label}及保单原件，并完成登记或复核`,resourceType:'vehicles',resourceId:vehicleId});
 return{ready:!blockers.length,blockers,policyVersionIds,requirementIds};
}
