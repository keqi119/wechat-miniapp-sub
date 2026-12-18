import {createHash} from 'node:crypto';
import {resolveVehiclePowertrain,type VehiclePowertrain} from './powertrain';
import {promises as fs} from 'node:fs';
import {resolve,sep} from 'node:path';
import {HttpException} from '@nestjs/common';
import {ensure} from '../common/errors';
import {projectRoot} from '../common/config';
import {requireCurrentStaff} from '../auth/staff-session';
import {canonicalHash} from '../customers/types';
import {productVersionInclude} from '../products/types';
import {validateListingSource} from '../products/snapshot';
import {filePrivacyBoundary,hasNoPrivateBindings,photoBatchSize} from '../files/privacy-boundary';
import {validMime} from '../files/storage';
import {readBaasRegistration,registrationCache} from '../vehicle-baas/registration';
import type {Prisma} from '@prisma/client';
import {readPartnerRegistrationCandidates,type RegisteredPartner} from './partner-registration';
import {freezeBasicCondition} from './basic-condition-snapshot';

type Key='VEHICLE_INFO'|'PARTNER_INFO'|'PRODUCT'|'PHOTOS'|'BAAS'|'CONDITION';
type Check={key:Key;label:string;passed:boolean;required:boolean;messages:string[];targetView:string};
export type PublicationReadiness={vehicleId:string;vehicleRevision:number;powertrainType:VehiclePowertrain|null;goodsId?:string;goodsRevision?:number;checkedAt:string;publicationDate:string;ready:boolean;checks:Check[]};
const uploadRoot=resolve(process.env.UPLOAD_DIR||resolve(projectRoot,'var/uploads'));
const text=(value:unknown)=>typeof value==='string'&&value.trim().length>0;
const date=(value:unknown)=>new Date(value as any);
const day=(now:Date)=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(now);
const goodsInclude={vehicle:true,productVersion:{include:productVersionInclude},subscriptionPlan:true};
function check(key:Key,label:string,targetView:string,messages:string[],required=true):Check{return{key,label,targetView,passed:messages.length===0,required,messages};}

async function genuineBytes(file:any,mimes:string[]){
 if(!file||!mimes.includes(file.mimeType)||!Number.isSafeInteger(file.size)||file.size<=0||file.size>32*1024*1024||!/^[a-f0-9]{64}$/.test(file.sha256)||!text(file.storagePath)||!resolve(file.storagePath).startsWith(uploadRoot+sep))return false;
 try{const [root,path]=await Promise.all([fs.realpath(uploadRoot),fs.realpath(file.storagePath)]);if(!path.startsWith(root+sep))return false;const stat=await fs.stat(path);if(!stat.isFile()||stat.size!==file.size)return false;const bytes=await fs.readFile(path);return bytes.length===file.size&&validMime(bytes,file.mimeType)&&createHash('sha256').update(bytes).digest('hex')===file.sha256;}catch{return false;}
}
const preflightVehicleFields={
 id:true,revision:true,vin:true,title:true,brand:true,model:true,year:true,city:true,mileageKm:true,
 virtualAcceptanceScopeId:true,powertrainType:true,modelDefinitionId:true,
 status:true,catalogPublished:true,holdId:true,reservedOrderId:true,luxurySupply:{select:{excluded:true}},
 modelDefinition:{select:{id:true,brand:true,name:true,modelYear:true,powertrainType:true}},
 listings:{where:{status:{not:'REMOVED'}},include:{productVersion:{include:productVersionInclude},subscriptionPlan:true}},
 mediaFileIds:true,coverFileId:true,conditionAssessment:true,assetProfile:{select:{batteryOwnership:true}},
} as const;
type PreflightVehicle=Prisma.VehicleGetPayload<{select:typeof preflightVehicleFields}>;

