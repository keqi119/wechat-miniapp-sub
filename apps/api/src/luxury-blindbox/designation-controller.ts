import {runBillingCommand} from './billing-conflict';
import {reviewDesignationLate} from './designation-late';
import {requireCurrentStaff} from '../auth/staff-session';
import {requireCancellationRefundStaff} from '../billing/renewal-cancellation-refunds';
import {performanceInput} from './designation-performance';
import {cancellationInput,customerRequest,reviewInput} from './designation-cancellation-policy';
import {settlementFile} from './designation-settlement-source';
import {recordSettlement,readSettlements} from './designation-settlement';
import {Body,Controller,Get,Inject,Param,Post,Query,Req,Res} from '@nestjs/common';
import type {Prisma} from '@prisma/client';
import {drawRules} from './draw-release';
import {streamFile} from '../files/storage';
import {acknowledgeDesignation,documentedPolicy,fingerprintInput,readDesignationDisclosure,showDesignation} from './designation-disclosure';
import {Db} from '../common/db';
import {ensure} from '../common/errors';
import {lockOrder} from '../offline-documents/readiness';
import {customerScope,staffActor} from '../luxury-maincar/controller';
import {initialId,requireBlindBoxInitialEnabled} from './initial-input';
import {readDesignatedAvailability} from './designated-preview';
import {signingView} from './designation-documents';
import {checkoutInput} from './designation-checkout-policy';
import {startDesignationCheckout} from './designation-checkout';
import {registerSigning} from './designation-document-source';
import {offerInput,releaseInput} from './designation-offer-state';
import {holdDesignation,withdrawOffer} from './designation-offers';
import {cancelInput,customerOptions,decideDesignation,declineInput,designationInput,designationQuery,listDesignations,submitDesignation} from './designation-requests';

export async function designationOwner(tx:Prisma.TransactionClient,req:unknown,orderId:string){
 const actor=await customerScope(tx,req);
 const order=await tx.order.findFirst({where:{id:initialId.parse(orderId),customerId:actor.customerId,
  originAppId:actor.appId,businessKind:'LUXURY_BLIND_BOX'},select:{id:true,customerId:true,originAppId:true}});
 ensure(order&&order.id===orderId&&actor.customerId&&actor.appId&&order.customerId===actor.customerId&&order.originAppId===actor.appId,
  404,'NOT_FOUND','未找到本订单');
 return {customerId:actor.customerId,appId:actor.appId};
}

type SettlementPath={orderId:string;id:string;paymentId?:string};
type FileScope={orderId:string;id:string;offerId:string};
function offerScope({orderId,id,offerId}:FileScope){
 return {orderId:initialId.parse(orderId),designationId:initialId.parse(id),offerId:initialId.parse(offerId)};
}

