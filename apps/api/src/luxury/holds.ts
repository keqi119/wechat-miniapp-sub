import {ensure} from '../common/errors';
/** Shares the existing physical Vehicle.holdId gate with ordinary applications and changes. */
export async function holdLuxuryFirstVehicle(tx:any,application:any){
 const hold=await tx.vehicleHold.create({data:{kind:'LUXURY_FIRST_VEHICLE',applicationId:application.id,vehicleId:application.vehicleId}});
 const claim=await tx.vehicle.updateMany({where:{id:application.vehicleId,status:'PUBLISHED',luxurySupply:{isNot:{excluded:true}},reservedOrderId:null,holdId:null},data:{holdId:hold.id,revision:{increment:1}}});
 ensure(claim.count===1,409,'VEHICLE_UNAVAILABLE','车辆已由其他申请或订单占用');return hold;
}
/** Caller holds Application row; lock the real vehicle before releasing its exact owned hold. */
export async function releaseLuxuryFirstVehicle(tx:any,application:any){
 if(!application.luxuryPackageSnapshot&&!application.mainCarSnapshot)return;
 await tx.$queryRaw`SELECT id FROM "Vehicle" WHERE id=${application.vehicleId} FOR UPDATE`;
 const hold=await tx.vehicleHold.findUnique({where:{applicationId:application.id}});
 if(!hold||hold.status==='RELEASED')return;
 ensure(hold.kind==='LUXURY_FIRST_VEHICLE'&&hold.vehicleId===application.vehicleId&&hold.status==='HELD',409,'LUXURY_HOLD_MISMATCH','首车预留来源不一致');
 const released=await tx.vehicle.updateMany({where:{id:application.vehicleId,holdId:hold.id,reservedOrderId:null},data:{holdId:null,revision:{increment:1}}});
 ensure(released.count===1,409,'LUXURY_HOLD_MISMATCH','车辆预留已变化，不能释放其他订单的车辆');
 await tx.vehicleHold.update({where:{id:hold.id},data:{status:'RELEASED',releasedAt:new Date()}});
}
