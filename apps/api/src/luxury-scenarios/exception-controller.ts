import {Body,Controller,Get,Inject,Param,Post,Req} from '@nestjs/common';
import {Db} from '../common/db';
import {ensure} from '../common/errors';
import {staffActor,customerScope} from '../luxury-maincar/controller';
import {requireCurrentStaff} from '../auth/staff-session';
import {
 deferHandover,publishReadyNotice,previewRecovery,bindTemporaryDelivery,caseDto,offerTemporaryVehicle,openFulfillmentCase,
 proposeFulfillmentSettlement,recordNaturalExpiry,recordResponsibility,
 requestUnfulfilledExit,respondFulfillmentSettlement,respondTemporaryVehicle,reviewFulfillmentSettlement
} from './exception-service';

async function financeActor(tx:any,req:any){
 ensure(req.admin&&req.session?.id,401,'SESSION_EXPIRED');
 const actor=await requireCurrentStaff(tx,req.admin,'luxury-settlements',true);
 const session=await tx.adminSession.findUnique({where:{id:req.session.id}});
 ensure(session?.adminId===actor.id&&session.authVersion===actor.authVersion&&session.expiresAt>new Date(),401,'SESSION_EXPIRED');return actor;
}


@Controller()
export class LuxuryScenarioExceptionController{
 constructor(@Inject(Db) private readonly db:Db){}
 @Post('admin/luxury/scenarios/:id/exception')
 open(@Req() req:any,@Param('id') id:string,@Body() b:unknown){return this.db.serial(async tx=>openFulfillmentCase(tx,await staffActor(tx,req,true),id,b));}
 @Get('admin/luxury/fulfillment-cases/:id')
 read(@Req() req:any,@Param('id') id:string){return this.db.serial(async tx=>{const staff=req.admin?.role==='FINANCE'?await financeActor(tx,req):await staffActor(tx,req,false);return caseDto(tx,id,undefined,staff);});}
 @Get('customer/luxury/fulfillment-cases/:id')
 mine(@Req() req:any,@Param('id') id:string){return this.db.serial(async tx=>caseDto(tx,id,await customerScope(tx,req)));}
 @Post('admin/luxury/fulfillment-cases/:id/ready-notices')
 ready(@Req() req:any,@Param('id') id:string,@Body() b:unknown){return this.db.serial(async tx=>publishReadyNotice(tx,await staffActor(tx,req,true),id,b));}
 @Post('customer/luxury/fulfillment-cases/:id/defer-handover')
 defer(@Req() req:any,@Param('id') id:string,@Body() b:unknown){return this.db.serial(async tx=>deferHandover(tx,await customerScope(tx,req),id,b));}
 @Post('customer/luxury/settlements/:id/recovery-preview')
 preview(@Req() req:any,@Param('id') id:string,@Body() b:unknown){return this.db.serial(async tx=>previewRecovery(tx,await customerScope(tx,req),id,b));}
 @Post('admin/luxury/fulfillment-cases/:id/responsibilities')
 record(@Req() req:any,@Param('id') id:string,@Body() b:unknown){return this.db.serial(async tx=>recordResponsibility(tx,await staffActor(tx,req,true),id,b));}
 @Post('admin/luxury/fulfillment-cases/:id/temporary-offers')
 offer(@Req() req:any,@Param('id') id:string,@Body() b:unknown){return this.db.serial(async tx=>offerTemporaryVehicle(tx,await staffActor(tx,req,true),id,b));}
 @Post('admin/luxury/fulfillment-cases/:id/temporary-delivery')
 delivery(@Req() req:any,@Param('id') id:string,@Body() b:unknown){return this.db.serial(async tx=>bindTemporaryDelivery(tx,await staffActor(tx,req,true),id,b));}
 @Post('customer/luxury/fulfillment-cases/:id/temporary-response')
 respond(@Req() req:any,@Param('id') id:string,@Body() b:unknown){return this.db.serial(async tx=>respondTemporaryVehicle(tx,await customerScope(tx,req),id,b));}
 @Post('admin/luxury/fulfillment-cases/:id/settlements')
 propose(@Req() req:any,@Param('id') id:string,@Body() b:unknown){return this.db.serial(async tx=>proposeFulfillmentSettlement(tx,await staffActor(tx,req,true),id,b));}
 @Post('admin/luxury/settlements/:id/review')
 review(@Req() req:any,@Param('id') id:string,@Body() b:unknown){return this.db.serial(async tx=>reviewFulfillmentSettlement(tx,await financeActor(tx,req),id,b));}
 @Post('customer/luxury/settlements/:id/respond')
 decision(@Req() req:any,@Param('id') id:string,@Body() b:unknown){return this.db.serial(async tx=>respondFulfillmentSettlement(tx,await customerScope(tx,req),id,b));}
 @Post('customer/luxury/fulfillment-cases/:id/exit-request')
 exit(@Req() req:any,@Param('id') id:string,@Body() b:unknown){return this.db.serial(async tx=>requestUnfulfilledExit(tx,await customerScope(tx,req),id,b));}
 @Post('admin/luxury/fulfillment-cases/:id/natural-expiry')
 expiry(@Req() req:any,@Param('id') id:string,@Body() b:unknown){return this.db.serial(async tx=>recordNaturalExpiry(tx,await staffActor(tx,req,true),id,b));}
}
