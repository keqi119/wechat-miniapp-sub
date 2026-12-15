import {Prisma} from '@prisma/client';
import {z} from 'zod';
import {audit,key,hash} from '../common/data';
import {ensure} from '../common/errors';
import {archiveCommand} from '../offline-documents/command';
import {requireCurrentStaff} from '../auth/staff-session';
import type {ArchiveActor} from '../offline-documents/schemas';
import {saveFile} from '../files/storage';
import {albumContent,albumKey,albumPreset,fileId,imageIds,publicEdition,slots,validateImage} from './album';
import type {AlbumContent} from './album';
import type {MainCarSnapshot} from './policy';
import {catalogSnapshot} from './views';

import {checkDrawImageAccess} from '../luxury-blindbox/package-album';

type Tx=Prisma.TransactionClient;
type Scope=Awaited<ReturnType<typeof albumScope>>&{packageKey?:string};
const missing=[404,'NOT_FOUND','商品图册不存在'] as const;
const changed=[409,'ALBUM_CHANGED','商品或图册已更新，请刷新核对后再操作'] as const;
const scopeSchema=z.string().regex(/^[a-f0-9]{64}$/);
const command=z.strictObject({scopeKey:scopeSchema,idempotencyKey:key,expectedRevision:z.number().int().min(0).max(2147483646)});

