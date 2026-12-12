import {Body,Controller,Get,Inject,Param,Post,Query,Req} from '@nestjs/common';
import {Db} from '../common/db';
import {ensure} from '../common/errors';
import {resolveMiniappAppId} from '../integrations/miniapp-config';
import {luxuryAppId} from '../business-scope/policy';
import {listSceneCatalog,readSceneCatalog} from './catalog';
import {staffActor,customerScope} from '../luxury-maincar/controller';
import {listSceneOrders,listOrderSceneOffers,recordSceneIntent,cancelScenario,confirmScenario,createCustomerScenario,createProviderReplacement,expireScenarioQuote,reserveScenarioVehicles} from './service';
import {readScenario,listScenarios} from './views';
import {confirmScenarioReturn} from './handovers';
import {readScenarioSchedule} from './schedule';

@Controller()
export class LuxuryScenarioController{
 constructor(@Inject(Db) private readonly db:Db){}
 @Get('admin/luxury/scene-offers')
 adminCatalog(@Req() req:any,@Query() query:unknown){return this.db.serial(async tx=>{await staffActor(tx,req,false);return listSceneCatalog(tx,query);});}
 @Get('public/luxury/scene-offers')
 catalog(@Req() req:any,@Query() query:unknown){this.checkCatalogApp(req);return this.db.serial(tx=>listSceneCatalog(tx,query));}
 @Get('public/luxury/scene-offers/:id')
 offer(@Req() req:any,@Param('id') id:string,@Query() query:unknown={}){this.checkCatalogApp(req);return this.db.serial(tx=>readSceneCatalog(tx,id,query));}
 private checkCatalogApp(req:any){ensure(resolveMiniappAppId(req)===luxuryAppId,404,'NOT_FOUND','场景车型不存在');}
 @Get('customer/luxury/scene-orders')
 orders(@Req() req:any){return this.db.serial(async tx=>listSceneOrders(tx,await customerScope(tx,req)));}
 @Get('customer/luxury/scene-orders/:orderId/offers')
 orderOffers(@Req() req:any,@Param('orderId') orderId:string,@Query() query:unknown){
  return this.db.serial(async tx=>listOrderSceneOffers(tx,await customerScope(tx,req),orderId,query));
 }
 @Post('customer/luxury/scenarios')
 create(@Req() req:any,@Body() body:unknown){return this.db.serial(async tx=>createCustomerScenario(tx,await customerScope(tx,req),body));}
 @Get('customer/luxury/scenarios')
 mine(@Req() req:any,@Query() query:unknown){return this.db.serial(async tx=>listScenarios(tx,query,await customerScope(tx,req)));}
 @Get('customer/luxury/scenarios/:id')
 detail(@Req() req:any,@Param('id') id:string){return this.db.serial(async tx=>readScenario(tx,id,await customerScope(tx,req)));}
 @Post('customer/luxury/scenarios/:id/cancel')
 cancel(@Req() req:any,@Param('id') id:string,@Body() body:unknown){return this.db.serial(async tx=>cancelScenario(tx,await customerScope(tx,req),id,body));}
 @Post('customer/luxury/scenarios/:id/confirm')
 confirm(@Req() req:any,@Param('id') id:string,@Body() body:unknown){return this.db.serial(async tx=>confirmScenario(tx,await customerScope(tx,req),id,body));}
 @Post('customer/luxury/scenarios/:id/confirm-return')
 confirmReturn(@Req() req:any,@Param('id') id:string,@Body() body:unknown){return this.db.serial(async tx=>confirmScenarioReturn(tx,await customerScope(tx,req),id,body));}
 @Post('admin/luxury/scenarios/intents')
 intent(@Req() req:any,@Body() body:unknown){
  return this.db.serial(async tx=>recordSceneIntent(tx,await staffActor(tx,req,true),body));
 }
 @Post('admin/luxury/scenarios/replacements')
 replacement(@Req() req:any,@Body() body:unknown){return this.db.serial(async tx=>createProviderReplacement(tx,await staffActor(tx,req,true),body));}
 @Post('admin/luxury/scenarios/:id/replacement-expiry')
 replacementExpiry(@Req() req:any,@Param('id') id:string,@Body() body:unknown){return this.db.serial(async tx=>(await import('./replacement-expiry')).recordReplacementExpiry(tx,await staffActor(tx,req,true),id,body));}
 @Post('admin/luxury/scenarios/:id/quote')
 quote(@Req() req:any,@Param('id') id:string,@Body() body:unknown){return this.db.serial(async tx=>reserveScenarioVehicles(tx,await staffActor(tx,req,true),id,body));}
 @Post('admin/luxury/scenarios/:id/expire')
 expire(@Req() req:any,@Param('id') id:string,@Body() body:unknown){return this.db.serial(async tx=>expireScenarioQuote(tx,await staffActor(tx,req,true),id,body));}
 @Get('admin/luxury/scenarios')
 queue(@Req() req:any,@Query() query:unknown){return this.db.serial(async tx=>{await staffActor(tx,req,false);return listScenarios(tx,query);});}
 @Get('admin/luxury/schedule')
 schedule(@Req() req:any,@Query() query:unknown){return this.db.serial(async tx=>{await staffActor(tx,req,false);return readScenarioSchedule(tx,query);});}
 @Get('admin/luxury/scenarios/:id')
 adminDetail(@Req() req:any,@Param('id') id:string){return this.db.serial(async tx=>{await staffActor(tx,req,false);return readScenario(tx,id);});}
}
