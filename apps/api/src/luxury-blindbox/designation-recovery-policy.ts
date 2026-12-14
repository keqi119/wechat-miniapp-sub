import {ensure} from '../common/errors';
import type {PoolModel,StockVehicle} from './candidates';

export function selectRecoveryInventory(scope:PoolModel[],stock:StockVehicle[],priorModelKey:string,currentId:string){
 const original=scope.find(item=>item.key===priorModelKey);
 ensure(original&&currentId,409,'BLIND_BOX_RETURN_MODEL','返程须核对签约套餐与原确认车型');
 const members=new Set(scope.flatMap(item=>item.years.map(year=>year.modelId)));
 const eligible=stock.filter(v=>v.id!==currentId&&members.has(v.modelId));
 ensure(eligible.length,409,'BLIND_BOX_RETURN_SHORTAGE','套餐内暂无符合返程条件的车辆，请核对车源及返程保障');
 const preferred=eligible.filter(v=>original.years.some(year=>year.modelId===v.modelId));
 return preferred.length?{kind:'ORIGINAL_MODEL' as const,vehicles:preferred}:{kind:'PACKAGE_REDRAW' as const,vehicles:eligible};
}

export function returnWindow(due:Date,segmentEnd:Date,receipt:Date|null,signedEnd=+segmentEnd){
 const startsAt=new Date(Math.max(+due,receipt?+receipt:+due));
 const endsAt=new Date(Math.min(+segmentEnd,signedEnd,+startsAt+720*3600000));
 ensure(startsAt<endsAt,409,'BLIND_BOX_RETURN_WINDOW','当前用车段已结束，请按实际收车办理本段结算');
 return {startsAt,endsAt};
}

export type ExchangeHead={vehicleId:string;returnedAt:Date|null;count:number;assignmentId:string|null};
type Prior={id:string;vehicleId:string;segmentReservationId:string;returnedAt:Date|null;returnKind:string|null};
export function requireRecoveryBridge(previous:Prior,middle:ExchangeHead|null|undefined,
 target:{vehicleId:string;segmentId:string;sourceKey:string;at:Date}){
 ensure(previous.returnKind==='EXCHANGE_RETURN'&&previous.returnedAt&&previous.segmentReservationId===target.segmentId&&
  target.sourceKey==='recovery:'+previous.id&&middle?.count===1&&middle.returnedAt&&middle.assignmentId===null&&
  middle.vehicleId!==previous.vehicleId&&middle.vehicleId!==target.vehicleId&&
  previous.returnedAt<=middle.returnedAt&&middle.returnedAt<=target.at,
  409,'BLIND_BOX_RECOVERY_RECEIPT','请核对原车和指定车的实际交还凭据，再交付本段返程车辆');
}
