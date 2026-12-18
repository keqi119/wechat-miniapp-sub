import type {Order} from '@prisma/client';
import {firstCarConfirmations} from './first-car';
import {productVersionInclude} from '../products/types';
import {classifyProduct,packageSources,hasHistoricalListing,verifiedVirtualPlan} from './product';
import {ensure} from '../common/errors';
import {classifyApplication,classifyOrder,luxuryAppId} from './policy';
import type {BusinessKind,CustomerBusinessScope} from './types';
export type ScopedOrder=Order;
type ScopeOptions={includeBlindBox?:boolean};
const canSeeKind=(scope:CustomerBusinessScope,kind:BusinessKind|null,options?:ScopeOptions)=>
 kind==='LUXURY_BLIND_BOX'?options?.includeBlindBox===true&&scope.appId===luxuryAppId:kind!=null&&scope.businessKinds.includes(kind);
export const applicationSource={
 id:true,customerId:true,businessKind:true,originAppId:true,mainCarSnapshot:true,mainCarRequestedMonths:true,luxuryPackageSnapshot:true,vehicleId:true,subscriptionPlanId:true,
 blindBoxPackageSnapshot:true,blindBoxRequest:{select:{id:true,applicationId:true,customerId:true,appId:true,status:true,poolVersionId:true,
  packageHash:true,quoteHash:true,reservationId:true,reservation:{select:{id:true,orderId:true,vehicleId:true,customerId:true,appId:true,poolVersionId:true,packageHash:true}}}},
 subscriptionPlan:{select:{id:true,vehicleId:true,productVersionId:true,listing:true,vehicle:{select:{id:true,modelDefinitionId:true,virtualAcceptanceScopeId:true}},productVersion:{include:{...productVersionInclude,mainCarOffers:{select:{id:true},take:1}}}}}
};
/** Legacy package references have no Prisma relation; resolve a page in one lookup. */
export async function verifyApplicationProducts(tx:any,apps:any[]){
 const linked=apps.filter(app=>app?.subscriptionPlan?.productVersionId);
 const packages=await packageSources(tx,linked.map(app=>app.subscriptionPlan.productVersionId));
 for(const app of linked){
  const plan=app.subscriptionPlan;
  const product=plan.productVersion,refs=packages.get(plan.productVersionId)||[];
  if(plan.vehicle?.virtualAcceptanceScopeId){
   const record=await verifiedVirtualPlan(tx,plan,app);
   plan.scopeProductKind=record&&classifyProduct(product,refs,true)==='STANDARD_SUBSCRIPTION'?'STANDARD_SUBSCRIPTION':null;
   plan.virtualOrderId=record?.orderId??null;
  }else{plan.scopeProductKind=classifyProduct(product,refs,hasHistoricalListing(plan,plan.vehicle));}
 }
 return firstCarConfirmations(tx,linked,luxuryAppId);
}
export async function requireOrderScope(tx:any,scope:CustomerBusinessScope,orderId:string,options?:ScopeOptions):Promise<ScopedOrder>{
 const row=await tx.order.findFirst({where:{id:orderId,customerId:scope.customerId},include:{application:{select:applicationSource}}});
 const confirmations=await verifyApplicationProducts(tx,[row?.application]);
 const kind=row&&classifyOrder(row,confirmations);
 ensure(canSeeKind(scope,kind,options),404,'NOT_FOUND','订单不存在');
 return row;
}
export async function requireApplicationScope(tx:any,scope:CustomerBusinessScope,id:string,options?:ScopeOptions){
 const row=await tx.application.findFirst({where:{id,customerId:scope.customerId},select:applicationSource});
 const confirmations=await verifyApplicationProducts(tx,[row]);
 const kind=classifyApplication(row,confirmations);
 ensure(kind&&canSeeKind(scope,kind,options),404,'NOT_FOUND','申请不存在');
 return kind;
}
export async function scopedOrderIds(tx:any,scope:CustomerBusinessScope,options?:ScopeOptions):Promise<string[]>{
 const rows=await tx.order.findMany({where:{customerId:scope.customerId},select:{id:true,customerId:true,businessKind:true,originAppId:true,finalPlanSnapshot:true,application:{select:applicationSource}}});
 const confirmations=await verifyApplicationProducts(tx,rows.map((row:any)=>row.application));
 return rows.filter((row:any)=>canSeeKind(scope,classifyOrder(row,confirmations),options)).map((row:any)=>row.id);
}
export async function hasActiveApplication(tx:any,customerId:string,kind:import('./types').BusinessKind){
 const rows=await tx.application.findMany({where:{customerId,status:{in:['SUBMITTED','IN_REVIEW','NEEDS_INFO','AWAITING_CONFIRMATION']}},select:applicationSource});
 const confirmations=await verifyApplicationProducts(tx,rows);
 return rows.some((row:any)=>classifyApplication(row,confirmations)===kind);
}
export async function scopedApplicationIds(tx:any,scope:CustomerBusinessScope):Promise<string[]>{
 const rows=await tx.application.findMany({where:{customerId:scope.customerId},select:applicationSource});
 const confirmations=await verifyApplicationProducts(tx,rows);
 return rows.filter((row:any)=>{const kind=classifyApplication(row,confirmations);return kind&&scope.businessKinds.includes(kind);}).map((row:any)=>row.id);
}
