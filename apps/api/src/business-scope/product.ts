import {HttpException} from '@nestjs/common';
import {ZodError} from 'zod';
import {requireCurrentVirtualScope} from '../virtual-acceptance/scope';
import {canonicalHash} from '../customers/types';
import {assertLuxuryProduct} from '../luxury/policy';
import {validateListingSource,versionSnapshot} from '../products/snapshot';
import type {BusinessKind} from './types';

export function classifyProduct(product:any,packages:any[],verifiedOrdinaryListing:boolean):BusinessKind|null{
 if(!product)return null;
 const kind=product.businessKind;
 if(packages.length){
  if(kind!=null&&kind!=='LUXURY_LEGACY'||product.mainCarOffers?.length)return null;
  try{
   const current=versionSnapshot(product);
   for(const row of packages){
    const snapshot=row.snapshot;
    if(!snapshot||row.productVersionId!==product.id||snapshot.packageVersionId!==row.id||snapshot.packageId!==row.packageId||
        snapshot.version!==row.version||canonicalHash(snapshot.vehicleIds)!==canonicalHash(row.vehicleIds))return null;
    assertLuxuryProduct(snapshot,current);
   }
  }catch{return null;}
  return 'LUXURY_LEGACY';
 }
 if(product.mainCarOffers?.length&&kind!=='LUXURY_MAINCAR')return null;
 if(kind==='STANDARD_SUBSCRIPTION'||kind==='LUXURY_MAINCAR'||kind==='LUXURY_LEGACY')return kind;
 return kind==null&&verifiedOrdinaryListing?'STANDARD_SUBSCRIPTION':null;
}
export function hasVerifiedListing(plan:any,vehicle:any):boolean{
 try{validateListingSource(plan.listing,plan.productVersion,vehicle,plan);return true;}catch{return false;}
}
/** Retiring a product or withdrawing the listing cannot invalidate its frozen historical provenance. */
export function hasHistoricalListing(plan:any,vehicle:any):boolean{
 if(hasVerifiedListing(plan,vehicle))return true;
 const listing=plan?.listing,product=plan?.productVersion;
 if(!listing||!product||!['RETIRED','SUSPENDED'].includes(product.status)||listing.source!=='EXPLICIT'||
    !listing.productSourceHash||!listing.snapshot||listing.subscriptionPlanId!==plan.id||listing.vehicleId!==vehicle?.id||
    plan.vehicleId!==vehicle?.id||plan.productVersionId!==product.id||listing.productVersionId!==product.id)return false;
 try{return canonicalHash(listing.snapshot)===listing.productSourceHash&&canonicalHash(versionSnapshot(product))===listing.productSourceHash;}catch{return false;}
}
export async function verifiedVirtualPlan(tx:any,plan:any,application?:{id:string;customerId:string}){
 if(!plan.vehicle?.virtualAcceptanceScopeId||plan.vehicle.id!==plan.vehicleId||plan.listing!=null)return null;
 try{
  const record=await requireCurrentVirtualScope(tx,{vehicleId:plan.vehicleId,customerId:application?.customerId,applicationId:application?.id,action:'BUSINESS_SCOPE'});
  return record?.id===plan.vehicle.virtualAcceptanceScopeId&&record.productVersionId===plan.productVersionId?record:null;
 }catch(error){
  if(error instanceof HttpException&&[400,403,409].includes(error.getStatus())||error instanceof ZodError||error instanceof SyntaxError)return null;
  throw error;
 }
}
export async function packageSources(tx:any,versionIds:string[]){
 const ids=[...new Set(versionIds)].filter(Boolean);
 const groups=new Map<string,any[]>();
 if(ids.length){
  const rows=await tx.luxuryPackageVersion.findMany({where:{productVersionId:{in:ids}},select:{id:true,packageId:true,version:true,productVersionId:true,vehicleIds:true,snapshot:true}});
  for(const row of rows){const entries=groups.get(row.productVersionId)||[];entries.push(row);groups.set(row.productVersionId,entries);}
 }
 return groups;
}
export async function ordinaryVehicles(tx:any,vehicles:any[]){
 const sources=await packageSources(tx,vehicles.flatMap(v=>(v.plans||[]).map((p:any)=>p.productVersionId)));
 return vehicles.map(v=>({...v,plans:(v.plans||[]).filter((plan:any)=>
  classifyProduct(plan.productVersion,sources.get(plan.productVersionId)||[],hasVerifiedListing(plan,v))==='STANDARD_SUBSCRIPTION'
 )}));
}
