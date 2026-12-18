import {mainCarTerms,validTermDeposits,validTermFees,type TermMonthlyFees} from './term-pricing.ts';

export const monthPolicy='MAINCAR_30D_PREPAID_V1';
export type ApplicationCheck={
 asOfDate:string;noticeVersion:number|null;transactionsEnabled:boolean;
 billingPolicy:string|null;sourceReady:boolean;
};
type Entry={
 id:string;status:string;canApply:boolean;catalogState?:string;snapshotHash?:string;
 termMonthlyFees?:TermMonthlyFees|null;termDepositAmounts?:TermMonthlyFees|null;
 applicationCheck?:ApplicationCheck;
};
export type CustomerEntry=Pick<Entry,'id'|'canApply'|'snapshotHash'|'termMonthlyFees'|'termDepositAmounts'>&{
 firstUseDateCheck?:boolean;applicationBillingPolicy?:string;
};
export type IntakeResult={label:string;detail:string;ready:boolean};
const blocked=(detail:string,label='暂不可申请'):IntakeResult=>({ready:false,label,detail});
const verify=(detail:string)=>blocked(detail,'待核实');
const active: IntakeResult={ready:true,label:'可申请',detail:'今日起租有合格车源'};
const changed=()=>verify('两端商品版本或价格不一致，请刷新');
const termsOk=(item:CustomerEntry)=>validTermFees(item.termMonthlyFees)&&
 (item.termDepositAmounts==null||validTermDeposits(item.termMonthlyFees,item.termDepositAmounts));

// Today’s status is not a guarantee for another day, a stock reservation or an order approval.
export function applicationStatus(offer:Entry,preview=false,priceDisabled=false):IntakeResult{
 if(offer.status!=='PUBLISHED'||offer.catalogState&&offer.catalogState!=='VISIBLE')
  return blocked('当前版本未对客展示',offer.catalogState==='HIDDEN'?'人工下架':'未上架');
 if(priceDisabled)return blocked('对应定价已停用');
 if(preview)return blocked('需统一三档定价','仅供预览');
 if(!offer.termMonthlyFees)return offer.canApply?active:blocked('需核对履约条件');
 if(!termsOk(offer))return blocked('三档月费或保证金不完整');
 const check=offer.applicationCheck;
 if(!check)return verify('请核对小程序申请入口');
 if(check.billingPolicy!==monthPolicy)return blocked('月付申请未开放');
 if(check.sourceReady!==true)return blocked('定价或规则版本待核对');
 if(check.noticeVersion===null)return blocked('申请须知未就绪');
 if(!Number.isSafeInteger(check.noticeVersion)||check.noticeVersion<1)return verify('申请须知待核实');
 return offer.canApply===true?active:blocked('今日档期待核对，可查其他日期');
}
export function sameCustomerOffer(o:Entry,live:CustomerEntry){
 if(o.id!==live.id||!o.snapshotHash||o.snapshotHash!==live.snapshotHash||!termsOk(o)||!termsOk(live))return false;
 return mainCarTerms.every(n=>o.termMonthlyFees![n]===live.termMonthlyFees![n]&&
  (o.termDepositAmounts?.[n]??o.termMonthlyFees![n]*2)===(live.termDepositAmounts?.[n]??live.termMonthlyFees![n]*2));
}
export function compareCustomerEntry(o:Entry,live:CustomerEntry,preview=false,priceDisabled=false):IntakeResult{
 if(o.id!==live.id)return changed();
 if(o.termMonthlyFees){
  if(live.applicationBillingPolicy!==monthPolicy)return blocked('小程序月付申请未开放');
  if(!sameCustomerOffer(o,live))return changed();
 }
 if(o.canApply!==live.canApply)return verify('车源状态已变化，请刷新');
 return applicationStatus(o,preview,priceDisabled);
}
export function noticeVersion(value:unknown):number|null{
 const n=value as Record<string,unknown>|null;
 return n?.type==='luxury-application'&&n.status==='PUBLISHED'&&typeof n.id==='string'&&n.id.trim()&&
  typeof n.version==='number'&&Number.isSafeInteger(n.version)&&n.version>0&&
  typeof n.confirmedAt==='string'&&Number.isFinite(Date.parse(n.confirmedAt))&&
  typeof n.title==='string'&&n.title.trim()&&typeof n.content==='string'&&n.content.trim()?n.version:null;
}
export function checkedAvailability(value:unknown,offer:CustomerEntry,date:string){
 const r=value as Record<string,unknown>|null;
 if(!r||!offer.snapshotHash||r.offerVersionId!==offer.id||r.offerSnapshotHash!==offer.snapshotHash||
  r.requestedStartDate!==date||typeof r.available!=='boolean')throw Error('商品或日期已变化，请刷新后重新核对。');
 return r.available;
}
export function availableProductCount(rows:{productId:string;ready:boolean}[]){
 return new Set(rows.filter(r=>r.ready).map(r=>r.productId)).size;
}