/** Scoped to one serializable main-car release. Only pricing, listing and offer
 * rows are written there. Registration drafts and private file bindings stay
 * unchanged within that snapshot. Never reuse a preflight result for a write. */
export class PublicationReview {
 private readonly vehicles=new Map<string,PreflightVehicle>();
 private readonly partners=new Map<string,RegisteredPartner[]>();
 private readonly privateFiles=new Map<string,boolean>();
 private readonly inspected=new Map<string,PublicationReadiness>();

 constructor(private readonly tx:Prisma.TransactionClient){}

 async loadCandidates(ids:string[]){
  const pending=ids.filter(id=>!this.partners.has(id));
  if(!pending.length)return;
  const [rows,cars]=await Promise.all([
   readPartnerRegistrationCandidates(this.tx,pending),
   this.tx.vehicle.findMany({where:{id:{in:pending}},select:preflightVehicleFields}),
  ]);
  const photos=new Set<string>();
  for(const car of cars){
   this.vehicles.set(car.id,car);
   for(const id of [...car.mediaFileIds,car.coverFileId]){
    if(id&&text(id)&&!this.privateFiles.has(id))photos.add(id);
   }
  }
  const files=[...photos];
  for(let i=0;i<files.length;i+=photoBatchSize){
   const group=files.slice(i,i+photoBatchSize);
   if(group.length>1&&await hasNoPrivateBindings(this.tx,group)){
    for(const id of group)this.privateFiles.set(id,false);
   }
  }
  for(const id of pending)this.partners.set(id,rows.get(id)??[]);
 }

 async registrations(tx:Prisma.TransactionClient,id:string){
  if(tx!==this.tx)return (await readPartnerRegistrationCandidates(tx,[id])).get(id)??[];
  return this.partners.get(id)??(await readPartnerRegistrationCandidates(tx,[id])).get(id)??[];
 }

 async privatePhoto(tx:Prisma.TransactionClient,id:string){
  if(tx===this.tx&&this.privateFiles.has(id))return this.privateFiles.get(id)!;
  const blocked=Object.values(await filePrivacyBoundary(tx,id)).some(Boolean);
  if(tx===this.tx)this.privateFiles.set(id,blocked);
  return blocked;
 }

 // Only the read-only checklist uses these identity facts. Confirmation and
 // publication re-read the locked vehicle and its exact plan.
 candidate(tx:Prisma.TransactionClient,vehicleId:string){
  return tx===this.tx?this.vehicles.get(vehicleId):undefined;
 }

 async preflight(tx:Prisma.TransactionClient,vehicleId:string,at:Date){
  if(tx!==this.tx)return publicationReadiness(tx,vehicleId,undefined,at);
  const existing=this.inspected.get(vehicleId);
  if(existing&&Date.parse(existing.checkedAt)===at.getTime())return existing;
  const result=await inspectPublication(tx,vehicleId,undefined,at,this,this.vehicles.get(vehicleId));
  this.inspected.set(vehicleId,result);
  return result;
 }
}

