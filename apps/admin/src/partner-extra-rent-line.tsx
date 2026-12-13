import type {Row} from './domain-ui';
import {beijingTime,yuan} from './partner-fixed-rent-model';
import {RentalEvidence} from './partner-rental-evidence';

const names:Record<string,string>={rent:'指定租金',service:'换用服务费',transport:'运输费'};
type Props={line:Row;payment?:Row;paper:boolean;children?:React.ReactNode};
export function AdditionalRentLine({line,paper,payment,children}:Props){
 const {agreement:a,orderId,additional:l,kind,decision:d}=line.sourceSnapshot.preview;
 const retained=kind==='RETENTION';
 const evidence=<RentalEvidence line={line}>
  <h5>{retained?'留用结算':'指定换用结算'}</h5>
  <p>{d.id}　·　{beijingTime(d.decidedAt)}　·　{retained?'用车记录':'指定单'} {d.sourceId}</p>
  {!retained&&<p>报价 {d.offerId}　·　预付 {d.checkoutId}　·　核定 {d.proposalId}</p>}
  {d.obligations?.map((o:Row)=><p key={o.id}>
   原单应退　{yuan(o.amountFen)}　·　{beijingTime(o.confirmedAt)}　·　{o.id}
  </p>)}
  {!!d.obligations?.length&&<p>应退含原结算单各费用项。退款执行以实际回单为准，不再从租金中重复扣减。</p>}
  <p>归集依据摘要　<code>{l.sourceHash}</code></p>
 </RentalEvidence>;
 return <section className="c04-line c03-rent">
  <div className="c04-pair"><h4>{a.plateNumber} <small>{a.number} · 第 {a.version} 版</small></h4><strong>{yuan(line.payableAmount)}</strong></div>
  <p>{retained?'原车留用附加租金':'付费指定租金'}　·　订单 {orderId}　·　原账单 {l.billId}</p>
  <div className="c04-measure">
   {retained?<div>已核留用<strong>{l.minutes} 分钟</strong></div>:<div>租金冲减<strong>{yuan(l.reductionFen)}</strong></div>}
   <div>净基数<strong>{yuan(l.basisFen)}</strong></div>
   <div>合作商比例<strong>{a.partnerRateBps/100}%</strong></div>
   <div>平台留存<strong>{yuan(l.platformFen)}</strong></div>
  </div>
  {l.intervals.map((w:Row,i:number)=><p key={w.from}>{retained?'留用时段'+(l.intervals.length>1?' '+(i+1):''):'指定车履约'}　{beijingTime(w.from)} 至 {beijingTime(w.to)}</p>)}
  {retained?<p>按已确认并实际使用的分钟计租，每日 999 元。超期责任款和正常轮换均不计分成。</p>:<>
   <div className="c03-periods c03-extra-fees">
    {d.lines.map((f:Row)=><div key={f.key}>
     <strong>{names[f.key]}</strong><span>原收 {yuan(f.paidFen)}　·　核减 {yuan(f.refundFen)}</span>
     <span>{f.key==='rent'?'计入 '+yuan(f.costFen):'不计分成'}</span>
    </div>)}
   </div>
   <p>原账单收款 {yuan(l.cashFen)}，按净租金分成。已扣除冲减对应的分成 {yuan(l.partnerReductionFen)}。</p>
  </>}
  <p>{a.taxBasis}　·　每月 {a.statementDay} 日对账　·　{a.paymentTerms}　·　{a.invoiceTerms}</p>
  {!paper&&payment&&<p className="c04-paid">该项已付 {yuan(payment.paidFen)}{payment.offsetFen?'　·　已抵销 '+yuan(payment.offsetFen):''}　·　待付 {yuan(payment.unpaidFen)}
   {payment.dueOn&&'　·　约定付款日 '+payment.dueOn}</p>}
  {paper?evidence:<details><summary>核对原签、交接与收款</summary>{evidence}</details>}
  {children}
 </section>;
}
