import {canonicalHash} from '../customers/types';
import {requireCurrentQualification} from '../customers/qualifications';
import {effectivePolicyVersion,validRegistration} from '../insurance/registration-facts';
import {productVersionInclude} from '../products/types';
import {versionSnapshot} from '../products/snapshot';
import {requireElectronicCooperationProof} from '../electronic-documents/cooperation';
import {assertSimpleCooperationFilesCurrent,isSimpleElectronicCooperation,SIMPLE_COOPERATION_SCHEMA} from '../electronic-documents/simple-cooperation-files';
import {readSimpleAgreementSnapshot} from '../partners/simple-agreements';
import type {V31SourceIds} from './types';
import {effectiveVehiclePowertrain} from '../vehicles/powertrain';

/** This branch reads the actual order's published product, never a cooperation transaction whitelist. */
export async function simpleCooperationOrderSources(tx:any,context:V31SourceIds,agreement:any,parties:any,need:(value:any,field:string,path:string,reason?:string)=>void,now:Date){
 const path=`#partners/${context.ownerId}/cooperation`,reference=(row:any,content:any)=>row?{id:row.id,revision:row.revision,hash:canonicalHash(content),content}:null;
 const current=await tx.partnerAgreement.findUnique({where:{id:agreement.agreementId}});
 need(current?.ownerId===context.ownerId&&current?.status==='ACTIVE'&&current.currentVersionId===agreement.id&&agreement.status==='ACTIVE','cooperation.active',path,'合作协议须由双方真实签署并归档生效');
 await requireElectronicCooperationProof(tx,agreement);
 const files=await assertSimpleCooperationFilesCurrent(tx,agreement);
 need(Number.isInteger(agreement.partnerRateBps),'cooperation.partnerRateBps',path);
 if(context.vehicleId)need(agreement.vehicleIds.includes(context.vehicleId),'cooperation.vehicle',path,'车辆不属于本版已签合作协议');
 const products=[];
 if(context.productVersionId){
  const id=context.productVersionId,p=await tx.productVersion.findUnique({where:{id},include:productVersionInclude});
  need(p?.status==='PUBLISHED',`product.${id}.version`,`#products/${id}`);
  need(p?.minimumTermMonths!=null&&p?.customerBaas,`product.${id}.conditions`,`#products/${id}`);
  need(p?.configurationVersion===2&&p?.swapPolicy,`product.${id}.priceComponentsAndSwap`,`#products/${id}`,'本单须引用已发布产品的价费组成及换车规则');
  if(p)products.push(reference(p,versionSnapshot(p)));
 }
 const vehicles=[];
 for(const id of [...new Set<string>([context.vehicleId,...context.additionalVehicleIds??[]].filter((id):id is string=>!!id))].sort()){
  let vehicleAgreement=agreement,vehicleFiles=files;
  if(id!==context.vehicleId){
   // A swap's original car retains its own current signed authority, even under a different agreement.
   const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(now),source=await readSimpleAgreementSnapshot(tx,id,{startDate:today,endDate:today});
   vehicleAgreement=source?.ownerId===context.ownerId?await tx.partnerAgreementVersion.findUnique({where:{id:source.agreementVersionId}}):null;
   need(isSimpleElectronicCooperation(vehicleAgreement),`vehicle.${id}.cooperation`,path,'原车须关联本合作商当前有效且已双签归档的简化合作协议');
   if(!isSimpleElectronicCooperation(vehicleAgreement))continue;
   vehicleFiles=await assertSimpleCooperationFilesCurrent(tx,vehicleAgreement);
  }
  need(vehicleAgreement.vehicleIds.includes(id),`vehicle.${id}.cooperation`,path,'车辆不属于本版已签合作协议');
  const v=await tx.vehicle.findUnique({where:{id},include:{modelDefinition:true,assetProfile:true,conditionAssessment:true,documentFiles:{where:{removedAt:null}}}}),vpath=`#vehicles/${id}/materials`;
  const binding=await tx.partnerAgreementVehicle.findUnique({where:{vehicleId:id}});
  need(binding&&!binding.releasedAt&&binding.ownerId===context.ownerId&&binding.agreementVersionId===vehicleAgreement.id&&binding.agreementId===vehicleAgreement.agreementId,`vehicle.${id}.cooperation`,path,'当前车辆合作归属已变化');
  need(v?.vin&&v?.assetProfile?.registeredOwnerName,`vehicle.${id}.identity`,vpath);
  need(v?.conditionAssessment,`vehicle.${id}.condition`,vpath);
  const rows=await tx.insurancePolicyVersion.findMany({where:{vehicleIds:{has:id},status:{in:['REGISTERED','APPROVED']}},orderBy:[{policyId:'asc'},{version:'desc'}]});
  const policies=[...new Set<string>(rows.map((p:any)=>p.policyId))].map(policyId=>effectivePolicyVersion<any>(rows.filter((p:any)=>p.policyId===policyId),now)).filter((p:any)=>p&&p.vehicleIds.includes(id)&&p.changeKind!=='CANCELLATION'&&p.startAt<=now&&p.endAt>now&&(p.status!=='REGISTERED'||validRegistration(p,id)));
  vehicles.push(reference(v,{brand:v?.brand,model:v?.model||v?.title,vin:v?.vin,plateNumber:v?.plateNumber,revision:v?.revision,documentRevision:v?.documentRevision,registeredOwnerName:v?.assetProfile?.registeredOwnerName,assetRevision:v?.assetProfile?.revision,powertrain:effectiveVehiclePowertrain(v),batteryOwnership:effectiveVehiclePowertrain(v)==='PURE_ELECTRIC'?v?.assetProfile?.batteryOwnership:null,condition:v?.conditionAssessment?{revision:v.conditionAssessment.revision,fireDamage:v.conditionAssessment.fireDamage,floodDamage:v.conditionAssessment.floodDamage,structuralDamage:v.conditionAssessment.structuralDamage}:null,documents:v?[...v.documentFiles].sort((a:any,b:any)=>a.fileId.localeCompare(b.fileId)).map((d:any)=>({fileId:d.fileId,sha256:d.sha256,category:d.category})):[],scope:{kind:'SIGNED_SIMPLE_COOPERATION',agreementVersionId:vehicleAgreement.id,validFrom:vehicleAgreement.validFrom,validUntil:vehicleAgreement.validUntil},authorityEvidence:vehicleFiles.map(f=>({fileId:f.fileId,sha256:f.sha256})),policies:policies.map((p:any)=>({id:p.id,revision:p.revision,hash:canonicalHash({policyId:p.policyId,version:p.version,status:p.status,startAt:p.startAt,endAt:p.endAt,coverageItems:p.coverageItems}),insurer:p.insurerSnapshot,policyNumber:p.policyNumberSnapshot,coverageItems:p.coverageItems,startAt:p.startAt,endAt:p.endAt}))}));
 }
 let qualification:any=null;
 if(context.customerId){try{qualification=await requireCurrentQualification(tx,context.customerId,undefined,now);}catch(error:any){if(![404,409].includes(error.getStatus?.()))throw error;need(false,'CUSTOMER.qualification',`#customers/${context.customerId}/qualification`);}}
 return{schema:'NINDA_V31_SOURCES',parties,collectionAccount:null,depositAuthorizations:null,calendarPolicy:null,templates:[],products,vehicles,cooperation:{schema:SIMPLE_COOPERATION_SCHEMA,id:agreement.id,version:agreement.version,hash:agreement.contentHash,validFrom:agreement.validFrom,validUntil:agreement.validUntil,partnerRateBps:agreement.partnerRateBps,sourceFiles:files,terms:null},qualification:qualification?{id:qualification.id,revision:qualification.revision,hash:qualification.evidenceHash,identityExpiresAt:qualification.identityExpiresAt,drivingLicenseExpiresAt:qualification.drivingLicenseExpiresAt}:null};
}
