import {ensure} from '../common/errors';
import {flexMillis,type FlexBalance} from './flex-policy';
import {duration} from './flex-position';

// Operational reminders. Neither stage changes the user's original deadline.
export function expiryStage(expiresAt:number|null,at:number){
 if(!expiresAt||at>=expiresAt)return null;
 const remaining=expiresAt-at;
 return remaining<=7*flexMillis.day?7:remaining<=30*flexMillis.day?30:null;
}
export function expiryBalance(b:FlexBalance){
 const stage=expiryStage(b.expiresAt,b.asOf);
 if(!stage||!b.expiresAt||!b.firstAt||!b.totalLeftMs||!['PAUSED','RETURNED','ACTIVE'].includes(b.state))return null;
 return {asOf:b.asOf,firstAt:b.firstAt,expiresAt:b.expiresAt,stage,totalLeftMs:b.totalLeftMs,paidLeftMs:b.paidLeftMs};
}
export type ExpiryBasis=NonNullable<ReturnType<typeof expiryBalance>>;
const stamp=(ms:number)=>new Date(ms+8*flexMillis.hour).toISOString().slice(0,19).replace('T',' ');
export function expiryMessage(row:ExpiryBasis){
 const {stage,asOf,expiresAt,firstAt,totalLeftMs,paidLeftMs}=row;
 ensure([asOf,expiresAt,firstAt,totalLeftMs,paidLeftMs].every(Number.isSafeInteger)&&firstAt>0&&asOf>=firstAt&&
  expiresAt<8e15&&totalLeftMs>0&&totalLeftMs<=360*flexMillis.day&&paidLeftMs>=0&&paidLeftMs<=totalLeftMs&&
  paidLeftMs<=flexMillis.period&&stage&&stage===expiryStage(expiresAt,asOf),409,'DRAW_EXPIRY_SOURCE','请核对本次到期提醒的时长与交付记录');
 const title=stage===7?'抽卡订阅即将到期':'抽卡订阅有效期提醒';
 const content='本单将于北京时间 '+stamp(expiresAt)+' 到期。提醒时总剩余 '+duration(totalLeftMs)+'，其中已付可用 '+duration(paidLeftMs)+'。\n\n'+
  '如需恢复用车，请在「订阅余额与续月」预约。普通安排至少提前 3 个工作日，已列明的稀缺安排至少提前 7 个自然日。自主暂停通常须满 7 天，具体以可预约时段与确认结果为准。\n\n'+
  '暂停不顺延有效期。请在到期前安排还车，到期未用时长失效。最低付费承诺为 3 个订阅月，结算时会先逐项告知依据和金额。已付、免除或已结清的部分不重复收取。因供方原因未能用车或对明细有异议，请联系平台核实。\n\n'+
  '正常到期时，应补的最低承诺租金先用本单可用履约保证金冲抵，不足再补付。未实际用车的补款不产生积分。';
 return {title,content};
}