export async function albumScope(tx:Tx,actor:ArchiveActor,versionId:string){
 await requireCurrentStaff(tx,actor,'products',false);
 const product=await tx.productVersion.findUnique({where:{id:versionId},select:{businessKind:true,modelDefinitionIds:true}});
 ensure(product?.businessKind==='LUXURY_MAINCAR'&&product.modelDefinitionIds.length,...missing);
 const models=await tx.modelDefinition.findMany({where:{id:{in:product.modelDefinitionIds}},select:{id:true,brand:true,name:true,modelYear:true},orderBy:{id:'asc'}});
 ensure(models.length===product.modelDefinitionIds.length&&models.every(m=>m.modelYear&&m.name===models[0].name&&m.brand===models[0].brand),
  409,'ALBUM_MODEL_SCOPE','请先确认同一车型的完整年款范围');
 return {scopeKey:albumKey(models),models,modelIds:models.map(m=>m.id)};
}
export async function readAlbum(tx:Tx,scope:Scope){
 const row=await tx.luxuryModelAlbum.findUnique({where:{id:scope.scopeKey}});
 return {scopeKey:scope.scopeKey,...(scope.packageKey?{packageKey:scope.packageKey}:{}),models:scope.models,revision:row?.revision??0,preset:albumPreset(scope.models),
  draft:row?.draft??null,published:row?.published??null,publishedAt:row?.publishedAt??null,publishedRevision:row?.publishedRevision??null};
}
async function checkPhotos(tx:Tx,scope:Scope,content:AlbumContent){
 if(slots.some(slot=>content.photos[slot].fileId==='PRESET'))
  ensure(albumPreset(scope.models),400,'ALBUM_PRESET_UNAVAILABLE','当前商品暂无默认图册，请上传图片');
 const ids=[...new Set(imageIds(content))];
 if(ids.length)ensure((await tx.luxuryAlbumImage.count({where:{scopeKey:scope.scopeKey,id:{in:ids}}}))===ids.length,
  400,'ALBUM_IMAGE_SCOPE','图片不属于当前商品图册，请重新选择');
}
export async function changeAlbum(tx:Tx,actor:ArchiveActor,scope:Scope,action:'draft'|'publish'|'withdraw',raw:unknown){
 const input=action==='draft'?command.extend({content:albumContent(false)}).parse(raw):command.parse(raw);
 const {scopeKey,modelIds}=scope;
 ensure(scopeKey===input.scopeKey,...changed);
 const event='LUXURY_ALBUM_'+action.toUpperCase();
 return archiveCommand(tx,actor,scopeKey,event,input,async()=>{
  const where={id:scopeKey};
  const row=await tx.luxuryModelAlbum.findUnique({where});
  ensure((row?.revision??0)===input.expectedRevision,...changed);
  const revision=input.expectedRevision+1;
  const content=action==='withdraw'?null:albumContent(action==='publish').parse(action==='draft'&&'content' in input?input.content:row?.draft);
  if(content)await checkPhotos(tx,scope,content);
  if(action==='withdraw')ensure(row?.published,409,'ALBUM_NOT_PUBLISHED','当前没有已发布的图册');
  const fields=action==='draft'?{draft:content!}:action==='publish'?
   {published:content!,publishedAt:new Date(),publishedRevision:revision}:
   {published:Prisma.DbNull,publishedAt:null,publishedRevision:null};
  const data={...fields,revision,updatedBy:actor.id};
  if(row){
   const update=await tx.luxuryModelAlbum.updateMany({where:{...where,revision:input.expectedRevision},data});
   ensure(update.count===1,...changed);
  }else{
   const insert=await tx.luxuryModelAlbum.createMany({data:[{id:scopeKey,modelIds,...data}],skipDuplicates:true});
   ensure(insert.count===1,...changed);
  }
  await audit(tx,actor.id,event,scope.packageKey?'luxury-package-album':'luxury-model-album',scopeKey,{...(scope.packageKey?{packageKey:scope.packageKey}:{modelIds}),revision,contentHash:hash(content)});
  return {scopeKey,revision};
 });
}
export async function uploadAlbumImage(tx:Tx,actor:ArchiveActor,scope:Scope,raw:unknown,file?:Express.Multer.File){
 const {scopeKey}=z.strictObject({scopeKey:scopeSchema}).parse(raw);
 ensure(scopeKey===scope.scopeKey,...changed);
 ensure(file,400,'ALBUM_IMAGE_REQUIRED','请选择图片');
 validateImage(file.buffer,file.mimetype);
 const info=await saveFile(file);
 const where={scopeKey_sha256:{scopeKey,sha256:info.sha256}};
 const select={id:true,name:true};
 const old=await tx.luxuryAlbumImage.findUnique({where,select});
 if(old)return old;
 const image=await tx.luxuryAlbumImage.upsert({where,create:{...info,scopeKey,createdBy:actor.id},update:{},select});
 await audit(tx,actor.id,'LUXURY_ALBUM_UPLOAD',scope.packageKey?'luxury-package-album':'luxury-model-album',scopeKey,{...(scope.packageKey?{packageKey:scope.packageKey}:{}),imageId:image.id});
 return image;
}
export async function readAlbumImage(tx:Tx,id:string,scope?:Scope){
 ensure(fileId.safeParse(id).success,...missing);
 const file=await tx.luxuryAlbumImage.findUnique({where:{id}});
 ensure(file,...missing);
 if(scope){ensure(file.scopeKey===scope.scopeKey,...missing);return file}
 const row=await tx.luxuryModelAlbum.findUnique({where:{id:file.scopeKey}});
 const saved=albumContent(true).safeParse(row?.published);
 ensure(row?.publishedRevision&&saved.success&&imageIds(saved.data,true).includes(id),...missing);
 if(!row.modelIds.length){await checkDrawImageAccess(tx,row.id);return file;}
 // Only the latest published offer in a family can expose an uploaded album image.
 const candidates=await tx.mainCarOfferVersion.findMany({where:{status:'PUBLISHED',modelDefinitionIds:{hasEvery:row.modelIds}},
  select:{id:true,offerId:true,version:true,snapshot:true}});
 const valid=candidates.filter(item=>{
  const source=catalogSnapshot(item);
  return source&&albumKey(source.models)===row.id;
 });
 ensure(valid.length,...missing);
 const latest=await tx.mainCarOfferVersion.groupBy({by:['offerId'],where:{status:'PUBLISHED',offerId:{in:valid.map(v=>v.offerId)}},_max:{version:true}});
 ensure(valid.some(item=>latest.some(l=>l.offerId===item.offerId&&item.version===l._max.version)),...missing);
 return file;
}
export async function publicAlbums(tx:Tx,snapshots:MainCarSnapshot[]){
 const keys=new Map(snapshots.map(s=>[s.offerVersionId,albumKey(s.models)]));
 const out=new Map<string,ReturnType<typeof publicEdition>>();
 if(!keys.size)return out;
 const rows=await tx.luxuryModelAlbum.findMany({where:{id:{in:[...new Set(keys.values())]},publishedRevision:{not:null}},
  select:{id:true,publishedRevision:true,published:true}});
 const albums=new Map(rows.map(row=>[row.id,row]));
 for(const {offerVersionId,models} of snapshots){
  const row=albums.get(keys.get(offerVersionId)!);
  if(!row?.publishedRevision)continue;
  const parsed=albumContent(true).safeParse(row.published);
  if(!parsed.success)continue;
  if(slots.some(slot=>parsed.data.photos[slot].fileId==='PRESET')&&!albumPreset(models))continue;
  out.set(offerVersionId,publicEdition(parsed.data,models,row.publishedRevision));
 }
 return out;
}
