import {ArrowUpRight} from 'lucide-react';
import {api,can,money,type Entity} from './core';
import {Status} from './ui';
import {UsageSegments} from './segments-ui';
import type {UsageAccount} from './usage';
import type {QuarterlyMileage} from './luxury/scene-models';

export function QuarterlyMileageFacts({account,quarter,period,disabled,onRefresh}:{
 account:UsageAccount;quarter:QuarterlyMileage;period?:Entity;disabled:boolean;onRefresh:()=>void;
}){
 const settlement=quarter.settlement,permissions=api.session?.user.permissions||[];
 return <>
  <div className="esign-checks">
   <div><span>核算周期</span><strong>{quarter.quarterMonths} 个月</strong></div>
   <div><span>季度额度</span><strong>{quarter.quarterAllowanceKm} km</strong></div>
   <div><span>已核验用量</span><strong>{quarter.confirmedUsedKm} km</strong></div>
   <div><span>剩余额度</span><strong>{quarter.remainingAllowanceKm} km</strong></div>
   <div><span>超里程单价</span><strong>{money(account.excessPriceAmount)} / km</strong></div>
   <div><span>结算状态</span><strong>{quarter.status==='SETTLED'?'已结算':'待冻结月读数'}</strong></div>
  </div>
  <p>按月核验仪表读数，季度统一出账。</p>
  {settlement?<p>{settlement.startDate} 至 {settlement.effectiveEndDate} · 超额 {settlement.excessKm} km · {money(settlement.excessAmount)} {settlement.billId&&can(permissions,'bills.read')?<a href={'#bills?record='+encodeURIComponent(settlement.billId)}>查看超里程账单 <ArrowUpRight size={12}/></a>:null}</p>:null}
  <h4>月度读数</h4>
  {account.periods.length?<div className="usage-table"><table>
   <thead><tr><th>期数与日期</th><th>状态</th><th>仪表起止 / km</th><th>已冻结用量</th></tr></thead>
   <tbody>{account.periods.map(row=><tr key={row.id}>
    <td><a href={'#usage-periods?record='+encodeURIComponent(row.id)}>{'第'+String(row.sequence)+'期'} <ArrowUpRight size={12}/></a>
     <small>{String(row.startDate)} 至 {String(row.effectiveEndDate??row.endDate)}</small>
     {typeof row.readingId==='string'&&can(permissions,'mileages.read')?<a href={'#mileages?record='+encodeURIComponent(row.readingId)}>仪表照片与审核 <ArrowUpRight size={12}/></a>:null}
    </td>
    <td>{row.status==='SETTLED'?'读数已冻结':<Status value={row.status} resource="usage-periods"/>}</td>
    <td>{Array.isArray(row.segments)&&row.segments.length?'见逐车分段':String(row.startReadingKm??'待补证')+' → '+String(row.endReadingKm??'待补证')}</td>
    <td>{row.status==='SETTLED'?String(row.usedKm)+' km':'—'}</td>
   </tr>)}</tbody>
  </table></div>:<p>尚无月度读数记录。</p>}
  {(period?[period]:account.periods).map(row=><UsageSegments key={row.id} period={row} disabled={disabled} onRefresh={onRefresh}/>)}
 </>;
}
