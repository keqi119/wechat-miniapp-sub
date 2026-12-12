import {Body,Controller,Get,Inject,Param,Post,Req} from '@nestjs/common';
import {Db} from '../common/db';
import {customerScope,staffActor} from '../luxury-maincar/controller';
import {cancelScenarioAmendment,confirmSceneAmendment,listScenarioAmendments,proposeScenarioAmendment} from './amendment-service';

@Controller()
export class LuxuryScenarioAmendmentController{
 constructor(@Inject(Db) private readonly db:Db){}
 @Get('customer/luxury/scenarios/:id/amendments')
 customerList(@Req() req:any,@Param('id') id:string){return this.db.serial(async tx=>listScenarioAmendments(tx,id,await customerScope(tx,req)));}
 @Get('admin/luxury/scenarios/:id/amendments')
 adminList(@Req() req:any,@Param('id') id:string){return this.db.serial(async tx=>listScenarioAmendments(tx,id,undefined,await staffActor(tx,req,false)));}
 @Post('admin/luxury/scenarios/:id/amendments')
 propose(@Req() req:any,@Param('id') id:string,@Body() body:unknown){return this.db.serial(async tx=>proposeScenarioAmendment(tx,await staffActor(tx,req,true),id,body));}
 @Post('admin/luxury/scenarios/:id/amendments/:changeId/cancel')
 cancel(@Req() req:any,@Param('id') id:string,@Param('changeId') changeId:string,@Body() body:unknown){return this.db.serial(async tx=>cancelScenarioAmendment(tx,await staffActor(tx,req,true),id,changeId,body));}
 @Post('customer/luxury/scenarios/:id/amendments/:changeId/confirm')
 confirm(@Req() req:any,@Param('id') id:string,@Param('changeId') changeId:string,@Body() body:unknown){return this.db.serial(async tx=>confirmSceneAmendment(tx,await customerScope(tx,req),id,changeId,body));}
}
