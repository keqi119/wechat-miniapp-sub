import {readDrawClosure,finalizeDrawOrder} from '../luxury-blindbox/maturity-closure';
import {readMaturity,changeMaturity,maturityFile} from '../luxury-blindbox/maturity-service';
import {readCustomerClaims,proposeCustomerClaim,commandCustomerClaim,claimEvidenceFile} from './customer-claims';
import {readRecoveries,proposeRecovery,reviewAndCompleteRecovery} from './recovery';
import {respondOrResolveSubscriptionSettlement} from './finance-settlement';
import {Body,Controller,Get,Inject,Param,Post,Req,Res} from '@nestjs/common';
import {z} from 'zod';
import {Db} from '../common/db';
import {ensure} from '../common/errors';
import {requireCurrentStaff} from '../auth/staff-session';
import {customerScope} from '../luxury-maincar/controller';
import {requireOrderScope} from '../business-scope/repository';
import {previewSubscriptionSettlement,readSubscriptionFinance,proposeSubscriptionSettlement,reviewSubscriptionSettlement,confirmSubscriptionSettlement,executeSubscriptionSettlement} from './finance-settlement';
import {readEarlyReturnFinance,proposeEarlyReturnFinance,commandEarlyReturnFinance,earlyReturnEvidenceFile} from '../luxury-scenarios/early-return-finance';
import {streamFile} from '../files/storage';
import {recheckSegmentResponsibilities} from '../luxury-scenarios/finance-exit';
import {lockOrder} from '../offline-documents/readiness';
import {archiveCommand} from '../offline-documents/command';
import {finalizeSubscriptionOrder} from './finance-finalize';
import {recheckOrdinaryResponsibilities} from './responsibility';
async function staff(tx:any,req:any,write=false){
 const actor=await requireCurrentStaff(tx,req.admin,'luxury-settlements',write),session=req.session?.id&&await tx.adminSession.findUnique({where:{id:req.session.id}});
 ensure(session?.adminId===actor.id&&session.authVersion===actor.authVersion&&session.expiresAt>new Date(),401,'SESSION_EXPIRED');
 ensure((write?['ADMIN','FINANCE']:['ADMIN','FINANCE','OPERATIONS']).includes(actor.role),403,'FORBIDDEN');return actor;
}
async function customer(tx:any,req:any,orderId:string){const s=await customerScope(tx,req);await requireOrderScope(tx,s,orderId);return{id:s.customerId,role:'CUSTOMER'};}
async function claimProposer(tx:any,req:any){const actor=await requireCurrentStaff(tx,req.admin,req.admin?.role==='OPERATIONS'?'luxury':'luxury-settlements',true),session=req.session?.id&&await tx.adminSession.findUnique({where:{id:req.session.id}});ensure(session?.adminId===actor.id&&session.authVersion===actor.authVersion&&session.expiresAt>new Date(),401,'SESSION_EXPIRED');ensure(['ADMIN','OPERATIONS','FINANCE'].includes(actor.role),403,'FORBIDDEN');return actor;}
async function recoveryStaff(tx:any,req:any){const actor=await requireCurrentStaff(tx,req.admin,'handovers',true),session=req.session?.id&&await tx.adminSession.findUnique({where:{id:req.session.id}});ensure(session?.adminId===actor.id&&session.authVersion===actor.authVersion&&session.expiresAt>new Date(),401,'SESSION_EXPIRED');ensure(['ADMIN','OPERATIONS'].includes(actor.role),403,'FORBIDDEN');return actor;}
@Controller()
export class LuxurySubscriptionFinanceController{
 constructor(@Inject(Db)private db:Db){}

