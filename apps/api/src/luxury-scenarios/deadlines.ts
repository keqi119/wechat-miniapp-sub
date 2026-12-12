import {dueWorkingDay} from '../billing/working-days';
import {ensure} from '../common/errors';
export function acceptedDepositPortion(partial:number|undefined,originalAvailable:number,depositCash:number,previous:number,otherReserved:number){
 ensure(partial!==undefined&&Number.isSafeInteger(partial)&&partial>previous&&partial<=originalAvailable&&partial+otherReserved<depositCash,409,'UNDISPUTED_DEPOSIT_PORTION_REQUIRED');
 return partial;
}
export function settlementDeadline(confirmedAt:Date|null,workingDays=3){
 ensure(workingDays===3||workingDays===7,409,'REFUND_DEADLINE_POLICY');
 return confirmedAt?{triggerAt:confirmedAt.toISOString(),workingDays,...dueWorkingDay(confirmedAt,workingDays)}:null;
}
export function depositDeadline(endAt:Date|null,returnedAt:Date|null,clearedAt:Date|null){
 if(!endAt||!returnedAt||!clearedAt)return null;
 return settlementDeadline(new Date(Math.max(+endAt,+returnedAt,+clearedAt)));
}
