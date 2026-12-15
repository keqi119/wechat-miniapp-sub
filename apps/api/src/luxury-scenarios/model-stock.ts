import {HttpException} from '@nestjs/common';
import type {Prisma} from '@prisma/client';
import {ZodError} from 'zod';
import {canonicalHash} from '../customers/types';
import {requireMainCarProductSnapshot} from '../luxury-maincar/product-source';
import type {MainCarSnapshot} from '../luxury-maincar/policy';
import {supplyLink} from '../luxury-maincar/stock-link';
import {productVersionInclude} from '../products/types';
import {publicationReadiness} from '../vehicles/publish-readiness';

type Tx=Prisma.TransactionClient;
type Car={id:string;modelDefinitionId:string|null};

/** Callers verify the offer scope, vehicle facts and exact dates separately.
 * A previously stopped listing is not a missing listing. Never create one on a read. */
export async function sceneModelLinks(tx:Tx,snapshot:MainCarSnapshot,cars:Car[]){
 const allowed=new Map<string,'ACTIVE'|'PREVIOUS'|'MISSING'>();
 if(snapshot.stockMode!=='MODEL'||!cars.length)return allowed;
 const price=await tx.productVersion.findUnique({where:{id:snapshot.productVersionId},
  include:{...productVersionInclude,product:{select:{luxuryPricingModelId:true}}}});
 if(!price||!price.product||price.product.luxuryPricingModelId&&price.product.luxuryPricingModelId!==price.modelDefinitionIds[0])return allowed;
 try{
  if(canonicalHash(requireMainCarProductSnapshot(price))!==snapshot.productHash)return allowed;
 }catch(error){
  if(error instanceof ZodError||error instanceof HttpException&&[400,403,404,409].includes(error.getStatus()))return allowed;
  throw error;
 }
 const links=await tx.vehicleListing.findMany({where:{vehicleId:{in:cars.map(v=>v.id)},productVersion:{productId:price.productId}},
  select:{vehicleId:true,productVersionId:true,status:true,visible:true,subscriptionPlan:{select:{active:true}},productVersion:{select:{version:true,status:true}}}});
 for(const car of cars){
  if(!car.modelDefinitionId||!snapshot.modelDefinitionIds.includes(car.modelDefinitionId)||!price.modelDefinitionIds.includes(car.modelDefinitionId))continue;
  const link=supplyLink(price,links.filter(l=>l.vehicleId===car.id));
  if(link==='DRAFT'||link==='STOPPED')continue;
  const ready=await publicationReadiness(tx,car.id);
  if(ready.checks.some(c=>c.required&&!c.passed&&c.key!=='PRODUCT'&&c.key!=='CONDITION'))continue;
  allowed.set(car.id,link);
 }
 return allowed;
}