 @Get('admin/luxury/blind-box/orders/:orderId/maturity')
 maturityRead(@Param('orderId')id:string,@Req()req:any){
  return this.db.serial(async tx=>readMaturity(tx,id,{staff:await staff(tx,req)}));
 }
 @Get('admin/luxury/blind-box/orders/:orderId/maturity/closure')
 readDrawClosure(@Param('orderId')id:string,@Req()req:any){
  return this.db.serial(async tx=>readDrawClosure(tx,id,await staff(tx,req)));
 }
 @Post('admin/luxury/blind-box/orders/:orderId/maturity/closure')
 closeDrawOrder(@Param('orderId')id:string,@Req()req:any,@Body()body:unknown){
  return this.db.serial(async tx=>finalizeDrawOrder(tx,id,await staff(tx,req,true),body));
 }
 @Get('admin/luxury/blind-box/orders/:orderId/maturity/files/:fileId')
 async maturityEvidence(@Param('orderId')id:string,@Param('fileId')fileId:string,@Req()req:any,@Res()res:any){
  return streamFile(await this.db.serial(async tx=>maturityFile(tx,id,fileId,await staff(tx,req))),res);
 }
 @Post('admin/luxury/blind-box/orders/:orderId/maturity')
 manageMaturity(@Param('orderId')id:string,@Req()req:any,@Body()body:unknown){
  return this.db.serial(async tx=>changeMaturity(tx,id,{staff:await staff(tx,req,true)},body));
 }
 @Get('customer/luxury/blind-box/orders/:orderId/maturity')
 customerMaturity(@Param('orderId')id:string,@Req()req:any){
  return this.db.serial(async tx=>readMaturity(tx,id,{customer:await customerScope(tx,req)},req.query?.posting==='1'));
 }
 @Post('customer/luxury/blind-box/orders/:orderId/maturity')
 respondMaturity(@Param('orderId')id:string,@Req()req:any,@Body()body:unknown){
  return this.db.serial(async tx=>changeMaturity(tx,id,{customer:await customerScope(tx,req)},body));
 }

 @Get('admin/luxury/subscriptions/:orderId/customer-charges') claims(@Param('orderId')o:string,@Req()r:any){return this.db.serial(async tx=>readCustomerClaims(tx,o,await staff(tx,r)));}
 @Get('customer/luxury/subscriptions/:orderId/customer-charges') customerClaims(@Param('orderId')o:string,@Req()r:any){return this.db.serial(async tx=>readCustomerClaims(tx,o,await customer(tx,r,o)));}
 @Post('admin/luxury/subscriptions/:orderId/customer-charges') proposeClaim(@Param('orderId')o:string,@Body()body:any,@Req()r:any){return this.db.serial(async tx=>proposeCustomerClaim(tx,o,await claimProposer(tx,r),body));}
 @Post('admin/luxury/subscriptions/:orderId/customer-charges/:id/:action') claimCommand(@Param('orderId')o:string,@Param('id')id:string,@Param('action')action:string,@Body()body:any,@Req()r:any){return this.db.serial(async tx=>{const actor=await staff(tx,r,true),a=z.enum(['review','resolve','resolve-review','execute']).parse(action);return commandCustomerClaim(tx,o,id,actor,{'review':'REVIEW','resolve':'RESOLVE','resolve-review':'RESOLVE_REVIEW','execute':'EXECUTE'}[a] as any,body);});}
 @Post('customer/luxury/subscriptions/:orderId/customer-charges/:id/respond') claimRespond(@Param('orderId')o:string,@Param('id')id:string,@Body()body:any,@Req()r:any){return this.db.serial(async tx=>commandCustomerClaim(tx,o,id,await customer(tx,r,o),'RESPOND',body));}
 @Get('admin/luxury/subscriptions/:orderId/customer-charges/:id/files/:fileId') async claimAdminFile(@Param('orderId')o:string,@Param('id')id:string,@Param('fileId')f:string,@Req()r:any,@Res()res:any){return streamFile(await this.db.serial(async tx=>claimEvidenceFile(tx,o,id,f,await staff(tx,r))),res);}
 @Get('customer/luxury/subscriptions/:orderId/customer-charges/:id/files/:fileId') async claimCustomerFile(@Param('orderId')o:string,@Param('id')id:string,@Param('fileId')f:string,@Req()r:any,@Res()res:any){return streamFile(await this.db.serial(async tx=>claimEvidenceFile(tx,o,id,f,await customer(tx,r,o))),res);}
 @Get('admin/luxury/subscriptions/:orderId/recoveries') recoveries(@Param('orderId')o:string,@Req()r:any){return this.db.serial(async tx=>readRecoveries(tx,o,await staff(tx,r)));}
 @Get('customer/luxury/subscriptions/:orderId/recoveries') customerRecoveries(@Param('orderId')o:string,@Req()r:any){return this.db.serial(async tx=>readRecoveries(tx,o,await customer(tx,r,o)));}
 @Post('admin/luxury/subscriptions/:orderId/recoveries') recovery(@Param('orderId')o:string,@Body()body:any,@Req()r:any){return this.db.serial(async tx=>proposeRecovery(tx,o,await recoveryStaff(tx,r),body));}
 @Post('admin/luxury/subscriptions/:orderId/recoveries/:id/complete') completeRecovery(@Param('orderId')o:string,@Param('id')id:string,@Body()body:any,@Req()r:any){return this.db.serial(async tx=>reviewAndCompleteRecovery(tx,o,id,await recoveryStaff(tx,r),body));}
 @Post('customer/luxury/subscriptions/:orderId/settlements/:id/respond') settlementRespond(@Param('orderId')o:string,@Param('id')id:string,@Body()body:any,@Req()r:any){return this.db.serial(async tx=>respondOrResolveSubscriptionSettlement(tx,o,id,await customer(tx,r,o),'RESPOND',body));}
 @Post('admin/luxury/subscriptions/:orderId/settlements/:id/resolve') settlementResolve(@Param('orderId')o:string,@Param('id')id:string,@Body()body:any,@Req()r:any){return this.db.serial(async tx=>respondOrResolveSubscriptionSettlement(tx,o,id,await staff(tx,r,true),'RESOLVE',body));}
 @Post('admin/luxury/subscriptions/:orderId/settlements/:id/resolve-review') settlementResolveReview(@Param('orderId')o:string,@Param('id')id:string,@Body()body:any,@Req()r:any){return this.db.serial(async tx=>respondOrResolveSubscriptionSettlement(tx,o,id,await staff(tx,r,true),'RESOLVE_REVIEW',body));}

