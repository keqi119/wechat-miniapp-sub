import type {Row} from './domain-ui';
import {beijingTime,yuan} from './partner-fixed-rent-model';

export function RentalEvidence({line,children}:{line:Row;children:React.ReactNode}){
 const {preview,parties}=line.sourceSnapshot;
 const {agreement:a,payments}=preview;
 const handover=Array.isArray(preview.handover)?preview.handover:[preview.handover];
 return <div className="c04-source">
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
  {children}
 </div>;
}
