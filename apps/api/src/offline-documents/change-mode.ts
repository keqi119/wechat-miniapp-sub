import {mainCarOrder} from '../luxury-maincar/electronic-source';
import {ensure} from '../common/errors';
export function newOrderChangesEnabled(order:{contractMode?:string;businessKind?:string|null;finalPlanSnapshot?:unknown},env:NodeJS.ProcessEnv=process.env){return !mainCarOrder(order)&&env.MVP_V2_ENABLED!=='true'&&order.contractMode!=='OFFLINE';}
export function requireNewOrderChanges(order:{contractMode?:string;businessKind?:string|null;finalPlanSnapshot?:unknown}){ensure(newOrderChangesEnabled(order),409,'OFFLINE_CHANGE_UNAVAILABLE','本版订单变更请联系平台人工核对并另行签署线下材料');}
export function requireOrdinaryChangeOrder(order:any){ensure(!mainCarOrder(order),409,'MAINCAR_SCENE_REQUIRED','主驾订单须通过专属场景服务办理');}
export type ImplementedOrderChange='DELIVERY_DELAY'|'VEHICLE_CHANGE';
/** This permits only the implemented draft entry points; domain guards still apply.
 * The unscoped legacy gate (including new paid-credit payments) stays unchanged. */
export function orderChangeScopeEnabled(order:{contractMode?:string;businessKind?:string|null;finalPlanSnapshot?:unknown},scope:ImplementedOrderChange,env:NodeJS.ProcessEnv=process.env){
 if(mainCarOrder(order))return false;
 if(!['DELIVERY_DELAY','VEHICLE_CHANGE'].includes(scope))return false;
 if(order.contractMode==='OFFLINE')return true;
 if(order.contractMode==='ELECTRONIC')return scope==='VEHICLE_CHANGE';
 return (order.contractMode===undefined||order.contractMode==='ESIGN')&&newOrderChangesEnabled(order,env);
}
export function requireOrderChangeScope(order:{contractMode?:string;businessKind?:string|null;finalPlanSnapshot?:unknown},scope:ImplementedOrderChange){requireOrdinaryChangeOrder(order);ensure(orderChangeScopeEnabled(order,scope),409,'OFFLINE_CHANGE_UNAVAILABLE','当前订单不支持此变更入口，请核对合同办理方式');}
