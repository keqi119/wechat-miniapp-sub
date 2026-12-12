import {Body,Controller,Get,Inject,Param,Post,Req,Res} from '@nestjs/common';
import {Db} from '../common/db';
import {ensure} from '../common/errors';
import {requireCurrentStaff} from '../auth/staff-session';
import {customerScope} from '../luxury-maincar/controller';
import {requireOrderScope} from '../business-scope/repository';
import {readEvidenceBytes} from '../operations/online-handover';
import {readOrdinaryResponsibility,proposeOrdinaryResponsibility,commandOrdinaryResponsibility,verifyOrdinaryResponsibility} from './responsibility';
import {readOrdinaryResponsibilitySource} from './responsibility-source';
import {commandOrdinaryResponsibilityPayout,verifyOrdinaryPayout} from './responsibility-payout';

async function staff(tx:any,r:any,write=false){
 const actor=await requireCurrentStaff(tx,r.admin,'luxury-settlements',write),session=r.session?.id&&await tx.adminSession.findUnique({where:{id:r.session.id}});
 ensure(session?.adminId===actor.id&&session.authVersion===actor.authVersion&&session.expiresAt>new Date(),401,'SESSION_EXPIRED');ensure((write?['ADMIN','FINANCE']:['ADMIN','FINANCE','OPERATIONS']).includes(actor.role),403,'FORBIDDEN');return actor;
}
async function customer(tx:any,r:any,orderId:string){const scope=await customerScope(tx,r);await requireOrderScope(tx,scope,orderId);return {id:scope.customerId,role:'CUSTOMER'};}
async function readFile(tx:any,o:string,s:string,id:string,actor:any){
 const src=await readOrdinaryResponsibilitySource(tx,o,s,actor),row=await tx.luxurySegmentResponsibilitySettlement.findUnique({where:{segmentId:s}});await verifyOrdinaryResponsibility(tx,src,row);
 ensure(row.source.evidence.some((e:any)=>e.id===id),404,'NOT_FOUND');const file=await tx.storedFile.findUniqueOrThrow({where:{id}});return {file,bytes:await readEvidenceBytes(file)};
}
function sendFile(response:any,result:any){response.setHeader('Content-Type',result.file.mimeType);response.setHeader('X-Content-Type-Options','nosniff');response.setHeader('Cache-Control','private, no-store');return response.send(result.bytes);}
@Controller()
export class LuxurySubscriptionResponsibilityController{
 constructor(@Inject(Db)private db:Db){}
 @Get('admin/luxury/subscriptions/:orderId/segments/:segmentId/responsibility') admin(@Param('orderId')o:string,@Param('segmentId')s:string,@Req()r:any){return this.db.serial(async tx=>readOrdinaryResponsibility(tx,o,s,await staff(tx,r)));}
 @Get('customer/luxury/subscriptions/:orderId/segments/:segmentId/responsibility') customer(@Param('orderId')o:string,@Param('segmentId')s:string,@Req()r:any){return this.db.serial(async tx=>readOrdinaryResponsibility(tx,o,s,await customer(tx,r,o)));}
 @Get('admin/luxury/subscriptions/:orderId/segments/:segmentId/responsibility/files/:fileId') async adminFile(@Param('orderId')o:string,@Param('segmentId')s:string,@Param('fileId')f:string,@Req()r:any,@Res()response:any){return sendFile(response,await this.db.serial(async tx=>readFile(tx,o,s,f,await staff(tx,r))));}
 @Get('customer/luxury/subscriptions/:orderId/segments/:segmentId/responsibility/files/:fileId') async customerFile(@Param('orderId')o:string,@Param('segmentId')s:string,@Param('fileId')f:string,@Req()r:any,@Res()response:any){return sendFile(response,await this.db.serial(async tx=>readFile(tx,o,s,f,await customer(tx,r,o))));}
 @Get('admin/luxury/subscriptions/:orderId/segments/:segmentId/responsibility/payout-file') async payoutFile(@Param('orderId')o:string,@Param('segmentId')s:string,@Req()r:any,@Res()response:any){return sendFile(response,await this.db.serial(async tx=>{const actor=await staff(tx,r);ensure(['ADMIN','FINANCE'].includes(actor.role),403,'FORBIDDEN');const src=await readOrdinaryResponsibilitySource(tx,o,s,actor),row=await tx.luxurySegmentResponsibilitySettlement.findUnique({where:{segmentId:s}});await verifyOrdinaryResponsibility(tx,src,row);const {file}=await verifyOrdinaryPayout(tx,row);return {file,bytes:await readEvidenceBytes(file)};}));}
 @Post('admin/luxury/subscriptions/:orderId/segments/:segmentId/responsibility/propose') propose(@Param('orderId')o:string,@Param('segmentId')s:string,@Body()b:any,@Req()r:any){return this.db.serial(async tx=>proposeOrdinaryResponsibility(tx,o,s,await staff(tx,r,true),b));}
 @Post('admin/luxury/subscriptions/:orderId/segments/:segmentId/responsibility/review') review(@Param('orderId')o:string,@Param('segmentId')s:string,@Body()b:any,@Req()r:any){return this.db.serial(async tx=>commandOrdinaryResponsibility(tx,o,s,await staff(tx,r,true),'REVIEW',b));}
 @Post('customer/luxury/subscriptions/:orderId/segments/:segmentId/responsibility/confirm') confirm(@Param('orderId')o:string,@Param('segmentId')s:string,@Body()b:any,@Req()r:any){return this.db.serial(async tx=>commandOrdinaryResponsibility(tx,o,s,await customer(tx,r,o),'CONFIRM',b));}
 @Post('admin/luxury/subscriptions/:orderId/segments/:segmentId/responsibility/execute') execute(@Param('orderId')o:string,@Param('segmentId')s:string,@Body()b:any,@Req()r:any){return this.db.serial(async tx=>commandOrdinaryResponsibility(tx,o,s,await staff(tx,r,true),'EXECUTE',b));}
 @Post('admin/luxury/subscriptions/:orderId/segments/:segmentId/responsibility/recheck') recheck(@Param('orderId')o:string,@Param('segmentId')s:string,@Body()b:any,@Req()r:any){return this.db.serial(async tx=>commandOrdinaryResponsibility(tx,o,s,await staff(tx,r,true),'RECHECK',b));}
 @Post('customer/luxury/subscriptions/:orderId/segments/:segmentId/responsibility/payout-account') account(@Param('orderId')o:string,@Param('segmentId')s:string,@Body()b:any,@Req()r:any){return this.db.serial(async tx=>commandOrdinaryResponsibilityPayout(tx,o,s,await customer(tx,r,o),'ACCOUNT',b));}
 @Post('admin/luxury/subscriptions/:orderId/segments/:segmentId/responsibility/payout-record') record(@Param('orderId')o:string,@Param('segmentId')s:string,@Body()b:any,@Req()r:any){return this.db.serial(async tx=>commandOrdinaryResponsibilityPayout(tx,o,s,await staff(tx,r,true),'RECORD',b));}
 @Post('admin/luxury/subscriptions/:orderId/segments/:segmentId/responsibility/payout-review') payoutReview(@Param('orderId')o:string,@Param('segmentId')s:string,@Body()b:any,@Req()r:any){return this.db.serial(async tx=>commandOrdinaryResponsibilityPayout(tx,o,s,await staff(tx,r,true),'REVIEW',b));}
}
