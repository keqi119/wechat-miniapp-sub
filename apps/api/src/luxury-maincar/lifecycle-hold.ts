import {ensure} from '../common/errors';
export async function requireMainCarHold(tx:any,app:any,vehicle:any){
 const hold=await tx.vehicleHold.findUnique({where:{applicationId:app.id}});
 ensure(app.businessKind==='LUXURY_MAINCAR'&&vehicle?.id===app.vehicleId&&vehicle.status==='PUBLISHED'&&!vehicle.reservedOrderId&&hold?.id&&vehicle.holdId===hold.id&&hold.kind==='LUXURY_FIRST_VEHICLE'&&hold.status==='HELD'&&hold.vehicleId===app.vehicleId&&!hold.orderId&&(!hold.expiresAt||hold.expiresAt>new Date()),409,'MAINCAR_HOLD_MISMATCH','首车须由该申请有效预留');
 return hold;
}
export async function consumeMainCarHold(tx:any,app:any,orderId:string){
 await tx.$queryRaw`SELECT id FROM "Vehicle" WHERE id=${app.vehicleId} FOR UPDATE`;
 const order=await tx.order.findUnique({where:{id:orderId}});
 ensure(order?.businessKind==='LUXURY_MAINCAR'&&order.applicationId===app.id&&order.customerId===app.customerId&&order.vehicleId===app.vehicleId,409,'MAINCAR_HOLD_MISMATCH','订单与首车预留不匹配');
 const hold=await requireMainCarHold(tx,app,await tx.vehicle.findUnique({where:{id:app.vehicleId}}));
 const claim=await tx.vehicle.updateMany({where:{id:app.vehicleId,status:'PUBLISHED',reservedOrderId:null,holdId:hold.id},data:{reservedOrderId:orderId,status:'RESERVED',holdId:null,revision:{increment:1}}});
 const consumed=await tx.vehicleHold.updateMany({where:{id:hold.id,applicationId:app.id,vehicleId:app.vehicleId,status:'HELD',orderId:null},data:{orderId,status:'CONSUMED'}});
 ensure(claim.count===1&&consumed.count===1,409,'MAINCAR_HOLD_MISMATCH','首车预留已变化');
}
