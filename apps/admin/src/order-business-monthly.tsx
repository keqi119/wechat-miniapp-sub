import {monthlyBillingPolicy} from './luxury/maincar-prepaid';
import {can,api,money,date,type Entity} from './core';
import type {UsageAccount} from './usage';
import {UsageSegments} from './segments-ui';
import {Status} from './ui';
export function MaincarMonthlyMileage({account,disabled,onRefresh}:{account:UsageAccount;disabled:boolean;onRefresh:()=>void}){
 const prepaid=account.billingPolicy===monthlyBillingPolicy;
 return <><p>每服务月包含 {account.monthlyAllowanceKm} 公里，超公里 {money(account.excessPriceAmount)} / 公里；未用额度当月清零，不结转。同月主驾与场景车辆按实际分段合并累计。</p>
  {prepaid?<p>每个订阅月累计实际用车 30 天。暂停和恢复不重置当月里程，恢复后接续原有额度。</p>:<p>自愿不足月归还仍计一个完整服务月；当月额度按实际履行天数比例折算并向上取整到公里，完整月份不追溯重算。</p>}
  {account.periods.length?<div className="usage-table"><table><thead><tr><th>{prepaid?'里程时段':'服务月'}</th><th>本月额度 / 用量</th><th>状态 / 超公里费</th></tr></thead><tbody>{account.periods.map((p:Entity)=><tr key={p.id}><td><a href={'#usage-periods?record='+encodeURIComponent(p.id)}>第{String(p.sequence)}期</a><small>{String(p.startDate)} 至 {prepaid&&p.effectiveEndAt?date(p.effectiveEndAt):String(p.effectiveEndDate??p.endDate)}</small></td><td>{String(p.allowanceKm??p.baseAllowanceKm??'待核验')} / {String(p.usedKm??'待核验')} 公里</td><td><Status resource="usage-periods" value={p.status}/>{p.status==='SETTLED'?money(p.excessAmount):'待核算'}{typeof p.billId==='string'&&can(api.session?.user.permissions||[],'bills.read')?<a href={'#bills?record='+encodeURIComponent(p.billId)}>查看超公里账单</a>:null}</td></tr>)}</tbody></table></div>:<p>{prepaid?'实际交付后开始记录里程。':'尚无已启用的服务月；暂停期间不发放或结转额度。'}</p>}{account.periods.map(p=><UsageSegments key={p.id} period={p} disabled={disabled} onRefresh={onRefresh}/>)}<p>读数、逐车分段和费用以服务端核验为准；本订阅不提供普通里程包加购。</p></>;
}
