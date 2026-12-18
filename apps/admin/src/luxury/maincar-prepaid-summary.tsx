import {money} from '../core';
import type {prepaidTerms} from './maincar-prepaid';

export function MainCarPrepaidSummary({terms}:{terms:ReturnType<typeof prepaidTerms>}){
  if(!terms)return null;
  if(!terms.ok)return <p role="alert" className="final-plan-missing">{terms.message}</p>;
  return <div aria-label="按月预付规则" role="group">
    <strong>订阅 {terms.months} 个月（{terms.days} 天） · 首月租金 {money(terms.firstMonthRentFen)} · 履约保证金 {money(terms.depositAmount)} · 首期合计 {money(terms.firstMonthRentFen+terms.depositAmount)}</strong>
    <p>每月按 30 天预付，首月租金和保证金在首次交车前支付。客户申请暂停，平台同意并实际收车后停计，恢复用车时接续剩余时长。</p>
    <p>首次交付起 12 个月有效，暂停不顺延，逾期未用时长作废。最低付费 3 个月，到期已付和已列应收合计 1 个月时，仅补列 2 个月。</p>
    {terms.termsText&&<details><summary>查看本单月付特别约定</summary><p style={{whiteSpace:'pre-line'}}>{terms.termsText}</p></details>}
  </div>;
}
