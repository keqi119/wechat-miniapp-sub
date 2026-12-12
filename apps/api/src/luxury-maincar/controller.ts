import {Body,Controller,Get,Inject,Param,Post,Query,Req} from '@nestjs/common';
import {registerMainCarR4Drafts} from './r4-registration';
import {readLuxuryPlatformReadiness} from './platform-readiness';
import {Db} from '../common/db';
import {ensure} from '../common/errors';
import {resolveCustomerBusinessScope,requireBusinessKind,luxuryAppId} from '../business-scope/policy';
import {resolveMiniappAppId} from '../integrations/miniapp-config';
import {requireCurrentStaff} from '../auth/staff-session';
import {commandInput} from './types';
import {catalogSnapshot,offerDto} from './views';
import {readOfferCoverImages,readSceneModelCoverImages} from './cover-image';
import {createMainCarDraft,publishMainCarOffer,voidMainCarDraft,listMainCarOffers,offerAvailable} from './offers';
import {readMainCarPublishChecks} from './publish-checks';
import {submitMainCarRequest,cancelMainCarRequest,reviewMainCarRequest,confirmMainCarVehicle,listMainCarRequests,readMainCarRequest} from './applications';

export async function staffActor(tx:any,req:any,write:boolean){
 ensure(req.admin&&req.session?.id,401,'SESSION_EXPIRED','请重新登录后台');
 const actor=await requireCurrentStaff(tx,req.admin,'luxury',write);
 const session=await tx.adminSession.findUnique({where:{id:req.session.id}});
 ensure(session?.adminId===actor.id&&session.authVersion===actor.authVersion&&session.expiresAt>new Date(),401,'SESSION_EXPIRED','后台会话已过期');
 return actor;
}
export async function customerScope(tx:any,req:any){
 const session=req.session?.id&&await tx.customerSession.findUnique({where:{id:req.session.id}});
 ensure(session&&session.customerId===req.customer?.id&&session.expiresAt>new Date(),401,'SESSION_EXPIRED','客户会话已过期');
 const scope=resolveCustomerBusinessScope({...req,session});requireBusinessKind(scope,'LUXURY_MAINCAR');return scope;
}
function publicScope(req:any){
 ensure(resolveMiniappAppId(req)===luxuryAppId,404,'NOT_FOUND','商品不存在');
}

@Controller()
export class MainCarController{
 constructor(@Inject(Db) private db:Db){}
 @Post('admin/luxury/maincar/r4/document-drafts')
 registerR4(@Body() input:unknown,@Req() req:any){
  return this.db.serial(async tx=>registerMainCarR4Drafts(tx,await staffActor(tx,req,false),input));
 }
 @Get('admin/luxury/maincar-readiness')
 platformReadiness(@Req() req:any){return this.db.serial(async tx=>{await staffActor(tx,req,false);return readLuxuryPlatformReadiness(tx);});}
 @Get('public/luxury/maincar-offers')
 publicList(@Query() query:any,@Req() req:any){publicScope(req);return this.db.serial(tx=>listMainCarOffers(tx,query,false));}
 @Get('public/luxury/maincar-offers/:id')
 publicOffer(@Param('id') id:string,@Req() req:any){publicScope(req);return this.offerDetail(id);}
 @Get('admin/luxury/maincar-offers')
 adminList(@Query() query:any,@Req() req:any){return this.db.serial(async tx=>{await staffActor(tx,req,false);return listMainCarOffers(tx,query,true);});}
 @Get('admin/luxury/maincar-offers/:id')
 adminOffer(@Param('id') id:string,@Req() req:any){return this.offerDetail(id,req);}
 @Get('admin/luxury/maincar-offers/:id/publish-checks')
 adminPublishChecks(@Param('id') id:string,@Req() req:any){
  return this.db.serial(async tx=>readMainCarPublishChecks(tx,await staffActor(tx,req,false),id));
 }
 private offerDetail(id:string,req?:any){
  return this.db.serial(async tx=>{
   if(req)await staffActor(tx,req,false);
   const row=await tx.mainCarOfferVersion.findFirst({where:{id,...(req?{}:{status:'PUBLISHED'})}});
   ensure(row,404,'NOT_FOUND','商品不存在');
   const offer=offerDto(row,await offerAvailable(tx,row),!!req);
   if(req)return offer;
   const snapshot=catalogSnapshot(row);
   const [covers,sceneModelCoverImages]=await Promise.all([
    readOfferCoverImages(tx,snapshot?[snapshot]:[]),
    readSceneModelCoverImages(tx,snapshot?.sceneModels),
   ]);
   return {...offer,coverImageUrl:covers.get(id)??null,...(sceneModelCoverImages===undefined?{}:{sceneModelCoverImages})};
  });
 }
 @Post('admin/luxury/maincar-offers')
 draft(@Body() body:any,@Req() req:any){return this.db.serial(async tx=>createMainCarDraft(tx,await staffActor(tx,req,true),body));}
 @Post('admin/luxury/maincar-offers/:id/publish')
 publish(@Param('id') id:string,@Body() body:any,@Req() req:any){return this.db.serial(async tx=>publishMainCarOffer(tx,await staffActor(tx,req,true),{...commandInput.parse(body),offerVersionId:id}));}
 @Post('admin/luxury/maincar-offers/:id/void')
 voidDraft(@Param('id') id:string,@Body() body:any,@Req() req:any){return this.db.serial(async tx=>voidMainCarDraft(tx,await staffActor(tx,req,true),{...commandInput.parse(body),offerVersionId:id}));}
 @Post('customer/luxury/maincar-requests')
 submit(@Body() body:any,@Req() req:any){return this.db.serial(async tx=>submitMainCarRequest(tx,await customerScope(tx,req),body));}
 @Get('customer/luxury/maincar-requests')
 mine(@Query() query:any,@Req() req:any){return this.db.serial(async tx=>listMainCarRequests(tx,query,await customerScope(tx,req)));}
 @Get('customer/luxury/maincar-requests/:id')
 detail(@Param('id') id:string,@Req() req:any){return this.db.serial(async tx=>readMainCarRequest(tx,id,await customerScope(tx,req)));}
 @Get('admin/luxury/maincar-requests')
 queue(@Query() query:any,@Req() req:any){return this.db.serial(async tx=>{await staffActor(tx,req,false);return listMainCarRequests(tx,query);});}
 @Get('admin/luxury/maincar-requests/:id')
 adminDetail(@Param('id') id:string,@Req() req:any){return this.db.serial(async tx=>{await staffActor(tx,req,false);return readMainCarRequest(tx,id);});}
 @Post('customer/luxury/maincar-requests/:id/cancel')
 cancel(@Param('id') id:string,@Body() body:any,@Req() req:any){return this.db.serial(async tx=>cancelMainCarRequest(tx,await customerScope(tx,req),id,body));}
 @Post('admin/luxury/maincar-requests/:id/review')
 review(@Param('id') id:string,@Body() body:any,@Req() req:any){return this.db.serial(async tx=>reviewMainCarRequest(tx,await staffActor(tx,req,true),id,body));}
 @Post('admin/luxury/maincar-requests/:id/confirm-first-vehicle')
 confirm(@Param('id') id:string,@Body() body:any,@Req() req:any){return this.db.serial(async tx=>confirmMainCarVehicle(tx,await staffActor(tx,req,true),id,body));}
}
