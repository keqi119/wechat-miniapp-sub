import {HttpException} from '@nestjs/common';
import type {Prisma} from '@prisma/client';
import {ZodError} from 'zod';
import {requireMainCarProductSnapshot} from '../luxury-maincar/offers';
import {buildMainCarSnapshot} from '../luxury-maincar/policy';
import {catalogSnapshot} from '../luxury-maincar/views';
import {currentLuxuryPricingVersionId} from '../products/model-pricing';
import {productVersionInclude} from '../products/types';

export type CandidateOffer=Pick<Prisma.MainCarOfferVersionGetPayload<Record<never,never>>,
 'id'|'offerId'|'version'|'snapshot'|'productVersionId'|'vehicleIds'|'policyDraft'|'modelDefinitionIds'>;
const unique=(a:string[])=>[...new Set(a)];
function policyIds(row:CandidateOffer){
 const data=row.policyDraft as Record<string,unknown>|null;
 return [data?.quarterPolicyDocumentId,data?.monthlyPolicyDocumentId,data?.scenePolicyDocumentId]
  .filter((v):v is string=>typeof v==='string'&&v.length>0);
}

// Forecast only. Each read uses this transaction's product, price family, model and policy versions.
// An expired or changed offer must still fail its original frozen snapshot comparison.
export async function readAnnualOfferSources(tx:Prisma.TransactionClient,rows:CandidateOffer[]){
 const ready=new Map<string,ReturnType<typeof buildMainCarSnapshot>>();
 const usable=rows.flatMap(row=>{
  const snapshot=catalogSnapshot(row);
  return snapshot?[{row,snapshot}]:[];
 });
 if(!usable.length)return ready;
 const [prices,docs,models]=await Promise.all([
  tx.productVersion.findMany({where:{id:{in:unique(usable.map(({row})=>row.productVersionId))}},include:{
   ...productVersionInclude,product:{select:{luxuryPricingModelId:true,
    versions:{where:{businessKind:'LUXURY_MAINCAR'},select:{id:true,status:true,version:true,businessKind:true}}}},
  }}),
  tx.legalDocument.findMany({where:{id:{in:unique(usable.flatMap(({row})=>policyIds(row)))}}}),
  tx.modelDefinition.findMany({where:{id:{in:unique(usable.flatMap(({row})=>row.modelDefinitionIds))}},
   select:{id:true,brand:true,name:true,modelYear:true}}),
 ]);
 const byPrice=new Map(prices.map(p=>[p.id,p]));
 const byDoc=new Map(docs.map(d=>[d.id,d]));
 const byModel=new Map(models.map(m=>[m.id,m]));
 for(const {row,snapshot} of usable){
  const price=byPrice.get(row.productVersionId),family=price?.product;
  if(!price||price.status!=='PUBLISHED'||!family)continue;
  if(family.luxuryPricingModelId&&(family.luxuryPricingModelId!==price.modelDefinitionIds[0]||
   currentLuxuryPricingVersionId(family.versions)!==price.id))continue;
  const sources=unique(policyIds(row)).flatMap(id=>byDoc.get(id)??[]);
  const vehicles=unique(row.modelDefinitionIds).flatMap(id=>byModel.get(id)??[]);
  try{
   const recomputed=buildMainCarSnapshot(row,requireMainCarProductSnapshot(price),sources,vehicles,snapshot.sceneModels??[]);
   if(recomputed.snapshotHash===snapshot.snapshotHash)ready.set(row.id,snapshot);
  }catch(error){
   if(error instanceof ZodError||error instanceof HttpException&&[400,403,404,409].includes(error.getStatus()))continue;
   throw error;
  }
 }
 return ready;
}