async function partnerMessages(tx:any,vehicleId:string,today:string,review?:PublicationReview){
 const candidates=review?await review.registrations(tx,vehicleId):(await readPartnerRegistrationCandidates(tx,[vehicleId])).get(vehicleId)??[];
 const ownerIds=new Set(candidates.map(row=>row.id));
 const simple=await tx.partnerAgreementVehicle.findUnique({where:{vehicleId}});
 if(simple){
  const [agreement,version]=await Promise.all([tx.partnerAgreement.findUnique({where:{id:simple.agreementId}}),tx.partnerAgreementVersion.findUnique({where:{id:simple.agreementVersionId}})]);
  if(!simple.releasedAt&&agreement?.status==='ACTIVE'&&agreement.ownerId===simple.ownerId&&agreement.currentVersionId===version?.id&&version?.status==='ACTIVE'&&version.ownerId===simple.ownerId&&version.agreementId===agreement.id&&version.vehicleIds?.includes(vehicleId)&&(!version.validFrom||version.validFrom<=today)&&(!version.validUntil||version.validUntil>=today))ownerIds.add(simple.ownerId);
 }else{
  const legacy=await tx.ownerVehicle.findUnique({where:{vehicleId}});if(legacy&&['DRAFT','APPROVED'].includes(legacy.status))ownerIds.add(legacy.ownerId);
  const proposals=await tx.partnerVehicleBindingProposal.findMany({where:{vehicleId,status:'SUBMITTED'},orderBy:{createdAt:'desc'}});for(const proposal of proposals)ownerIds.add(proposal.ownerId);
 }
 if(ownerIds.size!==1)return[ownerIds.size?'车辆存在多个合作方登记，请先明确唯一合作方':'请先登记车辆对应的合作方'];
 const [id]=ownerIds,owner=await tx.vehicleOwner.findUnique({where:{id}});if(!owner||owner.status==='SUSPENDED')return['对应合作方不存在或已停用'];
 const missing:string[]=[];
 if(!['ENTERPRISE','INDIVIDUAL'].includes(owner.subjectType))missing.push('主体类型');if(!text(owner.name))missing.push('主体名称');if(!text(owner.address))missing.push('主体地址');
 if(!text(owner.ordinaryContactPhone)&&!text(owner.contactPhone))missing.push('联系电话');if(owner.subjectType==='ENTERPRISE'&&!/^[A-Z0-9]{18}$/.test(owner.creditCode||''))missing.push('统一社会信用代码');
 return missing.map(label=>'合作方请补齐'+label);
}
function productMessages(listings:any[],vehicle:any,goodsId?:string){
 const rows=listings.filter(row=>['DRAFT','PUBLISHED','WITHDRAWN'].includes(row.status)&&row.vehicleId===vehicle.id&&(!goodsId||row.id===goodsId));
 for(const row of rows){try{const snapshot=validateListingSource(row,row.productVersion,vehicle,row.subscriptionPlan),sourceHash=canonicalHash(snapshot);if(row.productSourceHash===sourceHash&&row.snapshot&&canonicalHash(row.snapshot)===sourceHash)return[];}catch(error){if(!(error instanceof HttpException)&&!(error&&typeof error==='object'&&'name' in error&&error.name==='ZodError'))throw error;}}
 return[goodsId?'本商品须绑定适用且已发布的真实产品版本，并保留有效配置摘要':'请先为本车建立适用且已发布产品版本的商品卡槽'];
}
async function photoMessages(tx:any,vehicle:any,review?:PublicationReview){
 const gallery=Array.isArray(vehicle.mediaFileIds)?vehicle.mediaFileIds.filter(text):[],cover=vehicle.coverFileId;
 if(!gallery.length||!text(cover))return[...(!gallery.length?['请至少添加一张车辆相册照片']:[]),...(!text(cover)?['请设置商品展示封面']:[])];
 const ids=[...new Set<string>([...gallery,cover])],files=await tx.storedFile.findMany({where:{id:{in:ids}}});
 for(const id of ids){
  const f=files.find((row:any)=>row.id===id);
  if(!f||f.purpose!=='vehicle'||f.customerId||f.fieldTaskId||!text(f.adminId)||!await genuineBytes(f,['image/jpeg','image/png']))return['车辆相册或封面原图缺失、内容摘要无效或并非本车公开图片'];
  const blocked=review?await review.privatePhoto(tx,id):Object.values(await filePrivacyBoundary(tx,id)).some(Boolean);
  if(blocked)return['车辆相册或封面仍绑定私密业务资料，请使用公开车辆照片'];
 }
 return[];
}
function conditionComplete(row:any,vehicleId:string){return row?.vehicleId===vehicleId&&Number.isSafeInteger(row.revision)&&row.revision>0&&['fireDamage','floodDamage','structuralDamage'].every(key=>typeof row[key]==='boolean')&&text(row.assessedBy)&&Number.isFinite(date(row.assessedAt).getTime());}
const needsBatteryFacts=(vehicle:any)=>vehicle.powertrainType==='PURE_ELECTRIC';
function vehicleInfoMessages(vehicle:any,asset:any){
 const missing:string[]=[];if(!vehicle.powertrainType)missing.push('请先确认所属车型的动力形式');for(const [key,label] of [['title','车辆名称'],['brand','品牌'],['model','车型'],['city','城市']] as const)if(!text(vehicle[key]))missing.push('请填写'+label);
 if(!/^[A-HJ-NPR-Z0-9]{17}$/.test(vehicle.vin||''))missing.push('请填写17位有效VIN');if(!Number.isInteger(vehicle.year)||vehicle.year<1990||vehicle.year>2100)missing.push('请填写有效车辆年份');if(!Number.isSafeInteger(vehicle.mileageKm)||vehicle.mileageKm<0)missing.push('请填写真实里程');if(needsBatteryFacts(vehicle)&&!['OWNED','BAAS'].includes(asset?.batteryOwnership))missing.push('请明确电池归属为买断或BAAS');return missing;
}
async function activationReadiness(tx:any,vehicleId:string){const vehicle=await tx.vehicle.findUnique({where:{id:vehicleId}});ensure(vehicle?.id===vehicleId,404,'NOT_FOUND','车辆不存在');vehicle.powertrainType=await resolveVehiclePowertrain(tx,vehicle);const asset=await tx.vehicleAssetProfile.findUnique({where:{vehicleId}}),checks=[check('VEHICLE_INFO','车辆信息','overview',vehicleInfoMessages(vehicle,asset))];return{vehicleId,vehicleRevision:vehicle.revision,powertrainType:vehicle.powertrainType,ready:checks.every(c=>c.passed),checks};}
export async function readVehicleActivationReadiness(tx:any,actor:any,vehicleId:string){const current=await requireCurrentStaff(tx,actor,'vehicles',false);ensure(['ADMIN','OPERATIONS'].includes(current.role),403,'FORBIDDEN','当前岗位无车辆资料核验权限');return activationReadiness(tx,vehicleId);}
export async function requireVehicleActivationReady(tx:any,vehicleId:string){const readiness=await activationReadiness(tx,vehicleId);if(!readiness.ready)throw new HttpException({error:{code:'PUBLISH_REQUIREMENTS',message:'请先补齐车辆基础资料',readiness}},409);return readiness;}

