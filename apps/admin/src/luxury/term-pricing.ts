import {money,moneyToCents} from '../core.ts';

export const mainCarTerms=[3,6,12] as const;
export type TermMonthlyFees=Record<typeof mainCarTerms[number],number>;
export const maximumMainCarMonthlyFee=715827882;

export function validTermFees(value:unknown):value is TermMonthlyFees{
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==3)return false;
 const fees=value as TermMonthlyFees;
 return mainCarTerms.every(n=>Number.isSafeInteger(fees[n])&&fees[n]>0&&fees[n]<=maximumMainCarMonthlyFee)&&
  fees[3]>fees[6]&&fees[6]>fees[12];
}

export function readTermFees(three:string,six:string,twelve:string):TermMonthlyFees{
 const values=[three,six,twelve].map((raw,index)=>{
  const label=mainCarTerms[index]+' 个月档月费';
  if(!raw?.trim())throw Error('请填写'+label);
  let cents:number;
  try{cents=moneyToCents(raw);}catch{throw Error(label+'须为有效金额，最多两位小数。');}
  if(!cents||cents>maximumMainCarMonthlyFee)throw Error(label+'须大于 0 且不超过 '+money(maximumMainCarMonthlyFee));
  return cents;
 });
 const fees={3:values[0],6:values[1],12:values[2]};
 if(!validTermFees(fees))throw Error('月费须严格递减，3 个月档高于 6 个月档，6 个月档高于 12 个月档。');
 return fees;
}

export function termPriceText(fees?:TermMonthlyFees|null){
 if(fees==null)return '';
 if(!validTermFees(fees))return '周期月费待核对';
 return mainCarTerms.map(n=>n+' 个月 '+money(fees[n])).join(' · ')+'／月';
}
