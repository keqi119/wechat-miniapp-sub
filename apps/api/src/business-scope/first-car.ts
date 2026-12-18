import type {Prisma} from '@prisma/client';
import {canonicalHash} from '../customers/types';
import {monthlyBillingPolicy} from '../luxury-maincar/monthly-version';
import type {MainCarSnapshot} from '../luxury-maincar/policy';

const selection={
 applicationId:true,customerId:true,originAppId:true,status:true,offerVersionId:true,requestedMonths:true,
 assignedVehicleId:true,assignedAt:true,assignedBy:true,offerSnapshot:true
} as const satisfies Prisma.MainCarRequestSelect;
type Confirmation=Prisma.MainCarRequestGetPayload<{select:typeof selection}>;
export type FirstCarConfirmations=ReadonlyMap<string,Confirmation>;

export function needsFirstCarConfirmation(app:any){
 const snapshot=app?.mainCarSnapshot;
 return app?.businessKind==='LUXURY_MAINCAR'&&snapshot?.stockMode==='MODEL'&&snapshot.billingPolicy===monthlyBillingPolicy&&
  Array.isArray(snapshot.vehicleIds)&&snapshot.vehicleIds.length>0&&!snapshot.vehicleIds.includes(app.vehicleId);
}

// Publication records the stock available then. Only the server's later, unique
// application binding proves which car was approved. Never infer it from today's stock.
export async function firstCarConfirmations(tx:Pick<Prisma.TransactionClient,'mainCarRequest'>,apps:any[],appId:string):Promise<FirstCarConfirmations>{
 const ids=apps.filter(app=>app?.originAppId===appId&&needsFirstCarConfirmation(app)).map(app=>app.id);
 const result=new Map<string,Confirmation>();
 if(!ids.length)return result;
 const rows=await tx.mainCarRequest.findMany({
  where:{applicationId:{in:[...new Set(ids)]},originAppId:appId,status:'FIRST_VEHICLE_CONFIRMED'},select:selection
 });
 for(const row of rows)if(row.applicationId)result.set(row.applicationId,row);
 return result;
}

export function confirmedFirstCar(app:any,snapshot:MainCarSnapshot,confirmations?:FirstCarConfirmations){
 const plan=app.subscriptionPlan,request=confirmations?.get(app.id);
 return needsFirstCarConfirmation(app)&&plan.scopeProductKind==='LUXURY_MAINCAR'&&
  plan.vehicle?.id===app.vehicleId&&!plan.vehicle.virtualAcceptanceScopeId&&
  request?.status==='FIRST_VEHICLE_CONFIRMED'&&!!request.assignedAt&&!!request.assignedBy&&
  request.applicationId===app.id&&request.customerId===app.customerId&&request.originAppId===app.originAppId&&
  request.assignedVehicleId===app.vehicleId&&request.offerVersionId===snapshot.offerVersionId&&
  request.requestedMonths===snapshot.months&&app.mainCarRequestedMonths===snapshot.months&&
  !!request.offerSnapshot&&canonicalHash(request.offerSnapshot)===canonicalHash(snapshot);
}

export function matchesFirstCarContract(order:any){
 const app=order.application,snapshot=app.mainCarSnapshot,source=order.finalPlanSnapshot?.mainCarContractSource;
 if(!source||order.businessKind!==app.businessKind||order.originAppId!==app.originAppId)return false;
 const {sourceHash,...facts}=source;
 return facts.applicationId===app.id&&facts.customerId===app.customerId&&facts.vehicle?.id===app.vehicleId&&
  facts.offerSnapshotHash===snapshot.snapshotHash&&facts.productHash===snapshot.productHash&&
  facts.requestedMonths===app.mainCarRequestedMonths&&sourceHash===canonicalHash(facts);
}
