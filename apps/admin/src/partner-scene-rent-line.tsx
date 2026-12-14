import type {Row} from './domain-ui';
import {beijingTime,yuan} from './partner-fixed-rent-model';
import {RentalEvidence} from './partner-rental-evidence';

export function SceneRentLine({line,paper,payment}:{line:Row;paper:boolean;payment?:Row}){
 const {agreement:a,orderId,scene:l,scheduled,actual,archiveId,decision,obligations}=line.sourceSnapshot.preview;
 const extended=l.kind==='EXTENSION';
 const evidence=<RentalEvidence line={line}>
  <h5>{extended?'签约延期':'原预约'}与核定</h5>
  <p>报价 {l.quoteId}　·　归档 {archiveId}</p>
  {decision&&<p>提前还车核定　{decision.settlementId}　·　客户确认 {beijingTime(decision.confirmedAt)}</p>}
  {obligations.map((o:Row)=><p key={o.id}>原单应退　{yuan(o.amountFen)}　·　{beijingTime(o.confirmedAt)}　·　{o.id}</p>)}
  {!!obligations.length&&<p>应退包含各项已核减费用。原路退款后不重复冲减。</p>}
  <p>归集依据摘要　<code>{l.sourceHash}</code></p>
 </RentalEvidence>;
 return <section className="c04-line c03-rent">
  <div className="c04-pair"><h4>{a.plateNumber} <small>{a.number} · 第 {a.version} 版</small></h4><strong>{yuan(line.payableAmount)}</strong></div>
  <p>{extended?'签约延期补差':'原预约补差'}　·　订单 {orderId}　·　原账单 {l.billId}</p>
  <div className="c04-measure">
   <div>每日补差<strong>{yuan(l.dailyUpgradeFen)}</strong></div>
   <div>补差净额<strong>{yuan(l.basisFen)}</strong></div>
   <div>合作商比例<strong>{a.partnerRateBps/100}%</strong></div>
   <div>平台留存<strong>{yuan(l.platformFen)}</strong></div>
  </div>
  <p>{extended?'延期计费':'原预约'} {l.days} 天　{beijingTime(scheduled.from)} 至 {beijingTime(scheduled.to)}</p>
  <p>核定 {l.chargedDays} 天　·　本次实际用车 {beijingTime(actual.from)} 至 {beijingTime(actual.to)}</p>
  <div className="c03-periods c03-extra-fees">
   <div><strong>场景补差</strong><span>原收 {yuan(l.upgradeFen)}　·　核减 {yuan(l.reductionFen)}</span><span>计入 {yuan(l.basisFen)}</span></div>
   {!extended&&<><div><strong>换用服务费</strong><span>原收 {yuan(l.serviceFen)}</span><span>不计分成</span></div>
    <div><strong>运输费</strong><span>原收 {yuan(l.transportFen)}　·　核减 {yuan(l.transportFen-l.adjustedTransportFen)}</span><span>不计分成</span></div></>}
  </div>
  <p>{a.taxBasis}　·　每月 {a.statementDay} 日对账　·　{a.paymentTerms}　·　{a.invoiceTerms}</p>
  {!paper&&payment&&<p className="c04-paid">该项已付 {yuan(payment.paidFen)}{payment.offsetFen?'　·　已抵销 '+yuan(payment.offsetFen):''}　·　待付 {yuan(payment.unpaidFen)}
   {payment.dueOn&&'　·　约定付款日 '+payment.dueOn}</p>}
  {paper?evidence:<details><summary>核对原签、交接与收款</summary>{evidence}</details>}
 </section>;
}
