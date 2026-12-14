import {ensure} from '../common/errors';
import {periods,shanghaiDay} from '../usage/rules';
import {flexRule,flexTerms,flexMillis} from './flex-policy';

type Version={ruleVersionId?:string};
type TermRequest={segmentMonths:number}|{subscriptionMonths:number;ruleVersionId:string};
export function requestedTerm(rule:string,request:TermRequest){
 if(rule===flexRule){
  ensure(!('segmentMonths' in request)&&request.ruleVersionId===flexRule,409,'BLIND_BOX_REQUEST_VERSION','请重新选择抽卡订阅档位');
  return flexTerms(request.subscriptionMonths).subscriptionMonths;
 }
 ensure('segmentMonths' in request&&!('subscriptionMonths' in request),409,'BLIND_BOX_REQUEST_VERSION','套餐和申请版本不一致');
 return request.segmentMonths;
}

// Historical reservations persist the segment length. A flex reservation stores
// the selected tier in the same column, always interpreted with its frozen rule.
export function initialMonths(pack:Version,months:number){
 if(pack.ruleVersionId!==flexRule)return months;
 flexTerms(months);
 return 1;
}

export function drawPlan(pack:Version&{monthlyFen:number;depositFen:number},months:number){
 const subscription=pack.ruleVersionId===flexRule?flexTerms(months):null;
 const segmentRentFen=initialMonths(pack,months)*pack.monthlyFen;
 return {segmentRentFen,totalFen:segmentRentFen+pack.depositFen,validityMonths:subscription?.validityMonths??12,
  ...(subscription?{subscription}:{})};
}

export function stockEnd(startsAt:Date,rule:string,months:number){
 if(rule===flexRule){
  flexTerms(months);
  return new Date(+startsAt+flexMillis.period);
 }
 const day=shanghaiDay(startsAt);
 const endDay=periods(day,months).at(-1)!.endDate;
 return new Date(+startsAt+(+endDay-+new Date(day)));
}
