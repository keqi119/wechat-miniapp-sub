import {HttpException} from '@nestjs/common';
import type {Prisma} from '@prisma/client';
import {catalogName,sameCatalogModel} from './catalog-name';
import {publicVehicleMediaStatuses,readPublicVehicleMedia} from '../files/files';
import {mainCarVehicleFacts,type MainCarSnapshot,type ModelSource} from './policy';

const publicCoverStock={
 virtualAcceptanceScopeId:null,catalogPublished:true,status:{in:[...publicVehicleMediaStatuses]},coverFileId:{not:null},
} satisfies Prisma.VehicleWhereInput;

async function publicCover(tx:Prisma.TransactionClient,fileId:string){
 if(!/^[A-Za-z0-9_-]{1,200}$/.test(fileId))return null;
 try{
  const file=await readPublicVehicleMedia(tx,fileId);
  return file.adminId&&!file.fieldTaskId?`/api/public/media/${fileId}`:null;
 }catch(error){
  if(error instanceof HttpException&&[403,404].includes(error.getStatus()))return null;
  throw error;
 }
}

/** Catalogue photos come from the current public gallery of the same frozen model and vehicle scope. */
export async function readOfferCoverImages(tx:Prisma.TransactionClient,snapshots:MainCarSnapshot[]){
 const withStock=snapshots.filter(snapshot=>Array.isArray(snapshot.vehicleIds)&&Array.isArray(snapshot.models));
 const vehicleIds=[...new Set(withStock.flatMap(snapshot=>snapshot.vehicleIds))];
 if(!vehicleIds.length)return new Map<string,string|null>();
 const vehicles=await tx.vehicle.findMany({
  where:{id:{in:vehicleIds},...publicCoverStock},
  select:{id:true,vin:true,modelDefinitionId:true,coverFileId:true,modelDefinition:{select:{id:true,brand:true,name:true,modelYear:true}}},
 });
 const stock=new Map(vehicles.map(vehicle=>[vehicle.id,vehicle]));
 const checked=new Map<string,Promise<string|null>>();
 const covers=await Promise.all(withStock.map(async snapshot=>{
  for(const id of snapshot.vehicleIds){
   const vehicle=stock.get(id),fileId=vehicle?.coverFileId;
   if(!fileId||!mainCarVehicleFacts(snapshot,vehicle).identity)continue;
   const pending=checked.get(fileId)??publicCover(tx,fileId);
   checked.set(fileId,pending);
   const url=await pending;
   if(url)return [snapshot.offerVersionId,url] as const;
  }
  return [snapshot.offerVersionId,null] as const;
 }));
 return new Map(covers);
}

/** Reference photos use only the currently public gallery for the exact model frozen in the swap list. */
export async function readSceneModelCoverImages(tx:Prisma.TransactionClient,models:ModelSource[]|undefined):Promise<Record<string,string|null>|undefined>{
 if(models===undefined)return undefined;
 if(!models.length)return {};
 const rows=await tx.modelDefinition.findMany({
  where:{OR:models.map(model=>({id:model.id,brand:model.brand,modelYear:model.modelYear,
   name:catalogName(model)===model.name?model.name:{in:[model.name,catalogName(model)]}}))},
  select:{id:true,brand:true,name:true,modelYear:true,vehicles:{
   where:{...publicCoverStock,vin:{not:null}},orderBy:{id:'asc'},take:4,select:{vin:true,coverFileId:true},
  }},
 });
 const stock=new Map(rows.map(row=>[row.id,row]));
 const checked=new Map<string,Promise<string|null>>();
 const covers=await Promise.all(models.map(async model=>{
  const row=stock.get(model.id);
  if(row&&sameCatalogModel(row,model)){
   for(const {vin,coverFileId} of row.vehicles){
    if(!coverFileId||!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin??''))continue;
    const pending=checked.get(coverFileId)??publicCover(tx,coverFileId);
    checked.set(coverFileId,pending);
    const url=await pending;
    if(url)return [model.id,url] as const;
   }
  }
  return [model.id,null] as const;
 }));
 return Object.fromEntries(covers);
}