/** Read only. Publication commands call this again under their original transaction and occupancy lock. */
export async function publicationReadiness(tx:any,vehicleId:string,goodsId?:string,at=new Date()):Promise<PublicationReadiness>{
 return inspectPublication(tx,vehicleId,goodsId,at);
}

async function inspectPublication(tx:any,vehicleId:string,goodsId:string|undefined,at:Date,review?:PublicationReview,car?:PreflightVehicle):Promise<PublicationReadiness>{
 ensure(Number.isFinite(at.getTime()),400,'VALIDATION','发布检查时间无效');
 const vehicle=car?{...car}:await tx.vehicle.findUnique({where:{id:vehicleId}});
 ensure(vehicle?.id===vehicleId,404,'NOT_FOUND','车辆不存在');
 vehicle.powertrainType=await resolveVehiclePowertrain(tx,vehicle);
 const [asset,listings,condition]=await Promise.all([
  car?car.assetProfile:tx.vehicleAssetProfile.findUnique({where:{vehicleId}}),
  car&&!goodsId&&car.listings?car.listings:tx.vehicleListing.findMany({where:{vehicleId,...(goodsId?{id:goodsId}:{})},include:goodsInclude}),
  car?car.conditionAssessment:tx.vehicleConditionAssessment.findUnique({where:{vehicleId}}),
 ]);
 const goods=goodsId?listings.find((row:any)=>row.id===goodsId&&row.vehicleId===vehicleId):null;ensure(!goodsId||goods,404,'NOT_FOUND','商品不属于此车辆');
 const missing=vehicleInfoMessages(vehicle,asset);
 const today=day(at),[partner,photos]=await Promise.all([partnerMessages(tx,vehicleId,today,review),photoMessages(tx,vehicle,review)]);
 const needsBaas=needsBatteryFacts(vehicle)&&asset?.batteryOwnership==='BAAS',baasMessages:string[]=[];
 if(needsBaas){
  const contracts=await tx.vehicleBaasContract.findMany({where:{vehicleId,status:{notIn:['ARCHIVED','TERMINATED']}},orderBy:[{createdAt:'desc'},{id:'desc'}]}),candidates=contracts.filter((row:any)=>!['ARCHIVED','TERMINATED'].includes(row.status)).sort((a:any,b:any)=>Number(b.status==='ACTIVE')-Number(a.status==='ACTIVE'));
  if(!candidates.length)baasMessages.push('请登记本车BAAS合同资料');else{const cache=registrationCache();let selected:Awaited<ReturnType<typeof readBaasRegistration>>|undefined;for(const row of candidates){const value=await readBaasRegistration(tx,row,undefined,cache);selected??=value;if(value.readiness.ready){selected=value;break;}}baasMessages.push(...selected!.readiness.checks.filter(item=>!item.passed).map(item=>item.message));}
 }
 const checks=[check('VEHICLE_INFO','车辆信息','overview',missing),check('PARTNER_INFO','合作方信息','documents',partner),check('PRODUCT','产品方案','listing',productMessages(listings,vehicle,goodsId)),check('PHOTOS','车辆与商品照片','photos',photos),check('BAAS','BAAS合同资料','battery-baas',baasMessages,needsBaas),check('CONDITION','基本车况判断','inspection',conditionComplete(condition,vehicleId)?[]:['请明确登记是否火烧、泡水及结构损伤'])];
 return{vehicleId,vehicleRevision:vehicle.revision,powertrainType:vehicle.powertrainType,...(goods?{goodsId:goods.id,goodsRevision:goods.revision}:{}),checkedAt:at.toISOString(),publicationDate:today,ready:checks.filter(c=>c.required).every(c=>c.passed),checks};
}
export async function readVehiclePublicationReadiness(tx:any,actor:any,vehicleId:string){const current=await requireCurrentStaff(tx,actor,'vehicles',false);ensure(['ADMIN','OPERATIONS'].includes(current.role),403,'FORBIDDEN','当前岗位无车辆资料核验权限');return publicationReadiness(tx,vehicleId);}
export async function readGoodsPublicationReadiness(tx:any,actor:any,goodsId:string){await requireCurrentStaff(tx,actor,'goods',false);const goods=await tx.vehicleListing.findUnique({where:{id:goodsId},select:{id:true,vehicleId:true}});ensure(goods&&goods.id===goodsId,404,'NOT_FOUND','商品不存在');return publicationReadiness(tx,goods.vehicleId,goodsId);}
export async function requirePublicationReady(tx:any,vehicleId:string,goodsId?:string,at=new Date(),review?:PublicationReview){
 // Reload the exact listing, vehicle, current owner, condition and original bytes under the caller's lock.
 const readiness=await inspectPublication(tx,vehicleId,goodsId,at,review);if(!readiness.ready)throw new HttpException({error:{code:'PUBLISH_REQUIREMENTS',message:'请先补齐车辆发布所需资料',readiness}},409);
 const condition=await tx.vehicleConditionAssessment.findUnique({where:{vehicleId}});ensure(conditionComplete(condition,vehicleId),409,'PUBLISH_REQUIREMENTS','基本车况已变化，请重新核对');return{readiness,basicConditionSnapshot:freezeBasicCondition(condition)};
}