 @Get('admin/luxury/subscriptions/:orderId/scenes/:bookingId/early-return-finance/evidence/:fileId') async earlyAdminEvidence(@Param('orderId')o:string,@Param('bookingId')b:string,@Param('fileId')f:string,@Req()r:any,@Res()res:any){return streamFile(await this.db.serial(async tx=>earlyReturnEvidenceFile(tx,o,b,f,await staff(tx,r))),res);}
 @Get('customer/luxury/subscriptions/:orderId/scenes/:bookingId/early-return-finance/evidence/:fileId') async earlyCustomerEvidence(@Param('orderId')o:string,@Param('bookingId')b:string,@Param('fileId')f:string,@Req()r:any,@Res()res:any){return streamFile(await this.db.serial(async tx=>earlyReturnEvidenceFile(tx,o,b,f,await customer(tx,r,o))),res);}
 @Post('admin/luxury/subscriptions/:orderId/finance/recheck') recheck(@Param('orderId')o:string,@Body()body:any,@Req()r:any){return this.db.serial(async tx=>{const actor=await staff(tx,r,true),i=z.object({revision:z.number().int().nonnegative(),idempotencyKey:z.string().min(8).max(128)}).strict().parse(body);await lockOrder(tx,o);return archiveCommand(tx,actor,'subscription-finance:'+o,'RECHECK',i,async()=>{const s=await tx.luxurySubscription.findUnique({where:{orderId:o}});ensure(s?.revision===i.revision,409,'REVISION_CONFLICT');await recheckSegmentResponsibilities(tx,o,actor.id);await recheckOrdinaryResponsibilities(tx,o,actor.id);await finalizeSubscriptionOrder(tx,o,actor.id);return readSubscriptionFinance(tx,o,actor);});});}
 @Get('admin/luxury/subscriptions/:orderId/scenes/:bookingId/early-return-finance') earlyAdmin(@Param('orderId')o:string,@Param('bookingId')b:string,@Req()r:any){return this.db.serial(async tx=>readEarlyReturnFinance(tx,o,b,await staff(tx,r)));}
 @Get('customer/luxury/subscriptions/:orderId/scenes/:bookingId/early-return-finance') earlyCustomer(@Param('orderId')o:string,@Param('bookingId')b:string,@Req()r:any){return this.db.serial(async tx=>readEarlyReturnFinance(tx,o,b,await customer(tx,r,o)));}
 @Post('admin/luxury/subscriptions/:orderId/scenes/:bookingId/early-return-finance/propose') earlyPropose(@Param('orderId')o:string,@Param('bookingId')b:string,@Body()body:any,@Req()r:any){return this.db.serial(async tx=>proposeEarlyReturnFinance(tx,o,b,await staff(tx,r,true),body));}
 @Post('admin/luxury/subscriptions/:orderId/scenes/:bookingId/early-return-finance/review') earlyReview(@Param('orderId')o:string,@Param('bookingId')b:string,@Body()body:any,@Req()r:any){return this.db.serial(async tx=>commandEarlyReturnFinance(tx,o,b,await staff(tx,r,true),'REVIEW',body));}
 @Post('customer/luxury/subscriptions/:orderId/scenes/:bookingId/early-return-finance/confirm') earlyConfirm(@Param('orderId')o:string,@Param('bookingId')b:string,@Body()body:any,@Req()r:any){return this.db.serial(async tx=>commandEarlyReturnFinance(tx,o,b,await customer(tx,r,o),'CONFIRM',body));}
 @Post('admin/luxury/subscriptions/:orderId/scenes/:bookingId/early-return-finance/execute') earlyExecute(@Param('orderId')o:string,@Param('bookingId')b:string,@Body()body:any,@Req()r:any){return this.db.serial(async tx=>commandEarlyReturnFinance(tx,o,b,await staff(tx,r,true),'EXECUTE',body));}
 @Get('admin/luxury/subscriptions/:orderId/finance') adminRead(@Param('orderId')orderId:string,@Req()r:any){return this.db.serial(async tx=>readSubscriptionFinance(tx,orderId,await staff(tx,r)));}
 @Get('customer/luxury/subscriptions/:orderId/finance') read(@Param('orderId')orderId:string,@Req()r:any){return this.db.serial(async tx=>readSubscriptionFinance(tx,orderId,await customer(tx,r,orderId)));}
 @Post('admin/luxury/subscriptions/:orderId/settlement-preview') preview(@Param('orderId')orderId:string,@Body()body:any,@Req()r:any){return this.db.serial(async tx=>{await staff(tx,r);const i=z.object({kind:z.enum(['MATURITY','VOLUNTARY_TERMINATION','PROVIDER_TERMINATION','MINIMUM_FULFILLED','CUSTOMER_BREACH'])}).strict().parse(body);const {source,...view}=await previewSubscriptionSettlement(tx,orderId,i.kind);return view;});}
 @Post('admin/luxury/subscriptions/:orderId/settlements') propose(@Param('orderId')orderId:string,@Body()body:any,@Req()r:any){return this.db.serial(async tx=>proposeSubscriptionSettlement(tx,orderId,await staff(tx,r,true),body));}
 @Post('admin/luxury/subscriptions/:orderId/settlements/:id/review') review(@Param('orderId')orderId:string,@Param('id')id:string,@Body()body:any,@Req()r:any){return this.db.serial(async tx=>reviewSubscriptionSettlement(tx,orderId,id,await staff(tx,r,true),body));}
 @Post('customer/luxury/subscriptions/:orderId/settlements/:id/confirm') confirm(@Param('orderId')orderId:string,@Param('id')id:string,@Body()body:any,@Req()r:any){return this.db.serial(async tx=>confirmSubscriptionSettlement(tx,orderId,id,await customer(tx,r,orderId),body));}
 @Post('admin/luxury/subscriptions/:orderId/settlements/:id/execute') execute(@Param('orderId')orderId:string,@Param('id')id:string,@Body()body:any,@Req()r:any){return this.db.serial(async tx=>executeSubscriptionSettlement(tx,orderId,id,await staff(tx,r,true),body));}
}