@Controller()
export class BlindBoxDesignationController{
 constructor(@Inject(Db) private db:Db){}
 private async transferAccess(tx:Prisma.TransactionClient,req:unknown,raw:SettlementPath,write:boolean){
  const actor=await staffActor(tx,req,write);
  await requireCurrentStaff(tx,actor,'handovers',write);
  return {orderId:initialId.parse(raw.orderId),id:initialId.parse(raw.id),actorId:actor.id};
 }
 @Get('customer/luxury/blind-box/orders/:orderId/designations/:id/transfers')
 customerTransfers(@Param() raw:SettlementPath,@Req() req:unknown){
  return this.db.serial(async tx=>{
   const orderId=initialId.parse(raw.orderId);
   await designationOwner(tx,req,orderId);
   return (await import('./designation-transfer-service')).transferView(tx,orderId,initialId.parse(raw.id),false);
  });
 }
 @Get('admin/luxury/blind-box/orders/:orderId/designations/:id/transfers')
 staffTransfers(@Param() raw:SettlementPath,@Req() req:unknown){
  return this.db.serial(async tx=>{
   const {orderId,id}=await this.transferAccess(tx,req,raw,false);
   return (await import('./designation-transfer-service')).transferView(tx,orderId,id,true);
  });
 }
 @Post('admin/luxury/blind-box/orders/:orderId/designations/:id/return-allocation')
 prepareReturn(@Param() raw:SettlementPath,@Req() req:unknown,@Body() body:unknown){
  requireBlindBoxInitialEnabled();
  return this.db.serial(async tx=>{
   const {orderId,id,actorId}=await this.transferAccess(tx,req,raw,true);
   return (await import('./designation-recovery')).prepareRecovery(tx,orderId,id,actorId,body);
  });
 }
 @Post('admin/luxury/blind-box/orders/:orderId/designations/:id/transfers')
 registerTransfer(@Param() raw:SettlementPath,@Req() req:unknown,@Body() body:unknown){
  return this.db.serial(async tx=>{
   const {orderId,id,actorId}=await this.transferAccess(tx,req,raw,true);
   return (await import('./designation-transfer-service')).registerTransfer(tx,orderId,id,actorId,body);
  });
 }
 private async accessSettlement(tx:Prisma.TransactionClient,req:unknown,raw:SettlementPath,staff:boolean,write=false){
  const orderId=initialId.parse(raw.orderId),designationId=initialId.parse(raw.id);
  const actor=staff?(await staffActor(tx,req,write)).id:(await designationOwner(tx,req,orderId)).customerId;
  await lockOrder(tx,orderId);
  return {orderId,designationId,actor};
 }
 @Get('customer/luxury/blind-box/orders/:orderId/designations/:id/settlements')
 customerStatements(@Param() raw:SettlementPath,@Req() req:unknown){
  return this.db.serial(async tx=>{
   const {orderId,designationId}=await this.accessSettlement(tx,req,raw,false);
   return readSettlements(tx,orderId,designationId,false);
  });
 }
 @Get('customer/luxury/blind-box/orders/:orderId/designations/:id/settlements/:paymentId/evidence/:fileId')
 async customerStatementFile(@Param() raw:SettlementPath&{fileId:string},@Req() req:unknown,@Res() res:any){
  const file=await this.db.serial(async tx=>{
   const {orderId,designationId}=await this.accessSettlement(tx,req,raw,false);
   return settlementFile(tx,{orderId,designationId,paymentId:initialId.parse(raw.paymentId)},initialId.parse(raw.fileId));
  });
  res.setHeader('Cache-Control','private, no-store');
  return streamFile(file,res,{relativeToStorageRoot:true});
 }
 @Post('customer/luxury/blind-box/orders/:orderId/designations/:id/settlements/:paymentId/request')
 requestSettlement(@Param() raw:SettlementPath,@Req() req:unknown,@Body() input:unknown){
  return this.db.serial(async tx=>{
   const {orderId,designationId,actor}=await this.accessSettlement(tx,req,raw,false,true);
   return recordSettlement(tx,{orderId,designationId,paymentId:initialId.parse(raw.paymentId)},actor,
    {kind:'REQUEST',body:customerRequest.parse(input)},new Date());
  });
 }
 @Post('customer/luxury/blind-box/orders/:orderId/designations/:id/settlements/:paymentId/opinion')
 opinionSettlement(@Param() raw:SettlementPath,@Req() req:unknown,@Body() input:unknown){
  return this.db.serial(async tx=>{
   const {orderId,designationId,actor}=await this.accessSettlement(tx,req,raw,false,true);
   return recordSettlement(tx,{orderId,designationId,paymentId:initialId.parse(raw.paymentId)},actor,
    {kind:'OPINION',body:customerRequest.parse(input)},new Date());
  });
 }
 @Get('admin/luxury/blind-box/orders/:orderId/designations/:id/settlements')
 staffStatements(@Param() raw:SettlementPath,@Req() req:unknown){
  return this.db.serial(async tx=>{
   const {orderId,designationId}=await this.accessSettlement(tx,req,raw,true);
   return readSettlements(tx,orderId,designationId,true);
  });
 }
 @Get('admin/luxury/blind-box/orders/:orderId/designations/:id/settlements/:paymentId/evidence/:fileId')
 async staffStatementFile(@Param() raw:SettlementPath&{fileId:string},@Req() req:unknown,@Res() res:any){
  const file=await this.db.serial(async tx=>{
   const {orderId,designationId}=await this.accessSettlement(tx,req,raw,true);
   return settlementFile(tx,{orderId,designationId,paymentId:initialId.parse(raw.paymentId)},initialId.parse(raw.fileId));
  });
  res.setHeader('Cache-Control','private, no-store');
  return streamFile(file,res,{relativeToStorageRoot:true});
 }
 private late(raw:SettlementPath,req:unknown,input:unknown,confirm:boolean){
  const run=async(tx:Prisma.TransactionClient,race?:Prisma.PrismaClientKnownRequestError)=>{
   const {orderId,designationId,actor}=await this.accessSettlement(tx,req,raw,true,true);
   await requireCurrentStaff(tx,(req as {admin:Parameters<typeof requireCurrentStaff>[1]}).admin,'bills',true);
   return reviewDesignationLate(tx,{orderId,designationId,paymentId:initialId.parse(raw.paymentId)},actor,input,confirm,new Date(),race);
  };
  return confirm?runBillingCommand(this.db,'late',run):this.db.serial(run);
 }
 @Post('admin/luxury/blind-box/orders/:orderId/designations/:id/settlements/:paymentId/late-preview')
 previewLate(@Param() raw:SettlementPath,@Req() req:unknown,@Body() input:unknown){
  return this.late(raw,req,input,false);
 }
 @Post('admin/luxury/blind-box/orders/:orderId/designations/:id/settlements/:paymentId/late-confirm')
 confirmLate(@Param() raw:SettlementPath,@Req() req:unknown,@Body() input:unknown){
  return this.late(raw,req,input,true);
 }
 @Post('admin/luxury/blind-box/orders/:orderId/designations/:id/settlements/:paymentId/assessment')
 assessmentSettlement(@Param() raw:SettlementPath,@Req() req:unknown,@Body() input:unknown){
  return this.db.serial(async tx=>{
   const {orderId,designationId,actor}=await this.accessSettlement(tx,req,raw,true,true);
   return recordSettlement(tx,{orderId,designationId,paymentId:initialId.parse(raw.paymentId)},actor,
    {kind:'ASSESS',body:cancellationInput.or(performanceInput).parse(input)},new Date());
  });
 }
 @Post('admin/luxury/blind-box/orders/:orderId/designations/:id/settlements/:paymentId/review')
 reviewSettlement(@Param() raw:SettlementPath,@Req() req:unknown,@Body() input:unknown){
  return this.db.serial(async tx=>{
   const {orderId,designationId,actor}=await this.accessSettlement(tx,req,raw,true,true);
   await requireCancellationRefundStaff(tx,(req as {admin:unknown}).admin);
   return recordSettlement(tx,{orderId,designationId,paymentId:initialId.parse(raw.paymentId)},actor,
    {kind:'REVIEW',body:reviewInput.parse(input)},new Date());
  });
 }
 @Get('customer/luxury/blind-box/designation-orders')
 orders(@Req() req:unknown){
  return this.db.serial(async tx=>{
   const {customerId,appId}=await customerScope(tx,req);
   ensure(customerId&&appId,401,'SESSION_EXPIRED','请重新登录');
   const rows=await tx.luxuryBlindBoxCustody.findMany({where:{customerId,
    OR:[{returnedAt:null,assignment:{status:'ACTIVE',endAt:null}},
     {returnKind:'EXCHANGE_RETURN',designations:{some:{customerId,appId,status:{in:['CONFIRMED','CLOSED']}}}}],
    allocation:{customerId,appId,ruleVersionId:{in:[...drawRules]},status:'CONFIRMED'},
    assignment:{customerId,order:{customerId,originAppId:appId,businessKind:'LUXURY_BLIND_BOX',status:'ACTIVE'}}},
    select:{orderId:true,assignmentId:true,returnKind:true,reservation:{select:{packageSnapshot:true}},
     assignment:{select:{vehicle:{select:{brand:true,model:true,year:true}},order:{select:{currentAssignmentId:true}}}}},
    orderBy:[{deliveredAt:'desc'},{id:'desc'}]});
   const seen=new Set<string>();
   return {items:rows.flatMap(row=>{
    const {vehicle,order}=row.assignment;
    const snapshot=row.reservation.packageSnapshot as {designatedScope?:unknown[]};
    if(seen.has(row.orderId)||row.returnKind!=='EXCHANGE_RETURN'&&row.assignmentId!==order.currentAssignmentId||
     !snapshot?.designatedScope?.length)return [];
    seen.add(row.orderId);
    return [{orderId:row.orderId,model:[vehicle.brand,vehicle.model,vehicle.year&&vehicle.year+' 款'].filter(Boolean).join(' ')}];
   })};
  });
 }
 @Get('customer/luxury/blind-box/orders/:orderId/designations')
 list(@Param('orderId') orderId:string,@Req() req:unknown){
  return this.db.serial(async tx=>{
   await designationOwner(tx,req,orderId);
   return listDesignations(tx,orderId,new Date());
  });
 }
 @Get('customer/luxury/blind-box/orders/:orderId/designations/options')
 options(@Param('orderId') orderId:string,@Query() raw:unknown,@Req() req:unknown){
  return this.db.serial(async tx=>{
   await designationOwner(tx,req,orderId);
   const input=designationQuery.parse(raw),now=new Date(),state=await listDesignations(tx,orderId,now);
   ensure(state.current?.custodyId===input.custodyId,409,'BLIND_BOX_DESIGNATION_BLOCKED',state.message||'当前车辆已变化，请刷新');
   ensure(input.startsAt>now,409,'BLIND_BOX_DESIGNATED_WINDOW','请选择未来的换出时间');
   return customerOptions(await readDesignatedAvailability(tx,orderId,input.custodyId,input,now));
  });
 }
 @Post('customer/luxury/blind-box/orders/:orderId/designations')
 async request(@Param('orderId') orderId:string,@Body() raw:unknown,@Req() req:unknown){
  requireBlindBoxInitialEnabled();
  return this.db.serial(async tx=>{
   const actor=await designationOwner(tx,req,orderId);
   await lockOrder(tx,orderId);
   return submitDesignation(tx,orderId,actor,designationInput.parse(raw),new Date());
  });
 }
 @Post('customer/luxury/blind-box/orders/:orderId/designations/:id/cancel')
 cancel(@Param('orderId') orderId:string,@Param('id') id:string,@Body() raw:unknown,@Req() req:unknown){
  return this.db.serial(async tx=>{
   const actor=await designationOwner(tx,req,orderId);
   await lockOrder(tx,orderId);
   return decideDesignation(tx,orderId,initialId.parse(id),{action:'CANCELLED',actor,...cancelInput.parse(raw)},new Date());
  });
 }
 @Post('customer/luxury/blind-box/orders/:orderId/designations/:id/offers/:offerId/checkout')
 checkout(@Param() raw:FileScope,@Body() body:unknown,@Req() req:unknown){
  return startDesignationCheckout(this.db,async tx=>{
   const scope=offerScope(raw),actor=await designationOwner(tx,req,scope.orderId);
   await lockOrder(tx,scope.orderId);
   return {scope,actor,cmd:checkoutInput.parse(body)};
  });
 }
 @Get('customer/luxury/blind-box/orders/:orderId/designations/:id/offers/:offerId/disclosure')
 disclosure(@Param() raw:FileScope,@Req() req:unknown){
  return this.db.serial(async tx=>{
   const scope=offerScope(raw),actor=await designationOwner(tx,req,scope.orderId);
   await lockOrder(tx,scope.orderId);
   return showDesignation(tx,scope,actor);
  });
 }
 @Get('customer/luxury/blind-box/orders/:orderId/designations/:id/offers/:offerId/disclosure/files/:fileId')
 async file(@Param() raw:FileScope&{fileId:string},@Query('fingerprint') fingerprint:string,@Req() req:unknown,@Res() res:any){
  const file=await this.db.serial(async tx=>{
   const scope=offerScope(raw),actor=await designationOwner(tx,req,scope.orderId);
   const disclosure=await readDesignationDisclosure(tx,scope,actor,new Date());
   const ref=documentedPolicy(disclosure,fingerprintInput.parse(fingerprint),initialId.parse(raw.fileId));
   const stored=await tx.storedFile.findFirst({where:{id:ref.id,sha256:ref.sha256,purpose:'insurance'}});
   ensure(stored,404,'NOT_FOUND','文件已变更，请重新核对');
   return stored;
  });
  res.setHeader('Cache-Control','private, no-store');
  return streamFile(file,res,{relativeToStorageRoot:true});
 }
 @Post('customer/luxury/blind-box/orders/:orderId/designations/:id/offers/:offerId/disclosure/receipt')
 receipt(@Param() raw:FileScope,@Body() input:unknown,@Req() req:unknown){
  requireBlindBoxInitialEnabled();
  return this.db.serial(async tx=>{
   const scope=offerScope(raw),actor=await designationOwner(tx,req,scope.orderId);
   await lockOrder(tx,scope.orderId);
   return acknowledgeDesignation(tx,scope,actor,input);
  });
 }
 @Get('admin/luxury/blind-box/orders/:orderId/designations/:id/offers/:offerId/disclosure')
 staffDisclosure(@Param() raw:FileScope,@Req() req:unknown){
  return this.db.serial(async tx=>{
   await staffActor(tx,req,false);
   return showDesignation(tx,offerScope(raw),null);
  });
 }
 @Get('customer/luxury/blind-box/orders/:orderId/designations/:id/offers/:offerId/signing')
 signing(@Param() raw:FileScope,@Req() req:unknown){
  return this.db.serial(async tx=>{
   const scope=offerScope(raw),actor=await designationOwner(tx,req,scope.orderId);
   return signingView(tx,scope,actor,new Date());
  });
 }
 @Get('admin/luxury/blind-box/orders/:orderId/designations/:id/offers/:offerId/signing')
 staffSigning(@Param() raw:FileScope,@Req() req:unknown){
  return this.db.serial(async tx=>{
   await staffActor(tx,req,false);
   return signingView(tx,offerScope(raw),null,new Date());
  });
 }
 @Post('admin/luxury/blind-box/orders/:orderId/designations/:id/offers/:offerId/signing')
 prepareSigning(@Param() raw:FileScope,@Req() req:unknown,@Body() input:unknown){
  requireBlindBoxInitialEnabled();
  return this.db.serial(async tx=>{
   const staff=await staffActor(tx,req,true),scope=offerScope(raw);
   await lockOrder(tx,scope.orderId);
   return registerSigning(tx,scope,staff,input);
  });
 }
 @Get('admin/luxury/blind-box/orders/:orderId/designations')
 staffList(@Param('orderId') orderId:string,@Req() req:unknown){
  return this.db.serial(async tx=>{
   await staffActor(tx,req,false);
   return listDesignations(tx,initialId.parse(orderId),new Date());
  });
 }
 @Post('admin/luxury/blind-box/orders/:orderId/designations/:id/offer')
 hold(@Param('orderId') orderId:string,@Param('id') id:string,@Body() raw:unknown,@Req() req:unknown){
  requireBlindBoxInitialEnabled();
  return this.db.serial(async tx=>{
   const staff=await staffActor(tx,req,true);
   await lockOrder(tx,initialId.parse(orderId));
   return holdDesignation(tx,orderId,initialId.parse(id),staff.id,offerInput.parse(raw),new Date());
  });
 }
 @Post('admin/luxury/blind-box/orders/:orderId/designations/:id/offers/:offerId/release')
 release(@Param('orderId') orderId:string,@Param('id') id:string,@Param('offerId') offerId:string,@Body() raw:unknown,@Req() req:unknown){
  return this.db.serial(async tx=>{
   const staff=await staffActor(tx,req,true);
   await lockOrder(tx,initialId.parse(orderId));
   return withdrawOffer(tx,orderId,initialId.parse(id),initialId.parse(offerId),staff.id,releaseInput.parse(raw),new Date());
  });
 }
 @Post('admin/luxury/blind-box/orders/:orderId/designations/:id/decline')
 decline(@Param('orderId') orderId:string,@Param('id') id:string,@Body() raw:unknown,@Req() req:unknown){
  return this.db.serial(async tx=>{
   const staff=await staffActor(tx,req,true);
   await lockOrder(tx,initialId.parse(orderId));
   return decideDesignation(tx,orderId,initialId.parse(id),{action:'DECLINED',staffId:staff.id,...declineInput.parse(raw)},new Date());
  });
 }
}
