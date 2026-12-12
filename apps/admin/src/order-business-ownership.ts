import type {Entity} from './core.ts';
import {verifyOrderRecord} from './luxury/scene-models.ts';
import type {UsageAccount} from './usage.ts';

export function verifyUsagePeriods(account:UsageAccount,orderId:string,focused?:Entity,focusedId?:string){
 verifyOrderRecord(account,orderId);
 if(!Array.isArray(account.periods))throw Error('当前订单的里程资料不完整，请重新读取');
 const assignments=new Map(account.assignments?.map(row=>[row.id,row.vehicle?.id]));
 for(const period of focused?[...account.periods,focused]:account.periods){
  verifyOrderRecord(period,orderId,period===focused?focusedId:undefined);
  if(focused===period&&!account.periods.some(row=>row.id===focusedId))throw Error('返回的里程期间与当前订单不一致，请刷新核对');
  if(typeof period.id!=='string'||!period.id||period.segments!=null&&!Array.isArray(period.segments))throw Error('当前订单的里程期间资料不完整，请重新读取');
  for(const segment of (period.segments as Entity[]|undefined)??[]){
   const vehicleId=assignments.get(String(segment?.assignmentId));
   // The existing usage DTO omits segment parent IDs. Match its vehicle assignment against this order's complete assignment history.
   if(!segment?.id||!vehicleId||segment.vehicleId!==vehicleId||
    (segment.orderId!=null&&segment.orderId!==orderId)||(segment.periodId!=null&&segment.periodId!==period.id))
    throw Error('返回的里程分段与当前订单不一致，请刷新核对');
  }
 }
}
