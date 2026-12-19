import {checkoutReadiness,orderDocuments} from '../maincar-orders/settings';
import {Body,Controller,Get,Header,Inject,Param,Post,Query,Req,Res,UploadedFile,UseInterceptors} from '@nestjs/common';
import {FileInterceptor} from '@nestjs/platform-express';
import {streamFile} from '../files/storage';
import {drawAlbumScope} from '../luxury-blindbox/package-album';
import {albumScope,readAlbum,changeAlbum,uploadAlbumImage,readAlbumImage,publicAlbums} from './album-service';
import {registerApplicationNotices,registerMainCarNotice,registerMainCarOrderNotice} from './application-notices';
import {registerMainCarR4Drafts,registerMainCarR7Drafts,registerMainCarR8Drafts} from './r4-registration';
import {orderDocumentStatus} from './order-document-status';
import {readLuxuryPlatformReadiness} from './platform-readiness';
import {readRequestStock} from './matched-allocation';
import {reviewSceneStock} from '../luxury-scenarios/stock-review';
import {reviewModelStock} from './model-supply';
import {previewMainCarRelease,releaseMainCar} from './release';
import {readCatalogSettings,saveCatalogSetting,mainCarCatalogState} from './catalog-settings';
import {Db} from '../common/db';
import {ensure} from '../common/errors';
import {resolveCustomerBusinessScope,requireBusinessKind,luxuryAppId} from '../business-scope/policy';
import {resolveMiniappAppId} from '../integrations/miniapp-config';
import {requireCurrentStaff} from '../auth/staff-session';
import {commandInput} from './types';
import {publishedTermMap} from './published-terms';
import {catalogSnapshot,offerDto} from './views';
import {readApplicationContext} from './application-check';
import {readOfferCoverImages,readSceneModelCoverImages} from './cover-image';
import {createMainCarDraft,createSceneScopeDraft,publishMainCarOffer,voidMainCarDraft,listMainCarOffers,assessMainCarOffer,firstUseAvailability} from './offers';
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
 @Get('admin/luxury/blind-box/packages/:key/album')
 drawAlbum(@Param('key') key:string,@Req() req:any){
  return this.db.serial(async tx=>readAlbum(tx,await drawAlbumScope(tx,await staffActor(tx,req,false),key)));
 }
 @Get('admin/luxury/blind-box/packages/:key/album/images/:imageId')
 async drawImage(@Param('key') key:string,@Param('imageId') imageId:string,@Req() req:any,@Res() res:any){
  const image=await this.db.serial(async tx=>readAlbumImage(tx,imageId,await drawAlbumScope(tx,await staffActor(tx,req,false),key)));
  return streamFile(image,res,{relativeToStorageRoot:true});
 }
 @Post('admin/luxury/blind-box/packages/:key/album/images')
 @UseInterceptors(FileInterceptor('file',{limits:{fileSize:5*1024*1024,files:1,fields:1}}))
 uploadDrawPhoto(@Param('key') key:string,@UploadedFile() file:Express.Multer.File,@Body() body:unknown,@Req() req:any){
  return this.db.serial(async tx=>{
   const actor=await staffActor(tx,req,true);
   return uploadAlbumImage(tx,actor,await drawAlbumScope(tx,actor,key,true),body,file);
  });
 }
 @Post('admin/luxury/blind-box/packages/:key/album/:action')
 updateDrawAlbum(@Param('key') key:string,@Param('action') action:string,@Body() body:unknown,@Req() req:any){
  ensure(action==='draft'||action==='publish'||action==='withdraw',404,'NOT_FOUND','无此图册操作');
  return this.db.serial(async tx=>{
   const actor=await staffActor(tx,req,true);
   return changeAlbum(tx,actor,await drawAlbumScope(tx,actor,key,true),action,body);
  });
 }
 @Get('admin/luxury/product-versions/:versionId/album')
 album(@Param('versionId') id:string,@Req() req:any){
  return this.db.serial(async tx=>readAlbum(tx,await albumScope(tx,await staffActor(tx,req,false),id)));
 }
 @Get('admin/luxury/product-versions/:versionId/album/images/:imageId')
 async preview(@Param('versionId') id:string,@Param('imageId') imageId:string,@Req() req:any,@Res() res:any){
  const image=await this.db.serial(async tx=>readAlbumImage(tx,imageId,await albumScope(tx,await staffActor(tx,req,false),id)));
  return streamFile(image,res,{relativeToStorageRoot:true});
 }
 @Get('public/luxury/album-images/:imageId')
 async liveImage(@Param('imageId') imageId:string,@Res() res:any){
  const image=await this.db.serial(tx=>readAlbumImage(tx,imageId));
  return streamFile(image,res,{relativeToStorageRoot:true});
 }
 @Post('admin/luxury/product-versions/:versionId/album/images')
 @UseInterceptors(FileInterceptor('file',{limits:{fileSize:5*1024*1024,files:1,fields:1}}))
 upload(@Param('versionId') id:string,@UploadedFile() file:Express.Multer.File,@Body() body:unknown,@Req() req:any){
  return this.db.serial(async tx=>{
   const actor=await staffActor(tx,req,true);
   return uploadAlbumImage(tx,actor,await albumScope(tx,actor,id),body,file);
  });
 }
 private editAlbum(id:string,action:'draft'|'publish'|'withdraw',body:unknown,req:any){
  return this.db.serial(async tx=>{
   const actor=await staffActor(tx,req,true);
   return changeAlbum(tx,actor,await albumScope(tx,actor,id),action,body);
  });
 }
 @Post('admin/luxury/product-versions/:versionId/album/draft')
 saveAlbum(@Param('versionId') id:string,@Body() body:unknown,@Req() req:any){return this.editAlbum(id,'draft',body,req);}
 @Post('admin/luxury/product-versions/:versionId/album/publish')
 releaseAlbum(@Param('versionId') id:string,@Body() body:unknown,@Req() req:any){return this.editAlbum(id,'publish',body,req);}
 @Post('admin/luxury/product-versions/:versionId/album/withdraw')
 withdrawAlbum(@Param('versionId') id:string,@Body() body:unknown,@Req() req:any){return this.editAlbum(id,'withdraw',body,req);}
 @Post('admin/luxury/application-notices/maincar-order-draft')
 registerOrderNotice(@Body() input:unknown,@Req() req:any){
  return this.db.serial(async tx=>registerMainCarOrderNotice(tx,await staffActor(tx,req,false),input));
 }
 @Post('admin/luxury/application-notices/maincar-draft')
 registerMainCarApplicationNotice(@Body() input:unknown,@Req() req:any){
  return this.db.serial(async tx=>registerMainCarNotice(tx,await staffActor(tx,req,false),input));
 }
 @Post('admin/luxury/application-notices/drafts')
 registerNotices(@Body() input:unknown,@Req() req:any){
  return this.db.serial(async tx=>registerApplicationNotices(tx,await staffActor(tx,req,false),input));
 }
 @Post('admin/luxury/maincar/r4/document-drafts')
 registerR4(@Body() input:unknown,@Req() req:any){
  return this.db.serial(async tx=>registerMainCarR4Drafts(tx,await staffActor(tx,req,false),input));
 }
 @Post('admin/luxury/maincar/r7/document-drafts')
 registerR7(@Body() input:unknown,@Req() req:any){
  return this.db.serial(async tx=>registerMainCarR7Drafts(tx,await staffActor(tx,req,false),input));
 }
 @Post('admin/luxury/maincar/r8/document-drafts')
 registerR8(@Body() input:unknown,@Req() req:any){
  return this.db.serial(async tx=>registerMainCarR8Drafts(tx,await staffActor(tx,req,false),input));
 }
 @Get('admin/luxury/maincar/r8/documents')
 orderDocuments(@Req() req:any){
  return this.db.serial(async tx=>orderDocumentStatus(tx,await staffActor(tx,req,false)));
 }
 @Get('admin/luxury/maincar-readiness')
 platformReadiness(@Req() req:any){return this.db.serial(async tx=>{await staffActor(tx,req,false);return readLuxuryPlatformReadiness(tx);});}
 @Get('admin/luxury/scene-stock')
 sceneStock(@Req() req:unknown,@Query() query:unknown){
  return this.db.serial(async tx=>reviewSceneStock(tx,await staffActor(tx,req,false),query));
 }
 @Get('admin/luxury/maincar-stock/:id')
 stockReview(@Param('id') id:string,@Req() req:unknown,@Query() query:unknown){
  return this.db.serial(async tx=>reviewModelStock(tx,await staffActor(tx,req,false),id,query));
 }
 @Get('admin/luxury/maincar-releases/:id')
 releasePlan(@Param('id') id:string,@Req() req:any,@Query() query:unknown){
  return this.db.serial(async tx=>previewMainCarRelease(tx,await staffActor(tx,req,false),id,query));
 }
 @Post('admin/luxury/maincar-releases/:id')
 releaseMain(@Param('id') id:string,@Req() req:any,@Body() body:any){
  return this.db.serial(async tx=>releaseMainCar(tx,await staffActor(tx,req,true),id,body));
 }
 @Get('admin/luxury/catalog-settings')
 catalogSettings(@Query() query:any,@Req() req:any){
  return this.db.serial(async tx=>readCatalogSettings(tx,await staffActor(tx,req,false),query));
 }
 @Post('admin/luxury/catalog-settings')
 saveCatalog(@Body() body:any,@Req() req:any){
  return this.db.serial(async tx=>saveCatalogSetting(tx,await staffActor(tx,req,true),body));
 }
 @Get('public/luxury/maincar-offers')
 publicList(@Query() query:any,@Req() req:any){publicScope(req);return this.db.serial(tx=>listMainCarOffers(tx,query,false));}
 @Get('public/luxury/maincar-offers/:id/first-use-availability')
 @Header('Cache-Control','no-store')
 publicFirstUse(@Param('id') id:string,@Req() req:any,@Query() query:unknown){
  publicScope(req);
  return this.db.serial(tx=>firstUseAvailability(tx,id,query));
 }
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
   const catalogState=row.status==='PUBLISHED'?(await mainCarCatalogState(tx))(row.id):undefined;
   if(!req)ensure(catalogState==='VISIBLE',404,'NOT_FOUND','商品不存在');
   const now=new Date();
   const context=req&&catalogState==='VISIBLE'&&catalogSnapshot(row)?.termMonthlyFees?await readApplicationContext(tx,now):undefined;
   const check=catalogState==='VISIBLE'?await assessMainCarOffer(tx,row,context?.asOfDate,undefined,false,undefined,undefined,now,!!req):null;
   const offer={...offerDto(row,check?.available??false,!!req,check?.sourceReady??false,context,check?.stockReview),
    ...(catalogState==='VISIBLE'&&catalogSnapshot(row)?.termMonthlyFees?{checkoutMode:'MAINCAR_ORDER_V1',checkoutReadiness:checkoutReadiness(row.snapshot,(await orderDocuments(tx)).ready,!!check?.sourceReady)}:{})};
   const publishedTerms=(await publishedTermMap(tx,[row])).get(row.id);
   if(req)return {...offer,...(catalogState?{catalogState}:{}),...(publishedTerms?{publishedTerms}:{})};
   const snapshot=catalogSnapshot(row);
   const [covers,sceneModelCoverImages,albums]=await Promise.all([
    readOfferCoverImages(tx,snapshot?[snapshot]:[]),
    readSceneModelCoverImages(tx,snapshot?.sceneModels),
    publicAlbums(tx,snapshot?[snapshot]:[]),
   ]);
   return {...offer,...(publishedTerms?{publishedTerms}:{}),...(albums.has(id)?{album:albums.get(id)}:{}),coverImageUrl:covers.get(id)??null,...(sceneModelCoverImages===undefined?{}:{sceneModelCoverImages})};
  });
 }
 @Post('admin/luxury/maincar-offers')
 draft(@Body() body:any,@Req() req:any){return this.db.serial(async tx=>createMainCarDraft(tx,await staffActor(tx,req,true),body));}
 @Post('admin/luxury/maincar-offers/:id/scene-scope-drafts')
 sceneDraft(@Param('id') id:string,@Body() body:unknown,@Req() req:any){
  return this.db.serial(async tx=>createSceneScopeDraft(tx,await staffActor(tx,req,true),id,body));
 }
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
 @Get('admin/luxury/maincar-requests/:id/eligible-stock')
 eligibleStock(@Param('id') id:string,@Req() req:unknown){
  return this.db.serial(async tx=>readRequestStock(tx,await staffActor(tx,req,false),id));
 }
 @Get('admin/luxury/maincar-requests/:id')
 adminDetail(@Param('id') id:string,@Req() req:any){return this.db.serial(async tx=>{await staffActor(tx,req,false);return readMainCarRequest(tx,id);});}
 @Post('customer/luxury/maincar-requests/:id/cancel')
 cancel(@Param('id') id:string,@Body() body:any,@Req() req:any){return this.db.serial(async tx=>cancelMainCarRequest(tx,await customerScope(tx,req),id,body));}
 @Post('admin/luxury/maincar-requests/:id/review')
 review(@Param('id') id:string,@Body() body:any,@Req() req:any){return this.db.serial(async tx=>reviewMainCarRequest(tx,await staffActor(tx,req,true),id,body));}
 @Post('admin/luxury/maincar-requests/:id/confirm-first-vehicle')
 confirm(@Param('id') id:string,@Body() body:any,@Req() req:any){return this.db.serial(async tx=>confirmMainCarVehicle(tx,await staffActor(tx,req,true),id,body));}
}
