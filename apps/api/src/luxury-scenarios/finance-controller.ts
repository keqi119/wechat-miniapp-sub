import {isSegmentedMainCar} from '../luxury-maincar/segmented-policy';
import {HttpException,Body,Controller,Inject,Param,Post,Req,Get,Query} from '@nestjs/common';
import {z} from 'zod';
import {luxuryAppId} from '../business-scope/policy';
import {Db} from '../common/db';
import {ensure} from '../common/errors';
import {assertIndependentStaffReview} from '../partners/capabilities';
import {requireElectronicCustomerIdentity} from '../electronic-documents/identities';
import {requireCurrentStaff} from '../auth/staff-session';
import {recordScenarioTermination} from './termination-exit';
import {staffActor,customerScope} from '../luxury-maincar/controller';
import {executeLuxurySettlement} from './settlement';
import {executeUnperformed,unperformedAction} from './finance-exit';
import {lockCase} from './exception-views';
import {refundObligationPerformance} from '../billing/refund-obligations';
import {settlementDeadline} from './deadlines';
import {canonicalHash} from '../customers/types';
import {bindPayoutAccount,recordCompensationPayout} from './payouts';
async function staff(tx:any,req:any,write=true){
 ensure(req.admin&&req.session?.id,401,'SESSION_EXPIRED');
 const actor=await requireCurrentStaff(tx,req.admin,'luxury-settlements',write);
 const session=await tx.adminSession.findUnique({where:{id:req.session.id}});
 ensure(session?.adminId===actor.id&&session.authVersion===actor.authVersion&&session.expiresAt>new Date(),401,'SESSION_EXPIRED');return actor;
}
@Controller()
export class LuxuryFinanceController{
 constructor(@Inject(Db) private db:Db){}
 private async view(tx:any,id:string,scope?:any,actor?:any){
  const row=await tx.luxurySettlement.findFirst({where:{id,...(scope?{customerId:scope.customerId}:{})}});
  ensure(row&&(!scope||row.reviewedAt),404,'NOT_FOUND');const ctx=await lockCase(tx,row.caseId,scope);
  const rows=await tx.compensationPayout.findMany({where:{orderId:row.orderId,customerId:row.customerId,line:{settlementId:id}},orderBy:{id:'asc'}});
  const posted=await tx.luxurySettlementLine.findMany({where:{settlementId:id},include:{adjustments:true,credits:{include:{releases:true}},creditReleases:true,payoutCancellations:true},orderBy:{id:'asc'}});
  const obligations=await tx.refundObligation.findMany({where:{sourceKind:'LUXURY_REDUCTION',sourceId:{in:posted.map((l:any)=>l.id)}}});
  const refunds=await Promise.all(obligations.map(async(o:any)=>{const v=await refundObligationPerformance(tx,o);return {id:o.id,lineId:o.sourceId,billId:v.billId,amount:o.amount,completedAmount:v.completedAmount,remainingAmount:v.remainingAmount,status:v.status,dueAt:v.dueAt,requiresRefundSourceReview:v.requiresRefundSourceReview};}));
  const lines=posted.map((l:any)=>({id:l.id,key:l.lineKey,kind:l.kind,direction:l.direction,amount:l.amount,chargeBillId:l.chargeBillId,adjustments:l.adjustments.map((a:any)=>({id:a.id,billId:a.billId,amount:a.amount,direction:a.direction})),credits:l.credits.map((c:any)=>({id:c.id,billId:c.billId,amount:c.amount,releasedAmount:c.releases.reduce((n:number,r:any)=>n+r.amount,0)})),releasedCredits:l.creditReleases.map((r:any)=>({id:r.id,creditId:r.creditId,amount:r.amount})),cancelledPayouts:l.payoutCancellations.map((p:any)=>({payoutId:p.payoutId,amount:p.amount}))}));
  let identityReady=true;
  try{await requireElectronicCustomerIdentity(tx,row.customerId);}catch(e){if(!(e instanceof HttpException))throw e;identityReady=false;}
  const canFinance=actor&&['ADMIN','FINANCE'].includes(actor.role)&&actor.staffPersonId;
  const payoutActions=new Map<string,{availableActions:string[];blockers:string[]}>();
  for(const p of rows){
   const availableActions:string[]=[],blockers:string[]=[];
   if(p.status==='CONFIRMED'||p.status==='CANCELLED'){payoutActions.set(p.id,{availableActions,blockers});continue;}
   if(!identityReady)blockers.push('ELECTRONIC_IDENTITY_REQUIRED');
   if(!p.recipientHash)blockers.push('PAYOUT_ACCOUNT_REQUIRED');
   if(scope&&identityReady&&p.status==='RESERVED'&&!p.receiptKey)availableActions.push('bindAccount');
   if(canFinance&&identityReady&&p.recipientHash){
    if(['RESERVED','UNKNOWN','FAILED'].includes(p.status))availableActions.push('record','trace');
    if(p.status==='UNKNOWN')blockers.push('PAYOUT_ORIGINAL_RESULT_REQUIRED');
    if(p.status==='RECORDED'||p.status==='UNKNOWN'&&p.receiptJson?.outcome==='FAILED'){
     try{await assertIndependentStaffReview(tx,actor.id,[...(p.status==='RECORDED'?[p.createdBy]:[]),p.recordedBy,p.receiptJson.uploadedBy],'INDEPENDENT_FINANCE_REQUIRED');availableActions.push(p.status==='RECORDED'?'confirm':'verifyFailure');}
     catch(e){if(!(e instanceof HttpException))throw e;blockers.push('INDEPENDENT_FINANCE_REQUIRED');}
    }
   }
   payoutActions.set(p.id,{availableActions,blockers});
  }
  const availableActions=canFinance&&row.status==='CUSTOMER_CONFIRMED'?['execute']:[];
  const blockers=row.status==='PROPOSED'||row.status==='REVIEWED'?['SETTLEMENT_CONFIRMATION_REQUIRED']:[];
  let unperformedCommand=null;
  if(canFinance){
   try{unperformedCommand=await unperformedAction(tx,ctx,row);if(unperformedCommand)availableActions.push('unperformed');}
   catch(e){if(!(e instanceof HttpException))throw e;blockers.push((e.getResponse() as any).error.code);}
  }
  return {settlementId:id,...(scope?{}:{orderId:row.orderId}),availableActions,unperformedCommand,blockers,lines,refunds,revision:row.revision,status:row.status,sourceHash:row.sourceHash,deadline:settlementDeadline(row.confirmedAt,isSegmentedMainCar(ctx.order)?7:3),payouts:rows.map((r:any)=>({...payoutActions.get(r.id),id:r.id,amount:r.amount-r.cancelledAmount,originalAmount:r.amount,cancelledAmount:r.cancelledAmount,status:r.status,revision:r.revision,paidAt:r.paidAt,maskedAccount:r.recipientJson?.maskedNumber??null,...(scope?{}:{recipientHash:r.recipientHash,receiptFileHash:r.receiptJson?.fileHash??null,receiptFileId:r.evidenceFileId??null,receiptFilePath:r.evidenceFileId?'/api/admin/files/'+r.evidenceFileId:null,receiptHash:r.receiptJson?canonicalHash(r.receiptJson):null})}))};
 }
 @Get('admin/luxury/fulfillment-cases')
 queue(@Req() req:any,@Query() query:unknown){
  const {page,pageSize,orderId}=z.object({page:z.coerce.number().int().min(1).max(1000000).default(1),pageSize:z.coerce.number().int().min(1).max(100).default(20),orderId:z.string().trim().min(1).max(200).optional()}).strict().parse(query);
  return this.db.serial(async tx=>{
   await staff(tx,req,false);
   const where={...(orderId?{orderId}:{}),booking:{order:{businessKind:'LUXURY_MAINCAR',originAppId:luxuryAppId}}} as const;
   const [rows,total]=await Promise.all([tx.luxuryFulfillmentCase.findMany({where,orderBy:[{createdAt:'desc'},{id:'desc'}],skip:(page-1)*pageSize,take:pageSize,select:{id:true,revision:true,bookingId:true,orderId:true,createdAt:true,settlements:{take:1,orderBy:[{createdAt:'desc'},{id:'desc'}],select:{id:true,status:true,revision:true,sourceHash:true,confirmedAt:true}}}}),tx.luxuryFulfillmentCase.count({where})]);
   return {page,pageSize,total,items:rows.map(({id,settlements,...c})=>({caseId:id,...c,latestSettlement:settlements[0]??null}))};
  });
 }
 @Get('admin/luxury/settlements/:id/finance')
 finance(@Req() req:any,@Param('id') id:string){return this.db.serial(async tx=>{const actor=await staff(tx,req,false);return this.view(tx,id,undefined,actor);});}
 @Get('customer/luxury/settlements/:id/finance')
 mine(@Req() req:any,@Param('id') id:string){return this.db.serial(async tx=>this.view(tx,id,await customerScope(tx,req)));}
 @Post('admin/luxury/fulfillment-cases/:id/termination')
 termination(@Req() req:any,@Param('id') id:string,@Body() b:unknown){return this.db.serial(async tx=>recordScenarioTermination(tx,await staffActor(tx,req,true),id,b));}
 @Post('admin/luxury/settlements/:id/unperformed')
 unperformed(@Req() req:any,@Param('id') id:string,@Body() b:unknown){return this.db.serial(async tx=>executeUnperformed(tx,await staff(tx,req),id,b));}
 @Post('admin/luxury/settlements/:id/execute')
 execute(@Req() req:any,@Param('id') id:string,@Body() b:unknown){return this.db.serial(async tx=>executeLuxurySettlement(tx,await staff(tx,req),id,b));}
 @Post('admin/luxury/settlements/:id/payouts')
 payout(@Req() req:any,@Param('id') id:string,@Body() b:unknown){return this.db.serial(async tx=>recordCompensationPayout(tx,await staff(tx,req),id,b));}
 @Post('customer/luxury/settlements/:id/payout-account')
 bind(@Req() req:any,@Param('id') id:string,@Body() b:unknown){return this.db.serial(async tx=>bindPayoutAccount(tx,await customerScope(tx,req),id,b));}
}
