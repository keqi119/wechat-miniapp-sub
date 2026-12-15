import {profileSlots,validProfileFile} from '../customers/profile';
import {miniappRegistry} from '../integrations/miniapp-config';
import {fail} from '../common/errors';
import {luxuryAppId,requireBusinessKind} from './policy';
import {requireApplicationScope,requireOrderScope,scopedApplicationIds,scopedOrderIds} from './repository';
import type {CustomerBusinessScope} from './types';

const models:Record<string,string>={
 contracts:'contract',bills:'bill',deposits:'depositEntry',entitlements:'entitlement',services:'serviceRequest',mileages:'mileage',handovers:'handover',
 'usage-periods':'usagePeriod','offline-archives':'documentArchive','electronic-documents':'electronicSigningTask',
 'order-changes':'orderChange','order-renewals':'orderChange','swap-credit-purchases':'swapCreditPurchase',
 'swap-fact-settlements':'swapFactSettlement','return-settlements':'returnSettlement',cancellations04:'orderPreDeliveryCancellation',terminations:'orderTermination'
};
function missing():never{return fail(404,'NOT_FOUND','记录不存在');}
export async function requireFileScope(tx:any,scope:CustomerBusinessScope,id:string,readingSegment?:string){
 const file=await tx.storedFile.findUnique({where:{id},select:{customerId:true,purpose:true,originAppId:true,sha256:true,mimeType:true}});
 if(!file||file.customerId&&file.customerId!==scope.customerId)return missing();
 if(validProfileFile(file,scope.customerId)){
  const customer=await tx.customer.findUnique({where:{id:scope.customerId},select:{profile:true}});
  const profile=customer?.profile;
  if(profileSlots.some(slot=>profile?.[slot+'FileId']===id)||Array.isArray(profile?.fileIds)&&profile.fileIds.includes(id))return;
 }
 if(file.originAppId!=null&&file.originAppId!==scope.appId)return missing();
 const sources=await Promise.all([
  tx.contract.findMany({where:{OR:[{signedFileId:id},{sourceFileId:id}]},select:{orderId:true}}),
  tx.handover.findMany({where:{OR:[{fileIds:{has:id}},{responseFileIds:{has:id}},{signedFileId:id}]},select:{orderId:true,customerId:true,blindBoxAllocationId:true,designationTransfer:{select:{id:true}},status:true}}),
  tx.bill.findMany({where:{evidenceFileIds:{has:id}},select:{orderId:true}}),
  tx.mileage.findMany({where:{fileIds:{has:id}},select:{orderId:true,customerId:true,segmentId:true}}),
  tx.serviceRequest.findMany({where:{fileIds:{has:id}},select:{orderId:true}})
 ]);
 const ids=[...new Set<string>(sources.flat().map(row=>row.orderId))];
 if(ids.length){
  for(const orderId of ids){
   const handovers=sources[1].filter((h:any)=>h.orderId===orderId);
   const onlyHandoverEvidence=sources.every((rows:any[],i:number)=>i===1||!rows.some(row=>row.orderId===orderId));
   // Replaying a meter submission reuses its own photo. This permission does
   // not follow the file to another segment, download or evidence category.
   const ownMeter=!!readingSegment&&file.purpose==='mileage'&&file.originAppId===scope.appId&&
    file.customerId===scope.customerId&&sources[3].length>0&&sources.every((rows:any[],i:number)=>
     i===3?rows.every(r=>r.orderId===orderId&&r.customerId===scope.customerId&&r.segmentId===readingSegment):!rows.length);
   const includeBlindBox=ownMeter||onlyHandoverEvidence&&handovers.length>0&&handovers.every((h:any)=>(h.blindBoxAllocationId||h.designationTransfer?.id)&&h.customerId===scope.customerId&&h.status!=='DRAFT');
   await requireOrderScope(tx,scope,orderId,{includeBlindBox});
  }
  return;
 }
 if(file.purpose==='technical-acceptance'){requireBusinessKind(scope,'STANDARD_SUBSCRIPTION');return;}
 if(file.customerId===scope.customerId&&file.originAppId===scope.appId)return;
 return missing();
}
async function linkedOrder(tx:any,scope:CustomerBusinessScope,category:string,id:string){
 if(category==='payments'||category==='refunds'){
  const include=category==='payments'?{bill:true}:{payment:{include:{bill:true}}};
  const row=await tx[category==='payments'?'payment':'refund'].findUnique({where:{id},include});
  if(!row||row.customerId!==scope.customerId)return null;
  if(category==='payments'&&(row.appId??miniappRegistry().legacyAppId)!==scope.appId)return null;
  return category==='payments'?row.bill?.orderId:row.payment?.bill?.orderId;
 }
 if(category==='usage-segments'){
  const row=await tx.usageSegment.findUnique({where:{id},select:{period:{select:{orderId:true}}}});
  return row?.period?.orderId;
 }
 const model=Object.hasOwn(models,category)?models[category]:null;
 return model?(await tx[model].findUnique({where:{id},select:{orderId:true}}))?.orderId:null;
}
async function checkResource(tx:any,scope:CustomerBusinessScope,category:string,id:string,includeBlindBox=false){
 if(category==='applications')return requireApplicationScope(tx,scope,id,{includeBlindBox});
 if(category==='files')return requireFileScope(tx,scope,id);
 if(category==='notifications'){
  const row=await tx.notification.findFirst({where:{id,customerId:scope.customerId}});
  if(!row||!(await visibleNotification(tx,scope,row)))return missing();
  return;
 }
 const orderId=category==='orders'?id:await linkedOrder(tx,scope,category,id);
 if(!orderId)return missing();
 await requireOrderScope(tx,scope,orderId,{includeBlindBox});
}
// The subscription order is served by its own workspace. Only personal issued
// bills and their payment receipts share the record viewer with other products.
function financialRecord(scope:CustomerBusinessScope,category:string){
 return scope.appId===luxuryAppId&&(category==='bills'||category==='payments');
}
async function visibleNotification(tx:any,scope:CustomerBusinessScope,row:any){
 const type=row.resourceType,id=row.resourceId;
 if((type==='luxury-blind-box-pause'||type==='luxury-draw-expiry'||type==='luxury-draw-maturity')&&id)return scope.appId===luxuryAppId&&!!await tx.order.findFirst({
  where:{id,customerId:scope.customerId,originAppId:scope.appId,businessKind:'LUXURY_BLIND_BOX'},select:{id:true},
 });
 if(!type||!id||!['orders','applications','payments','refunds',...Object.keys(models)].includes(type))return false;
 try{await checkResource(tx,scope,type,id,financialRecord(scope,type)||type==='handovers'&&await blindBoxHandoverVisible(tx,scope,id));return true;}
 catch(error:any){if(error.getStatus?.()===404)return false;throw error;}
}
async function blindBoxHandoverVisible(tx:any,scope:CustomerBusinessScope,id:string){
 return scope.appId===luxuryAppId&&!!await tx.handover.findFirst({where:{id,customerId:scope.customerId,OR:[{blindBoxAllocationId:{not:null}},{designationTransfer:{isNot:null}}],status:{not:'DRAFT'}},select:{id:true}});
}
export async function scopedRecordWhere(tx:any,scope:CustomerBusinessScope,type:string){
 if(type==='applications')return {id:{in:await scopedApplicationIds(tx,scope)}};
 if(type==='notifications'){
  const notes=await tx.notification.findMany({where:{customerId:scope.customerId},select:{id:true,resourceId:true,resourceType:true}});
  const allowed=[];for(const row of notes)if(await visibleNotification(tx,scope,row))allowed.push(row.id);
  return {id:{in:allowed}};
 }
 const ids=await scopedOrderIds(tx,scope,{includeBlindBox:financialRecord(scope,type)});
 if(type==='orders')return {id:{in:ids}};
 if(type==='payments')return {OR:[{appId:scope.appId},...(scope.appId===miniappRegistry().legacyAppId?[{appId:null}]:[])],bill:{orderId:{in:ids},customerId:scope.customerId}};
 return {orderId:{in:ids}};
}
export async function assertBusinessRoute(tx:any,scope:CustomerBusinessScope,path:string,request:any){
 // Express routes are case-insensitive. Decode identifiers once, just like route parameters.
 const parts=path.split('/').filter(Boolean).map(p=>{try{return decodeURIComponent(p);}catch{return missing();}});
 const category=parts[1]?.toLowerCase(),id=parts[2];
 if(category==='luxury'||category==='maincar'){requireBusinessKind(scope,'LUXURY_MAINCAR');return;}
 // These rails recheck scope in their own service and do not project the reserved fallback vehicle.
 const creditAction=category==='applications'&&!!id&&(
  parts.length===4&&['credit-review','credit-consent'].includes(parts[3]?.toLowerCase())||
  parts.length===5&&parts[3]?.toLowerCase()==='credit-consent'&&parts[4]?.toLowerCase()==='withdraw'
 );
 const handoverAction=category==='handovers'&&id&&(parts.length===3||parts.length===4&&['confirm','object'].includes(parts[3]?.toLowerCase()));
 const blindBoxHandover=handoverAction&&await blindBoxHandoverVisible(tx,scope,id);
 const readingSegment=category==='usage-segments'&&parts.length===4&&parts[3]?.toLowerCase()==='readings'&&
  request.method==='POST'&&scope.appId===luxuryAppId?id:undefined;
 const includeBlindBox=!!readingSegment||!!blindBoxHandover||creditAction||category==='electronic-documents'||
  category==='bills'&&parts.length===4&&parts[3]?.toLowerCase()==='pay'||
  category==='payments'&&(parts.length===3||parts.length===4&&parts[3]?.toLowerCase()==='close');
 if(['technical-acceptances','virtual-acceptance'].includes(category)||category==='applications'&&!id)requireBusinessKind(scope,'STANDARD_SUBSCRIPTION');
 if(category==='records'&&parts[3])await checkResource(tx,scope,id,parts[3],parts.length===4&&financialRecord(scope,id));
 else if(category==='electronic-documents'&&id?.toLowerCase()==='workspace')await checkResource(tx,scope,'orders',parts[3],includeBlindBox);
 else if(id&&(['orders','applications','files','payments','refunds','notifications','usage-segments'].includes(category)||Object.hasOwn(models,category)))await checkResource(tx,scope,category,id,includeBlindBox);
 for(const value of [request.body?.orderId,request.query?.orderId])if(value!=null){
  if(typeof value!=='string')return missing();
  await requireOrderScope(tx,scope,value,{includeBlindBox:category==='electronic-documents'});
 }
 const profileFiles=category==='profile'?profileSlots.map(slot=>request.body?.[slot+'FileId']).filter(id=>id!=null):[];
 const files=[...profileFiles,...(Array.isArray(request.body?.fileIds)?request.body.fileIds:[]),...(Array.isArray(request.body?.profile?.fileIds)?request.body.profile.fileIds:[]),...(Array.isArray(request.body?.evidenceFileIds)?request.body.evidenceFileIds:[])];
 for(const id of new Set(files)){if(typeof id!=='string')return missing();await requireFileScope(tx,scope,id,readingSegment);}
}
