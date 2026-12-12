import type {BlindBoxPackageSnapshot} from './package-policy';
import type {StockVehicle} from './candidates';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {periods,shanghaiDay} from '../usage/rules';

export const blindBoxKind='LUXURY_BLIND_BOX';
export type BlindBoxReservationOwner={customerId:string;appId:string};
type Window={startsAt:Date;endsAt:Date};
export type BlindBoxReserveInput={poolVersionId:string;packageHash:string;vehicleId:string;segmentMonths:number;startsAt:Date;expiresAt:Date;idempotencyKey:string};
type Draft=BlindBoxReservationOwner&BlindBoxReserveInput&Window&{ruleVersionId:string;requestHash:string;packageSnapshot:BlindBoxPackageSnapshot;supplySnapshot:StockVehicle};
type Terminal='EXPIRED'|'CANCELLED';
export type BlindBoxReservation=Draft&{id:string;holdId:string;status:'HELD'|'PROMOTED'|Terminal;revision:number;orderId:string|null;allocationId:string|null};
export type BlindBoxPromotionProof={contractId:string;paidBillIds:string[];paymentIds:string[];signedFileId:string;archiveVersionId:string};
export interface BlindBoxReservationStore{
 lockOrder(orderId:string):Promise<void>;
 findRequest(owner:BlindBoxReservationOwner,key:string):Promise<BlindBoxReservation|null>;
 readReservation(id:string):Promise<BlindBoxReservation|null>;
 lockReservation(id:string,owner?:BlindBoxReservationOwner):Promise<BlindBoxReservation|null>;
 readPublishedPackage(versionId:string):Promise<BlindBoxPackageSnapshot>;
 lockEligibleStock(vehicleId:string,snapshot:BlindBoxPackageSnapshot,window:Window,now:Date):Promise<StockVehicle|null>;
 createReservation(row:Draft):Promise<BlindBoxReservation>;
 requireHeldStock(row:BlindBoxReservation,now:Date):Promise<void>;
 verifyOrderSource(row:BlindBoxReservation,orderId:string):Promise<boolean>;
 bindOrder(row:BlindBoxReservation,orderId:string):Promise<BlindBoxReservation>;
 hasUnresolvedOrderFunds(row:BlindBoxReservation):Promise<boolean>;
 verifyPromotionProof(row:BlindBoxReservation,now:Date):Promise<BlindBoxPromotionProof|null>;
 release(row:BlindBoxReservation,status:Terminal,now:Date):Promise<BlindBoxReservation>;
 promote(row:BlindBoxReservation,proof:BlindBoxPromotionProof,now:Date):Promise<BlindBoxReservation>;
}

export function blindBoxReservationOrderSource(row:BlindBoxReservation){
 return {
  id:row.id,poolVersionId:row.poolVersionId,packageHash:row.packageHash,ruleVersionId:row.ruleVersionId,segmentMonths:row.segmentMonths,
  startsAt:row.startsAt.toISOString(),endsAt:row.endsAt.toISOString(),holdId:row.holdId,
 };
}

export async function createBlindBoxReservation(store:BlindBoxReservationStore,owner:BlindBoxReservationOwner,input:BlindBoxReserveInput,now:Date){
 const {customerId,appId}=owner;
 const {poolVersionId,packageHash,vehicleId,segmentMonths,startsAt,expiresAt,idempotencyKey}=input;
 ensure(customerId.trim()&&appId.trim()&&poolVersionId.trim()&&vehicleId.trim()&&idempotencyKey===idempotencyKey.trim()&&
  idempotencyKey.length>=8&&idempotencyKey.length<=100&&/^[a-f0-9]{64}$/.test(packageHash)&&
  [startsAt,expiresAt,now].every(date=>date instanceof Date&&Number.isFinite(+date))&&Number.isInteger(segmentMonths),
  400,'BLIND_BOX_RESERVATION_INPUT','盲盒预留的档期或来源不完整');
 const requestHash=canonicalHash({poolVersionId,packageHash,vehicleId,segmentMonths,startsAt:startsAt.toISOString(),expiresAt:expiresAt.toISOString()});
 const existing=await store.findRequest({customerId,appId},idempotencyKey);
 if(existing){
  ensure(existing.requestHash===requestHash,409,'IDEMPOTENCY_CONFLICT','该请求标识已提交不同的预留资料');
  return existing;
 }
 const packageSnapshot=await store.readPublishedPackage(poolVersionId);
 ensure(packageSnapshot.snapshotHash===packageHash,409,'BLIND_BOX_PACKAGE_CHANGED','盲盒包版本已更新，请重新核对');
 ensure(now<expiresAt&&expiresAt<=startsAt&&segmentMonths>=packageSnapshot.minimumSegmentMonths&&segmentMonths<=packageSnapshot.validityMonths,
  400,'BLIND_BOX_RESERVATION_WINDOW','预留有效期和启用月数须在可办理的完整用车档期内');
 const day=shanghaiDay(startsAt);
 const endDay=periods(day,segmentMonths).at(-1)!.endDate;
 // Keep the confirmed Shanghai handover time while clamping short months.
 const endsAt=new Date(+startsAt+(+endDay-+new Date(day)));
 const supplySnapshot=await store.lockEligibleStock(vehicleId,packageSnapshot,{startsAt,endsAt},now);
 ensure(supplySnapshot?.id===vehicleId,409,'BLIND_BOX_NO_STOCK','该实车无法履行本次完整档期，请重核车源');
 return store.createReservation({
  customerId,appId,poolVersionId,packageHash,vehicleId,segmentMonths,startsAt,endsAt,expiresAt,idempotencyKey,requestHash,
  packageSnapshot,supplySnapshot,ruleVersionId:packageSnapshot.ruleVersionId,
 });
}

