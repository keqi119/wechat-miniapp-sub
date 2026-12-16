import {Body,Controller,Get,Inject,Param,Post,Query,Req} from '@nestjs/common';
import type {Prisma} from '@prisma/client';
import {Db} from '../common/db';
import {staffActor} from '../luxury-maincar/controller';
import {blindBoxPackageKey} from './package-policy';
import {registerBlindBoxR4Drafts,registerDrawFlexDrafts} from './r4-registration';
import {setPackageAvailability,transferPoolModel,completePoolArchives,createBlindBoxPackageDraft,editBlindBoxPackageDraft,listBlindBoxPackages,publishBlindBoxPackage,readBlindBoxPackage} from './package-service';

@Controller('admin/luxury/blind-box/packages')
export class LuxuryBlindBoxPackageController{
 constructor(@Inject(Db) private readonly db:Db){}

 @Get()
 list(@Req() request:unknown){
  return this.db.serial(async tx=>{
   await staffActor(tx,request,false);
   return listBlindBoxPackages(tx);
  });
 }

 @Get(':key')
 detail(@Param('key') key:string,@Query('versionId') versionId:string|undefined,@Req() request:unknown){
  return this.db.serial(async tx=>readBlindBoxPackage(tx,await staffActor(tx,request,false),blindBoxPackageKey.parse(key),versionId));
 }

 @Post(':key/versions')
 create(@Param('key') key:string,@Body() body:unknown,@Req() request:unknown){
  return this.mutate(async tx=>createBlindBoxPackageDraft(tx,await staffActor(tx,request,true),blindBoxPackageKey.parse(key),body));
 }

 @Post('r5/document-drafts')
 registerFlexDocuments(@Body() body:unknown,@Req() request:unknown){
  return this.mutate(async tx=>registerDrawFlexDrafts(tx,await staffActor(tx,request,true),body));
 }

 @Post('r4/document-drafts')
 registerDocuments(@Body() body:unknown,@Req() request:unknown){
  return this.mutate(async tx=>registerBlindBoxR4Drafts(tx,await staffActor(tx,request,true),body));
 }

 @Post(':key/versions/:versionId/pool-transfer')
 transfer(@Param('key') key:string,@Param('versionId') id:string,@Body() body:unknown,@Req() request:unknown){
  return this.mutate(async tx=>transferPoolModel(tx,await staffActor(tx,request,true),blindBoxPackageKey.parse(key),id,body));
 }

 @Post(':key/versions/:versionId/pool-archives')
 prepare(@Param('key') key:string,@Param('versionId') id:string,@Body() body:unknown,@Req() request:unknown){
  return this.mutate(async tx=>completePoolArchives(tx,await staffActor(tx,request,true),blindBoxPackageKey.parse(key),id,body));
 }

 @Post(':key/versions/:versionId/edit')
 edit(@Param('key') key:string,@Param('versionId') versionId:string,@Body() body:unknown,@Req() request:unknown){
  return this.mutate(async tx=>editBlindBoxPackageDraft(tx,await staffActor(tx,request,true),blindBoxPackageKey.parse(key),versionId,body));
 }

 @Post(':key/versions/:versionId/publish')
 publish(@Param('key') key:string,@Param('versionId') versionId:string,@Body() body:unknown,@Req() request:unknown){
  return this.mutate(async tx=>publishBlindBoxPackage(tx,await staffActor(tx,request,true),blindBoxPackageKey.parse(key),versionId,body));
 }

 @Post(':key/versions/:versionId/suspend')
 suspend(@Param('key') key:string,@Param('versionId') versionId:string,@Body() body:unknown,@Req() request:unknown){
  return this.mutate(async tx=>setPackageAvailability(tx,await staffActor(tx,request,true),blindBoxPackageKey.parse(key),versionId,'SUSPEND',body));
 }

 @Post(':key/versions/:versionId/resume')
 resume(@Param('key') key:string,@Param('versionId') versionId:string,@Body() body:unknown,@Req() request:unknown){
  return this.mutate(async tx=>setPackageAvailability(tx,await staffActor(tx,request,true),blindBoxPackageKey.parse(key),versionId,'RESUME',body));
 }

 private async mutate<T>(operation:(tx:Prisma.TransactionClient)=>Promise<T>){
  try{return await this.db.serial(operation);}
  catch(error){
   // Concurrent first-version writes can hit uniqueness after taking an older serializable snapshot.
   if(error&&typeof error==='object'&&'code' in error&&error.code==='P2002')return this.db.serial(operation);
   throw error;
  }
 }
}
