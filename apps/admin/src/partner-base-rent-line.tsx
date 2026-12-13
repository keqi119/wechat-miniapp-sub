import type {Row} from './domain-ui';
import {beijingTime,exactTime,yuan} from './partner-fixed-rent-model';

const service:Record<string,string>={MAIN:'主驾',RESTORE:'恢复主驾',SCENE:'场景换用',DRAW:'抽卡配车',DESIGNATED:'指定换用'};
type Props={line:Row;payment?:Row;paper:boolean};
export function BaseRentLine({line,paper,payment}:Props){
 const {preview,parties}=line.sourceSnapshot;
 const {orderId,agreement:a,handover,payments,month:m}=preview;
 const isDraw=m.rule==='R4_DRAW_CALENDAR';
 const references=<div className="c04-source">
  <p>原合作文件　{parties.contractNumber}　·　{a.number} 第 {a.version} 版</p>
  <p>原签约定期间　{beijingTime(a.startsAt)} 至 {beijingTime(a.endsAt)}</p>
  <p>原签文件摘要　<code>{a.signedSha256}</code></p>
  <p>车辆　{a.vehicleId}　·　VIN　{a.vin}</p>
  <h5>实际交接</h5>
  {handover.map((d:Row,i:number)=><p key={d.assignmentId}>
   第 {i+1} 段　·　交付 {d.deliveryId}　·　交还 {d.returnId}　·　回执 {d.receiptId}
   <br/>归档　{d.archiveIds.join(' · ')}
  </p>)}
  <h5>原账单收款</h5>
  {payments.length?payments.map((p:Row)=><p key={p.kind+p.id}>
   {p.kind==='CASH'?'收款':'保证金核销'}　{yuan(p.amountFen)}　·　{beijingTime(p.occurredAt)}　·　{p.paymentId}
   {p.kind!=='CASH'&&'　·　核销记录 '+p.id}
  </p>):<p>收款凭证仅对有查看权限的人员展示。</p>}
  <p>已排除指定及留用附加租金、换用服务及运输费、未用月份最低承诺租金、超期责任款与赔偿。</p>
  <p>归集依据摘要　<code>{m.sourceHash}</code></p>
 </div>;
 return <section className="c04-line c03-rent">
  <div className="c04-pair">
   <h4>{a.plateNumber} <small>{a.number} · 第 {a.version} 版</small></h4>
   <strong>{yuan(line.payableAmount)}</strong>
  </div>
  <p>{isDraw?'随机抽卡':'主驾订阅'}　·　第 {m.month} 个服务月　·　订单 {orderId}　·　原账单 {m.billId}</p>
  <div className="c04-measure">
   <div>本车履约<strong>{exactTime(m.vehicleMs)}</strong></div>
   <div>归集基数<strong>{yuan(line.sourceShareAmount)}</strong></div>
   <div>合作商比例<strong>{a.partnerRateBps/100}%</strong></div>
   <div>平台留存<strong>{yuan(line.sourceShareAmount-line.payableAmount)}</strong></div>
  </div>
  {isDraw&&<p>原签服务月　{beijingTime(m.from)} 至 {beijingTime(m.to)}　·　{exactTime(m.billingMs)}</p>}
  <p>原签月费 {yuan(m.grossFen)}　·　实收租金 {yuan(m.cashFen)}{m.depositFen>0&&'　·　已核销保证金 '+yuan(m.depositFen)}</p>
  <div className="c03-periods">
   {m.lines.map((r:Row,i:number)=><div key={r.assignmentId}>
    <strong>{i+1}　{service[r.source]}　·　{exactTime(r.durationMs)}</strong>
    <span>{beijingTime(r.from)} 至 {beijingTime(r.to)}</span>
    <span>计入 {yuan(r.basisFen)}　·　分成 {yuan(r.partnerFen)}</span>
   </div>)}
  </div>
  <p>各段分成分别四舍五入至分后合计。{isDraw?'正常轮换不重启服务月。':'每月累计使用 30 天，暂停期间不计时。'}</p>
  <p>{a.taxBasis}　·　每月 {a.statementDay} 日对账　·　{a.paymentTerms}　·　{a.invoiceTerms}</p>
  {!paper&&payment&&<p className="c04-paid">该项已付 {yuan(payment.paidFen)}{payment.offsetFen?'　·　已抵销 '+yuan(payment.offsetFen):''}　·　待付 {yuan(payment.unpaidFen)}
   {payment.dueOn&&'　·　约定付款日 '+payment.dueOn}</p>}
  {paper?references:<details><summary>核对原签、交接与收款</summary>{references}</details>}
 </section>;
}
