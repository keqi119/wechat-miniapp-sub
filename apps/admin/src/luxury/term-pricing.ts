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

export type Term=typeof mainCarTerms[number];
export type DepositInputs=Record<Term,string>;
export type DisplayTerm={months:Term;monthlyFeeAmount:number;depositAmount:number};
type PriceSource={
 months?:number;monthlyFeeAmount?:number;depositAmount?:number;
 termMonthlyFees?:TermMonthlyFees|null;termDepositAmounts?:TermMonthlyFees|null;
 publishedTerms?:DisplayTerm[];
};
type PriceVersion=PriceSource&{
 productId:string;id:string;status:string;version:number;businessKind:string;
 configurationVersion?:number;modelDefinitionIds:string[];
};
export function validTermDeposits(fees:TermMonthlyFees,values?:TermMonthlyFees|null):values is TermMonthlyFees{
 return !!values&&Object.keys(values).length===3&&mainCarTerms.every(n=>
  Number.isSafeInteger(values[n])&&values[n]>0&&values[n]+fees[n]<=2147483647);
}
export function readTermDeposits(fees:TermMonthlyFees,raw:DepositInputs):TermMonthlyFees{
 const read=(n:Term)=>{
  const label=n+' 个月档履约保证金';
  let value:number;
  try{value=moneyToCents(raw[n]);}catch{throw Error(label+'须为有效金额，最多两位小数。');}
  if(!Number.isSafeInteger(value)||value<=0)throw Error(label+'须大于 0。');
  if(value+fees[n]>2147483647)throw Error(n+' 个月档首月合计超过金额上限。');
  return value;
 };
 return {3:read(3),6:read(6),12:read(12)};
}

function validRow(row:DisplayTerm){
 return mainCarTerms.includes(row.months)&&Number.isSafeInteger(row.monthlyFeeAmount)&&row.monthlyFeeAmount>0&&
  Number.isSafeInteger(row.depositAmount)&&row.depositAmount>0&&row.monthlyFeeAmount+row.depositAmount<=2147483647;
}
/** Use exactly the prices displayed for this offer. A legacy single price belongs to its own term. */
export function termsFor(source?:PriceSource):DisplayTerm[]{
 if(!source)return [];
 const {termMonthlyFees:fees,termDepositAmounts:deposits,publishedTerms,months,monthlyFeeAmount}=source;
 if(fees){
  if(!validTermFees(fees)||deposits!=null&&!validTermDeposits(fees,deposits))return [];
  return mainCarTerms.map(n=>({months:n,monthlyFeeAmount:fees[n],depositAmount:deposits?.[n]??fees[n]*2}));
 }
 if(publishedTerms?.length){
  const rows=[...publishedTerms].sort((a,b)=>a.months-b.months);
  return rows.every((r,i)=>validRow(r)&&(!i||r.months>rows[i-1].months&&r.monthlyFeeAmount<rows[i-1].monthlyFeeAmount))?rows:[];
 }
 if(!monthlyFeeAmount||!mainCarTerms.includes(months as Term))return [];
 const single={months:months as Term,monthlyFeeAmount,depositAmount:source.depositAmount??monthlyFeeAmount*2};
 return validRow(single)?[single]:[];
}
export function startingRate(rows:DisplayTerm[]){
 if(!rows.length)return;
 const amounts=rows.map(r=>r.monthlyFeeAmount);
 return {monthlyFeeAmount:Math.min(...amounts),from:new Set(amounts).size>1};
}
/** Historical rows suggest missing prices in a new draft, never replace a chosen version. */
export function pricingRows(source:PriceVersion,versions:PriceVersion[]):DisplayTerm[]{
 if(source.status!=='DRAFT'&&source.status!=='PUBLISHED'){
  const prior=versions.filter(v=>v.productId===source.productId&&v.businessKind==='LUXURY_MAINCAR'&&
   v.version<source.version&&v.status==='PUBLISHED'&&v.modelDefinitionIds.length===source.modelDefinitionIds.length&&
   source.modelDefinitionIds.every(id=>v.modelDefinitionIds.includes(id))).sort((a,b)=>b.version-a.version)[0];
  return prior?pricingRows(prior,versions):[];
 }
 if(source.configurationVersion===1)return termsFor({...source,months:3,depositAmount:6000000});
 if(source.termMonthlyFees||source.configurationVersion!==3)return termsFor(source);
 const compatible=versions.filter(v=>v.productId===source.productId&&v.businessKind==='LUXURY_MAINCAR'&&v.version<=source.version
  &&v.configurationVersion===3&&v.status==='PUBLISHED'&&v.modelDefinitionIds.length===source.modelDefinitionIds.length
  &&source.modelDefinitionIds.every(id=>v.modelDefinitionIds.includes(id))).sort((a,b)=>b.version-a.version);
 const byTerm=new Map(termsFor(source).map(t=>[t.months,t]));
 for(const v of compatible){
  if(v.termMonthlyFees)break;
  for(const t of termsFor(v))if(!byTerm.has(t.months))byTerm.set(t.months,t);
 }
 return [...byTerm.values()].sort((a,b)=>a.months-b.months);
}
