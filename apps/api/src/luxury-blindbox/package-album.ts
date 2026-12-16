import {HttpException} from '@nestjs/common';
import type {Prisma} from '@prisma/client';
import {ensure} from '../common/errors';
import {hash} from '../common/data';
import {requireCurrentStaff} from '../auth/staff-session';
import type {ArchiveActor} from '../offline-documents/schemas';
import {albumContent,publicEdition,slots} from '../luxury-maincar/album';
import {requireListedPackage} from '../luxury-maincar/catalog-settings';
import {blindBoxPackageKey,type BlindBoxPackageKey} from './package-policy';
import {latestDrawPublication} from './sales-version';
import {readPublishedBlindBoxPackage} from './package-service';

type Tx=Prisma.TransactionClient;
// Package identity is independent of version, display name and pool membership.
// A draw album has no model IDs. Its key never uses the model album namespace.
function drawKey(key:BlindBoxPackageKey){
 return hash({kind:'DRAW_PACKAGE',key});
}
export async function drawAlbumScope(tx:Tx,actor:ArchiveActor,value:string,write=false){
 await requireCurrentStaff(tx,actor,'products',false);
 await requireCurrentStaff(tx,actor,'goods',write);
 const packageKey=blindBoxPackageKey.parse(value);
 return {scopeKey:drawKey(packageKey),packageKey,models:[],modelIds:[]};
}

// Only called after verifying package publication, visibility and disclosure documents.
export async function publishedDrawAlbum(tx:Tx,key:BlindBoxPackageKey){
 const row=await tx.luxuryModelAlbum.findUnique({where:{id:drawKey(key)},select:{publishedRevision:true,published:true,modelIds:true}});
 if(!row?.publishedRevision||row.modelIds.length)return;
 const parsed=albumContent(true).safeParse(row.published);
 if(!parsed.success||slots.some(k=>parsed.data.photos[k].fileId==='PRESET'))return;
 return publicEdition(parsed.data,[],row.publishedRevision);
}

// An image URL may outlive the album or the retail package. Recheck both for
// every request so a paused package cannot be exposed by a saved image link.
export async function checkDrawImageAccess(tx:Tx,scopeKey:string){
 const key=blindBoxPackageKey.options.find(value=>drawKey(value)===scopeKey);
 const missing=[404,'NOT_FOUND','商品图册不存在'] as const;
 ensure(key&&process.env.LUXURY_BLIND_BOX_CATALOG_ENABLED==='true',...missing);
 const row=await latestDrawPublication(tx,key);
 ensure(row?.status==='PUBLISHED',...missing);
 try{
  await requireListedPackage(tx,key);
  await readPublishedBlindBoxPackage(tx,row.id);
 }catch(e){
  if(e instanceof HttpException&&e.getStatus()===409)throw new HttpException({error:{code:missing[1],message:missing[2]}},404);
  throw e;
 }
}