export async function bindBlindBoxReservationOrder(store:BlindBoxReservationStore,owner:BlindBoxReservationOwner,id:string,orderId:string,revision:number,now:Date){
 await store.lockOrder(orderId);
 const row=await store.lockReservation(id,owner);
 ensure(row,404,'NOT_FOUND','盲盒预留不存在');
 if(row.orderId===orderId)return row;
 ensure(row.status==='HELD'&&now<row.expiresAt,409,'BLIND_BOX_RESERVATION_CLOSED','盲盒预留已截止或结束');
 ensure(row.revision===revision,409,'REVISION_CONFLICT','盲盒预留已更新，请重新核对');
 ensure(!row.orderId&&await store.verifyOrderSource(row,orderId),409,'BLIND_BOX_ORDER_SOURCE','订单不属于该盲盒预留');
 await store.requireHeldStock(row,now);
 return store.bindOrder(row,orderId);
}

export async function expireBlindBoxReservation(store:BlindBoxReservationStore,id:string,now:Date){
 const prior=await store.readReservation(id);
 if(!prior||prior.status!=='HELD'||now<prior.expiresAt)return prior;
 if(prior.orderId)await store.lockOrder(prior.orderId);
 const row=await store.lockReservation(id);
 if(!row||row.status!=='HELD'||now<row.expiresAt||row.orderId!==prior.orderId)return row;
 if(row.orderId&&await store.hasUnresolvedOrderFunds(row))return row;
 return store.release(row,'EXPIRED',now);
}

export async function cancelBlindBoxReservation(store:BlindBoxReservationStore,owner:BlindBoxReservationOwner,id:string,revision:number,now:Date){
 const row=await store.lockReservation(id,owner);
 ensure(row,404,'NOT_FOUND','盲盒预留不存在');
 if(row.status==='CANCELLED'||row.status==='EXPIRED')return row;
 ensure(row.revision===revision,409,'REVISION_CONFLICT','盲盒预留已更新，请重新核对');
 ensure(row.status==='HELD'&&!row.orderId,409,'BLIND_BOX_RESERVATION_BOUND','已关联订阅的预留须走订单取消与结算');
 return store.release(row,now>=row.expiresAt?'EXPIRED':'CANCELLED',now);
}

export async function promoteBlindBoxReservation(store:BlindBoxReservationStore,owner:BlindBoxReservationOwner,id:string,orderId:string,now:Date){
 await store.lockOrder(orderId);
 const row=await store.lockReservation(id,owner);
 ensure(row,404,'NOT_FOUND','盲盒预留不存在');
 ensure(row.orderId===orderId,409,'BLIND_BOX_ORDER_SOURCE','订单不属于该盲盒预留');
 if(row.status==='PROMOTED')return row;
 ensure(row.status==='HELD'&&now<row.startsAt,409,'BLIND_BOX_RESERVATION_CLOSED','盲盒档期已失效，请联系运营核对履约安排');
 ensure(await store.verifyOrderSource(row,orderId),409,'BLIND_BOX_ORDER_SOURCE','订单不属于该盲盒预留');
 const proof=await store.verifyPromotionProof(row,now);
 ensure(proof,409,'BLIND_BOX_PROMOTION_REQUIRED','尚未核验订阅电子签署及首期到账');
 await store.requireHeldStock(row,now);
 return store.promote(row,proof,now);
}
