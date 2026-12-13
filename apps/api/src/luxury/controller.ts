import {ZodError} from 'zod';
import {luxuryImplementationReadiness} from './readiness';
import {holdLuxuryFirstVehicle} from './holds';
import {randomUUID} from 'node:crypto';
import {Body,Controller,Get,HttpException,Inject,Param,Post,Query,Req} from '@nestjs/common';
import {Db} from '../common/db';
import {ensure} from '../common/errors';
import {audit,hash} from '../common/data';
import {canonicalHash} from '../customers/types';
import {requireCurrentStaff} from '../auth/staff-session';
import {acceptConsents,requireCurrentConsents} from '../auth/consents';
import {luxuryApplicationType,requireRequestConsents} from '../luxury-maincar/application-notices';
import {archiveCommand} from '../offline-documents/command';
import {productVersionInclude} from '../products/types';
import {productApplies,snapshotProduct,validatePublishedVersion,versionSnapshot} from '../products/snapshot';
import {requireVehicleUnrestricted} from '../vehicles/operational-restrictions';
import {applicationCooperationEligible,applicationUnavailableMessage} from '../vehicles/application-eligibility';
import {applicationProfile,captureCustomerProfileSnapshot} from '../customers/profile';
import {applicationInclude,applicationView} from '../applications/applications';
import {assertLuxuryProduct,assertPackageSnapshot,buildPackageSnapshot,cancelInput,commandInput,confirmVehicleInput,listInput,LUXURY_BILLING_BLOCKER,packageInput,packagePublicView,reviewInput,safePackageSnapshot,submitInput} from './policy';

