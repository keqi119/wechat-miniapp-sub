import {canonicalHash} from '../customers/types';
import {ensure} from '../common/errors';
import {shanghaiDay} from '../usage/rules';
import {DAY_MS} from './pricing-types';
export const sceneAmendmentKind='LUXURY_SCENE_AMENDMENT';

// The booking ends at an exclusive instant. Keep the signed cooperation
// window unchanged and do not invent an authority period on legacy quotes.
export function amendedSceneLessor<T extends {leaseRange:{endDate:string};authorityPeriod?:{endsAt:string}}>(source:T,through:number){
 return {...source,...(source.authorityPeriod?{authorityPeriod:{...source.authorityPeriod,endsAt:new Date(through).toISOString()}}:{}),
  leaseRange:{...source.leaseRange,endDate:shanghaiDay(new Date(through-1))}};
}

export function extensionCharge(booking:{reason:string;startAt:Date;serviceEndAt:Date},fromAt:number,toAt:number,dailyUpgradeFen:number,chargeStartAt=fromAt){
 const days=(toAt-chargeStartAt)/DAY_MS,total=(toAt-+booking.startAt)/DAY_MS;
 ensure(Number.isSafeInteger(fromAt)&&Number.isSafeInteger(toAt)&&toAt>fromAt&&Number.isSafeInteger(chargeStartAt)&&chargeStartAt>=fromAt&&chargeStartAt<toAt&&toAt<=+booking.serviceEndAt&&Number.isSafeInteger(dailyUpgradeFen)&&dailyUpgradeFen>=0,409,'SCENE_EXTENSION_WINDOW');
 if(booking.reason==='CUSTOMER_SCENE')ensure(Number.isInteger(days)&&Number.isInteger(total)&&total>=3&&total<=14,409,'SCENE_EXTENSION_WINDOW','延长后的已确认场景期间须为 3 至 14 个整日');
 else ensure(booking.reason==='PROVIDER_REPLACEMENT'&&dailyUpgradeFen===0,409,'SCENE_EXTENSION_FEE_SOURCE');
 const amountFen=days*dailyUpgradeFen;
 ensure(Number.isSafeInteger(amountFen)&&amountFen<=2147483647,409,'SCENE_EXTENSION_FEE_SOURCE');
 return {fromAt:chargeStartAt,toAt,days:Number.isInteger(days)?days:null,dailyUpgradeFen,amountFen};
}

export function mainCarPromiseChanged(previous:any,next:any){
 const promise=(s:any)=>({models:s.models.map((m:any)=>JSON.stringify([m.brand,m.name,m.modelYear])).sort(),yearMin:s.yearMin,yearMax:s.yearMax,limits:s.conditionLimits,standard:s.conditionStandard,restrictions:s.specialRestrictions});
 return canonicalHash(promise(previous))!==canonicalHash(promise(next));
}
