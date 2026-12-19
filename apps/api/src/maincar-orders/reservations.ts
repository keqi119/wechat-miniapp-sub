import {ensure} from '../common/errors';
import {audit} from '../common/data';
import {shanghaiDay} from '../usage/rules';

export const pending=['PENDING_REVIEW','NEEDS_INFO'];
export async function lockCheckout(tx:any,id:string,customerId?:string,appId?:string){
 await tx.$queryRaw`SELECT id FROM "MainCarCheckout" WHERE id=${id} FOR UPDATE`;
 const row=await tx.mainCarCheckout.findFirst({where:{id,...(customerId?{customerId,originAppId:appId}:{})}});
 ensure(row,404,'NOT_FOUND','订单不存在');
 return row;
}
export function currentOrder(row:any,revision:number,allowed=pending){
 ensure(row.revision===revision,409,'REVISION_CONFLICT','订单状态已更新，请重新核对');
 ensure(allowed.includes(row.phase)&&row.orderId===null&&row.applicationId===null,409,'ORDER_STATE','订单状态已变化');
}
export async function reserveVehicle(tx:any,row:any){
 const hold=await tx.vehicleHold.create({data:{kind:'MAINCAR_CHECKOUT',vehicleId:row.vehicleId,checkoutId:row.id,expiresAt:row.expiresAt}});
 const saved=await tx.vehicle.updateMany({where:{id:row.vehicleId,holdId:null,reservedOrderId:null,status:'PUBLISHED',
  catalogPublished:true,luxurySupply:{isNot:{excluded:true}},virtualAcceptanceScopeId:null},data:{holdId:hold.id,revision:{increment:1}}});
 ensure(saved.count===1,409,'VEHICLE_UNAVAILABLE','所选车辆已被占用，请重新核对档期');
 return hold;
}
// A mismatch can be displayed only before anything has changed. Once the
// vehicle is cleared, any failure must escape and roll back the transaction.
async function releaseIfCurrent(tx:any,row:any,now:Date){
 currentOrder(row,row.revision);
 await tx.$queryRaw`SELECT id FROM "Vehicle" WHERE id=${row.vehicleId} FOR UPDATE`;
 const hold=await tx.vehicleHold.findUnique({where:{checkoutId:row.id}});
 if(!hold)return '缺少本单的车辆预留记录，请核对';
 if(hold.vehicleId!==row.vehicleId||hold.kind!=='MAINCAR_CHECKOUT'||hold.orderId||hold.applicationId)
  return '预留来源与本单不一致，请人工核对';
 if(hold.status!=='HELD')return '车辆预留状态已变化，请人工核对';
 if(+hold.expiresAt!==+row.expiresAt)return '订单与车辆预留的截止时间不一致，请核对';
 const vehicle=await tx.vehicle.updateMany({where:{id:row.vehicleId,holdId:hold.id,reservedOrderId:null},
  data:{holdId:null,revision:{increment:1}}});
 if(vehicle.count===0)return '实车占用与本单预留不一致，请人工核对';
 ensure(vehicle.count===1,409,'MAINCAR_HOLD_MISMATCH','实车占用已变化，不能释放其他订单的车辆');
 await tx.vehicleHold.update({where:{id:hold.id,status:'HELD'},data:{status:'RELEASED',releasedAt:now}});
}
export async function releasePending(tx:any,row:any,now:Date){
 const issue=await releaseIfCurrent(tx,row,now);
 if(issue)ensure(false,409,'MAINCAR_HOLD_MISMATCH',issue);
}
export async function expireOne(tx:any,row:any,now=new Date(),mode:'STRICT'|'DISPLAY'='STRICT'){
 if(!pending.includes(row.phase)||row.expiresAt>now)return row;
 const issue=await releaseIfCurrent(tx,row,now);
 if(issue){
  ensure(mode==='DISPLAY',409,'MAINCAR_HOLD_MISMATCH',issue);
  return {...row,releaseReview:issue};
 }
 const expired=await tx.mainCarCheckout.update({where:{id:row.id,revision:row.revision},
  data:{phase:'EXPIRED',revision:{increment:1},reason:'审核预留已到期，车辆已释放'}});
 await audit(tx,'SYSTEM','EXPIRE','maincar-orders',row.id,{expiresAt:row.expiresAt,revision:row.revision},'SYSTEM');
 return expired;
}
export async function expirePending(tx:any,where:any={},now=new Date()){
 const rows=await tx.mainCarCheckout.findMany({where:{...where,phase:{in:pending},expiresAt:{lte:now}},
  select:{id:true},orderBy:[{expiresAt:'asc'},{id:'asc'}],take:30});
 let count=0;
 for(const item of rows){
  const row=await lockCheckout(tx,item.id);
  if((await expireOne(tx,row,now)).phase==='EXPIRED')count++;
 }
 return count;
}
export const isReviewable=(row:any,now=new Date())=>pending.includes(row.phase)&&row.expiresAt>now&&row.requestedStartDate>=shanghaiDay(now);