const active=['SUBMITTED','IN_REVIEW'];
async function customerSession(tx:any,request:any){
 const id=request.customer?.id;ensure(id&&request.session?.id,401,'SESSION_EXPIRED','请重新登录');
 const session=await tx.customerSession.findUnique({where:{id:request.session.id}});
 ensure(session&&session.customerId===id&&session.expiresAt>new Date(),401,'SESSION_EXPIRED','登录已过期');return id as string;
}
async function staffSession(tx:any,request:any,write=true){
 ensure(request.admin&&request.session?.id,401,'SESSION_EXPIRED','请重新登录后台');
 const staff=await requireCurrentStaff(tx,request.admin,'luxury',write),session=await tx.adminSession.findUnique({where:{id:request.session.id}});
 ensure(session&&session.adminId===staff.id&&session.authVersion===staff.authVersion&&session.expiresAt>new Date(),401,'SESSION_EXPIRED','后台会话已失效');return staff;
}
import {classifyProduct,packageSources} from '../business-scope/product';
import {hasActiveApplication} from '../business-scope/repository';
async function readProduct(tx:any,productVersionId:string){
 const product=await tx.productVersion.findUnique({where:{id:productVersionId},include:{...productVersionInclude,mainCarOffers:{select:{id:true},take:1}}});
 ensure(product?.status==='PUBLISHED',409,'PRODUCT_UNAVAILABLE','请选择已发布产品版本');validatePublishedVersion(product,true);
 const packages=await packageSources(tx,[productVersionId]);
 ensure(classifyProduct(product,packages.get(productVersionId)||[],false)==='LUXURY_LEGACY',409,'LUXURY_PRODUCT_SOURCE','须选择已核验的旧豪车产品版本');return product;
}
const packageUnavailable={code:'LUXURY_PACKAGE_UNAVAILABLE',message:'套餐暂不可申请，请稍后再试或联系客服。'};
async function packageAvailability(tx:any,row:any):Promise<{ready:boolean;blockers:Array<{code:string;message:string}>}>{
 if(row.status!=='PUBLISHED')return{ready:false,blockers:[packageUnavailable]};
 try{const product=await readProduct(tx,row.productVersionId);assertLuxuryProduct(row.snapshot,versionSnapshot(product));return{ready:true,blockers:[]};}
 catch(error){if(error instanceof ZodError||error instanceof HttpException&&error.getStatus()===409)return{ready:false,blockers:[packageUnavailable]};throw error;}
}
async function verifyPool(tx:any,row:any,lock=false){
 const product=await readProduct(tx,row.productVersionId);
 for(const vehicleId of [...row.vehicleIds].sort()){
  if(lock)await tx.$queryRaw`SELECT id FROM "Vehicle" WHERE id=${vehicleId} FOR UPDATE`;
  const vehicle=await tx.vehicle.findUnique({where:{id:vehicleId}});
  ensure(vehicle&&!vehicle.virtualAcceptanceScopeId&&productApplies(product,vehicle),409,'LUXURY_POOL_INVALID','车型池必须引用产品范围内的真实车辆');
 }
 return versionSnapshot(product);
}
async function packageDto(tx:any,row:any,staff=false){
 const vehicles=await tx.vehicle.findMany({where:{id:{in:row.vehicleIds},virtualAcceptanceScopeId:null,...(!staff?{status:'PUBLISHED',catalogPublished:true}:{})},orderBy:{id:'asc'},take:5,select:{id:true,title:true,brand:true,model:true,coverFileId:true}});
 const applicationReadiness=await packageAvailability(tx,row),dto={...packagePublicView({...row,vehicles}),canApply:applicationReadiness.ready,applicationReadiness};return staff?{...dto,productVersionId:row.productVersionId,vehicleIds:row.vehicleIds,createdAt:row.createdAt,publishedAt:row.publishedAt}:dto;
}
async function applicationDto(tx:any,row:any,staff=false){
 const application=row.applicationId?await tx.application.findFirst({where:{id:row.applicationId,customerId:row.customerId},include:applicationInclude}):null;
 const assignedVehicle=row.assignedVehicleId?await tx.vehicle.findUnique({where:{id:row.assignedVehicleId},select:{id:true,title:true,brand:true,model:true,coverFileId:true}}):null;
 return{id:row.id,revision:row.revision,status:row.status,packageSnapshot:safePackageSnapshot(row.packageSnapshot),preferredVehicleIds:row.preferredVehicleIds,preferencesNonbindingAccepted:row.preferencesNonbindingAccepted,applicationId:row.applicationId,assignedVehicle,application:application?applicationView(application,staff):null,createdAt:row.createdAt,canCancel:active.includes(row.status),orderReadiness:{ready:false,blockers:[LUXURY_BILLING_BLOCKER]},...(staff?{packageProductVersionId:row.packageSnapshot.productVersionId,packageVehicleIds:row.packageSnapshot.vehicleIds,customerId:row.customerId,note:row.note,assignedBy:row.assignedBy,assignedAt:row.assignedAt}:{})};
}
async function lockApplication(tx:any,id:string,customerId?:string){
 await tx.$queryRaw`SELECT id FROM "LuxuryApplication" WHERE id=${id} FOR UPDATE`;
 const row=await tx.luxuryApplication.findFirst({where:{id,...(customerId?{customerId}:{})}});ensure(row,404,'NOT_FOUND','申请不存在');return row;
}
@Controller()
export class LuxuryController {
 constructor(@Inject(Db) private db:Db){}
 @Get('admin/luxury/readiness') implementationReadiness(@Req() request:any){return this.db.serial(async tx=>{await staffSession(tx,request,false);return luxuryImplementationReadiness(tx);});}
 @Get('public/luxury/packages') publicPackages(@Query() query:any){return this.packages(query);}
 @Get('public/luxury/packages/:id') publicPackage(@Param('id') id:string){return this.db.serial(async tx=>{const row=await tx.luxuryPackageVersion.findFirst({where:{id,status:'PUBLISHED'}});ensure(row,404,'NOT_FOUND','套餐未发布或不存在');return packageDto(tx,row);});}
 @Get('admin/luxury/packages') adminPackages(@Query() query:any,@Req() request:any){return this.packages(query,request);}
 private packages(query:any,request?:any){const input=listInput.parse(query);if(input.status)ensure(['DRAFT','PUBLISHED'].includes(input.status),400,'VALIDATION');return this.db.serial(async tx=>{
  if(request)await staffSession(tx,request,false);const where={...(!request?{status:'PUBLISHED'}:input.status?{status:input.status}:{})};
  const [rows,total]=await Promise.all([tx.luxuryPackageVersion.findMany({where,orderBy:[{createdAt:'desc'},{id:'desc'}],skip:(input.page-1)*input.pageSize,take:input.pageSize}),tx.luxuryPackageVersion.count({where})]);return{items:await Promise.all(rows.map(row=>packageDto(tx,row,!!request))),total,page:input.page,pageSize:input.pageSize};
 });}
 @Post('admin/luxury/packages') createPackage(@Body() body:any,@Req() request:any){const input=packageInput.parse(body);return this.db.serial(async tx=>{
  const actor=await staffSession(tx,request);await tx.$queryRaw`SELECT id FROM "AdminUser" WHERE id=${actor.id} FOR UPDATE`;
  return archiveCommand(tx,actor,'luxury-packages','CREATE',input,async()=>{
   const id=randomUUID(),row={...input,id,packageId:randomUUID(),version:1},product=await verifyPool(tx,row),snapshot=buildPackageSnapshot(row,product);
   const created=await tx.luxuryPackageVersion.create({data:{id,packageId:row.packageId,version:1,title:input.title,description:input.description,productVersionId:input.productVersionId,vehicleIds:input.vehicleIds,snapshot,createdBy:actor.id}});
   await audit(tx,actor.id,'CREATE','luxury',created.id,{productVersionId:input.productVersionId,vehicleIds:input.vehicleIds,snapshotHash:snapshot.snapshotHash});return packageDto(tx,created,true);
  });
 });}
 @Post('admin/luxury/packages/:id/publish') publish(@Param('id') id:string,@Body() body:any,@Req() request:any){const input=commandInput.parse(body);return this.db.serial(async tx=>{
  const actor=await staffSession(tx,request);await tx.$queryRaw`SELECT id FROM "LuxuryPackageVersion" WHERE id=${id} FOR UPDATE`;
  return archiveCommand(tx,actor,`luxury-package:${id}`,'PUBLISH',input,async()=>{
   const row=await tx.luxuryPackageVersion.findUnique({where:{id}});ensure(row,404,'NOT_FOUND','套餐不存在');ensure(row.revision===input.revision,409,'REVISION_CONFLICT','套餐版本已更新');ensure(row.status==='DRAFT',409,'STATE_CONFLICT','套餐已经发布');
   const product=await verifyPool(tx,row,true),snapshot=buildPackageSnapshot(row,product);ensure(canonicalHash(snapshot)===canonicalHash(row.snapshot),409,'LUXURY_PRODUCT_CHANGED','产品来源已改变，请新建套餐版本');
   const updated=await tx.luxuryPackageVersion.update({where:{id},data:{status:'PUBLISHED',revision:{increment:1},publishedBy:actor.id,publishedAt:new Date()}});await audit(tx,actor.id,'PUBLISH','luxury',id,{snapshotHash:snapshot.snapshotHash});return packageDto(tx,updated,true);
  });
 });}
 @Post('customer/luxury/applications') submit(@Body() body:any,@Req() request:any){const input=submitInput.parse(body);return this.db.serial(async tx=>{
  const customerId=await customerSession(tx,request);await tx.$queryRaw`SELECT id FROM "Customer" WHERE id=${customerId} FOR UPDATE`;
  return archiveCommand(tx,{id:customerId,role:'CUSTOMER'},'luxury-applications','SUBMIT',input,async()=>{
   const row=await tx.luxuryPackageVersion.findFirst({where:{id:input.packageVersionId,status:'PUBLISHED'}});ensure(row,409,'LUXURY_PACKAGE_UNAVAILABLE','套餐尚未发布');assertPackageSnapshot(row.snapshot);
   await tx.$queryRaw`SELECT id FROM "ProductVersion" WHERE id=${row.productVersionId} FOR UPDATE`;
   ensure((await packageAvailability(tx,row)).ready,409,packageUnavailable.code,packageUnavailable.message);
   ensure(input.preferredVehicleIds.every(id=>row.vehicleIds.includes(id)),400,'LUXURY_PREFERENCE_INVALID','偏好须来自本套餐车型示例');
   ensure(!await tx.luxuryApplication.count({where:{customerId,status:{in:active}}})&&!await hasActiveApplication(tx,customerId,'LUXURY_LEGACY'),409,'ACTIVE_APPLICATION','已有进行中的申请');
   await requireCurrentConsents(tx,customerId,['terms','privacy']);await acceptConsents(tx,customerId,input.consents,[luxuryApplicationType],'LUXURY_APPLICATION');
   const created=await tx.luxuryApplication.create({data:{customerId,packageVersionId:row.id,packageSnapshot:row.snapshot!,preferredVehicleIds:input.preferredVehicleIds,preferencesNonbindingAccepted:true,consents:input.consents}});
   await audit(tx,customerId,'SUBMIT','luxury',created.id,{packageVersionId:row.id,preferencesNonbindingAccepted:true},'CUSTOMER');return applicationDto(tx,created);
  });
 });}
 @Get('customer/luxury/applications') customerApplications(@Query() query:any,@Req() request:any){return this.applications(query,request,false);}
 @Get('admin/luxury/applications') adminApplications(@Query() query:any,@Req() request:any){return this.applications(query,request,true);}
 private applications(query:any,request:any,staff:boolean){const input=listInput.parse(query);if(input.status)ensure(!['DRAFT','PUBLISHED'].includes(input.status),400,'VALIDATION');return this.db.serial(async tx=>{
  const customerId=staff?(await staffSession(tx,request,false),undefined):await customerSession(tx,request),where={...(customerId?{customerId}:{}),...(input.status?{status:input.status}:{})};
  const [rows,total]=await Promise.all([tx.luxuryApplication.findMany({where,orderBy:[{createdAt:'desc'},{id:'desc'}],skip:(input.page-1)*input.pageSize,take:input.pageSize}),tx.luxuryApplication.count({where})]);return{items:await Promise.all(rows.map(row=>applicationDto(tx,row,staff))),total,page:input.page,pageSize:input.pageSize};
 });}
 @Get('customer/luxury/applications/:id') customerApplication(@Param('id') id:string,@Req() request:any){return this.detail(id,request,false);}
 @Get('admin/luxury/applications/:id') adminApplication(@Param('id') id:string,@Req() request:any){return this.detail(id,request,true);}
 private detail(id:string,request:any,staff:boolean){return this.db.serial(async tx=>{const customerId=staff?(await staffSession(tx,request,false),undefined):await customerSession(tx,request);const row=await tx.luxuryApplication.findFirst({where:{id,...(customerId?{customerId}:{})}});ensure(row,404,'NOT_FOUND','申请不存在');return applicationDto(tx,row,staff);});}
 @Post('customer/luxury/applications/:id/cancel') cancel(@Param('id') id:string,@Body() body:any,@Req() request:any){const input=cancelInput.parse(body);return this.db.serial(async tx=>{
  const customerId=await customerSession(tx,request),row=await lockApplication(tx,id,customerId);
  return archiveCommand(tx,{id:customerId,role:'CUSTOMER'},`luxury-application:${id}`,'CANCEL',input,async()=>{
   ensure(row.revision===input.revision,409,'REVISION_CONFLICT','申请版本已更新');ensure(active.includes(row.status)&&!row.applicationId,409,'STATE_CONFLICT','当前申请不可取消；已安排车辆请在实际订阅申请中办理');
   const updated=await tx.luxuryApplication.update({where:{id},data:{status:'CANCELLED',revision:{increment:1},note:input.reason}});await audit(tx,customerId,'CANCEL','luxury',id,{reason:input.reason},'CUSTOMER');return applicationDto(tx,updated);
  });
 });}
 @Post('admin/luxury/applications/:id/review') review(@Param('id') id:string,@Body() body:any,@Req() request:any){const input=reviewInput.parse(body);return this.db.serial(async tx=>{
  const actor=await staffSession(tx,request),row=await lockApplication(tx,id);
  return archiveCommand(tx,actor,`luxury-application:${id}`,'REVIEW',input,async()=>{
   ensure(row.revision===input.revision,409,'REVISION_CONFLICT','申请版本已更新');ensure(active.includes(row.status),409,'STATE_CONFLICT','申请当前不可审核');
   const updated=await tx.luxuryApplication.update({where:{id},data:{status:input.decision,revision:{increment:1},note:input.note}});await audit(tx,actor.id,'REVIEW','luxury',id,input);return applicationDto(tx,updated,true);
  });
 });}
 @Post('admin/luxury/applications/:id/confirm-first-vehicle') confirmFirstVehicle(@Param('id') id:string,@Body() body:any,@Req() request:any){const input=confirmVehicleInput.parse(body);return this.db.serial(async tx=>{
  const actor=await staffSession(tx,request),row=await lockApplication(tx,id);
  return archiveCommand(tx,actor,`luxury-application:${id}`,'CONFIRM_FIRST_VEHICLE',input,async()=>{
   ensure(row.revision===input.revision,409,'REVISION_CONFLICT','申请版本已更新');ensure(row.status==='IN_REVIEW'&&!row.applicationId,409,'STATE_CONFLICT','请先审核申请，首车仅可确认一次');
   const snapshot=assertPackageSnapshot(row.packageSnapshot);ensure(snapshot.vehicleIds.includes(input.vehicleId),409,'LUXURY_POOL_INVALID','实际首车必须在申请冻结车型池内');
   await tx.$queryRaw`SELECT id FROM "Customer" WHERE id=${row.customerId} FOR UPDATE`;
   ensure(!await hasActiveApplication(tx,row.customerId,'LUXURY_LEGACY'),409,'ACTIVE_APPLICATION','客户已有进行中的订阅申请');
   await tx.$queryRaw`SELECT id FROM "Vehicle" WHERE id=${input.vehicleId} FOR UPDATE`;
   const vehicle=await tx.vehicle.findUnique({where:{id:input.vehicleId}});ensure(vehicle&&vehicle.revision===input.vehicleRevision,409,'REVISION_CONFLICT','车辆资料版本已改变');
   ensure(!vehicle.virtualAcceptanceScopeId&&vehicle.status==='PUBLISHED'&&vehicle.catalogPublished&&!vehicle.reservedOrderId&&!vehicle.holdId,409,'VEHICLE_UNAVAILABLE','车辆当前不可安排');await requireVehicleUnrestricted(tx,vehicle.id,'ALLOCATION');
   const plan=await tx.subscriptionPlan.findFirst({where:{id:input.subscriptionPlanId,vehicleId:vehicle.id,productVersionId:snapshot.productVersionId,active:true}});ensure(plan,409,'PLAN_UNAVAILABLE','必须选择实际首车对应的已发布商品');
   await snapshotProduct(tx,plan.id);const product=await readProduct(tx,snapshot.productVersionId);ensure(canonicalHash(versionSnapshot(product))===snapshot.productHash,409,'LUXURY_PRODUCT_CHANGED','套餐产品版本来源已变化');
   ensure(await applicationCooperationEligible(tx,vehicle.id,snapshot.months),409,'VEHICLE_UNAVAILABLE',applicationUnavailableMessage);await requireRequestConsents(tx,row.customerId,row.consents);
   const profile=applicationProfile(await captureCustomerProfileSnapshot(tx,row.customerId,'APPLICATION_SUBMISSION'),null);
   const application=await tx.application.create({data:{businessKind:'LUXURY_LEGACY',originAppId:'wxc7275031f0e23983',customerId:row.customerId,vehicleId:vehicle.id,subscriptionPlanId:plan.id,status:'IN_REVIEW',profile,consents:row.consents!,idempotencyKey:`luxury:${row.id}`,requestHash:hash({luxuryApplicationId:row.id,vehicleId:vehicle.id,snapshotHash:snapshot.snapshotHash}),luxuryPackageSnapshot:snapshot}});
   await holdLuxuryFirstVehicle(tx,application);
   const updated=await tx.luxuryApplication.update({where:{id},data:{applicationId:application.id,status:'FIRST_VEHICLE_CONFIRMED',revision:{increment:1},assignedVehicleId:vehicle.id,assignedBy:actor.id,assignedAt:new Date()}});
   await audit(tx,actor.id,'CONFIRM_FIRST_VEHICLE','luxury',id,{applicationId:application.id,vehicleId:vehicle.id,snapshotHash:snapshot.snapshotHash});return applicationDto(tx,updated,true);
  });
 });}
}
