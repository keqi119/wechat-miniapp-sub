import {resourceHref} from '../modules/navigation';

export type PublishBlocker={code:string;message:string};
export type OfferPublishChecks={
 offerVersionId:string;
 revision:number;
 latest:boolean;
 canPublish?:boolean;
 independentReviewer?:boolean;
 sourceBlockers:PublishBlocker[];
 vehicles:{id:string;blockers:PublishBlocker[]}[];
};

export function verifyOfferPublishChecks(result:OfferPublishChecks,offerId:string,vehicleIds:string[]){
 const validBlockers=(values:unknown):values is PublishBlocker[]=>Array.isArray(values)&&values.every(blocker=>
  blocker&&typeof blocker.code==='string'&&!!blocker.code&&typeof blocker.message==='string'&&!!blocker.message);
 const canPublish=result?.canPublish===undefined?result?.independentReviewer:result.canPublish;
 if(result?.offerVersionId!==offerId||!Number.isSafeInteger(result.revision)||result.revision<0||
  typeof result.latest!=='boolean'||typeof canPublish!=='boolean'||!validBlockers(result.sourceBlockers)||
  !Array.isArray(result.vehicles)||result.vehicles.some(row=>!row||typeof row.id!=='string'||!validBlockers(row.blockers)))
  throw Error('商品发布校验结果无效，请重新读取');
 if(result.vehicles.length!==vehicleIds.length||new Set(result.vehicles.map(row=>row.id)).size!==vehicleIds.length||
  !result.vehicles.every(row=>vehicleIds.includes(row.id)))
  throw Error('商品履约车辆已变化，请刷新版本后重新核对');
 return {...result,canPublish};
}

export function vehicleBlockerLink(vehicleId:string,productVersionId:string,blocker:PublishBlocker,ownerId?:string){
 if(blocker.code==='PARTNER_INFO')return {href:resourceHref('vehicles',vehicleId,'documents'),action:'核对合作方资料'};
 if(blocker.code==='PHOTOS')return {href:resourceHref('vehicles',vehicleId,'photos'),action:'补车辆照片'};
 if(blocker.code==='BAAS')return {href:resourceHref('vehicles',vehicleId,'battery-baas'),action:'核对电池资料'};
 if(/COOPERATION|AGREEMENT|LESSOR|OWNER/.test(blocker.code))
  return {href:ownerId?resourceHref('partners',ownerId,'agreements'):'#partners',action:'核对合作协议'};
 if(/MISMATCH|CONDITION/.test(blocker.code))
  return {href:resourceHref('vehicles',vehicleId,'inspection'),action:'核对车况'};
 if(/PLAN|PRODUCT|LISTING|STOCK_DISABLED/.test(blocker.code))
  return {href:resourceHref('vehicles',vehicleId,'listing')+'&'+new URLSearchParams({
   productLine:'LUXURY_MAINCAR',g_productVersionId:productVersionId
  }),action:blocker.code==='MAINCAR_STOCK_DISABLED'?'核对共享车源':'核对履约方案'};
 return {href:resourceHref('vehicles',vehicleId,'overview'),action:'核对车辆档案'};
}
