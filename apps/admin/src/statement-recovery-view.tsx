import type {Row} from './domain-ui';
import {FinanceFiles} from './partner-finance-evidence';
import {beijingTime,yuan} from './partner-fixed-rent-model';

const grounds:Record<string,string>={BILATERAL:'双方确认',EFFECTIVE_DOCUMENT:'生效文书',OFFSET_NOTICE:'抵销通知'};
function History({entry:e,row,paper}:{entry:Row;row:Row;paper:boolean}){
 const cash=e.kind==='RETURN',target=e.targetId===row.id;
 const status=!e.review?'待复核':e.review.decision==='APPROVE'?'已核实':'已退回';
 const link=target?e.settlementId:cash?e.linked?.sourceSettlementId:e.targetId;
 const related=cash?e.linked?.sourceReference:target?e.linked?.sourceDocumentNumber:e.linked?.targetDocumentNumber;
 const title=(target?'关联调减单':cash?'原付款':'关联应付单')+'　'+(link||'');
 return <div className="c04-entry">
  <div className="c04-pair"><strong>{cash?'返还':'抵销'}　{yuan(e.amountFen)}　·　{status}</strong><time>{beijingTime(e.executedAt)}</time></div>
  <p>{grounds[e.basis]}　{e.basisRef}　·　生效于 {beijingTime(e.basisAt)}</p>
  <p>返还到期日 {e.dueOn}　·　{cash?'到账回单':'抵销执行编号'} {e.reference}</p>
  {!cash&&<p>应付到期日 {e.targetDueOn}　·　{e.targetDueBasis}</p>}
  <p>{paper||!link?title:<a href={'#partner-settlements?ownerId='+encodeURIComponent(row.ownerId)+'&record='+encodeURIComponent(link)+'&view=details'}>{title}</a>}
   {related&&'　·　'+related}</p>
  <p>{e.note}</p>
  {e.review&&<p>复核于 {beijingTime(e.review.createdAt)}　·　{e.review.reason}</p>}
  {!paper&&<details><summary>核对处理依据及执行凭证</summary>
   <h5>处理依据原件</h5><FinanceFiles ownerId={row.ownerId} ids={e.basisFileIds} kind="payments"/>
   <h5>执行原件</h5><FinanceFiles ownerId={row.ownerId} ids={e.evidenceFileIds} kind="payments"/>
   <p>登记摘要　<code>{e.entryHash}</code></p>
  </details>}
 </div>;
}
export function RecoveryTrace({row,paper}:{row:Row;paper:boolean}){
 const {recoveryProgress:p,balance}=row.c04;
 const entries:Row[]=row.c04.recoveries||row.c04.offsets||[];
 if(!p&&!entries.length&&!balance?.offsetFen&&!balance?.pendingOffsetFen)return null;
 return <section className="c04-recoveries">
  <h4>{p?'调减处理':'抵销明细'}</h4>
  {p?<div className="c04-recovery-grid">
   <div>已核实返还<strong>{yuan(p.returnedFen)}</strong></div>
   <div>已抵销<strong>{yuan(p.offsetFen)}</strong></div>
   <div>待处理余额<strong>{yuan(p.outstandingFen)}</strong></div>
  </div>:<p>已抵销 {yuan(balance.offsetFen||0)}。抵销不计入银行实付。</p>}
  {!!p?.reviewFen&&<p>其中 {yuan(p.reviewFen)} 待复核，尚未从余额中扣除。</p>}
  {!!balance?.pendingOffsetFen&&<p>{yuan(balance.pendingOffsetFen)} 抵销待复核，已包含在待付余额内。复核前不能登记新付款。</p>}
  {entries.length>0&&<div className="c04-events">{[...entries].reverse().map(e=><History key={e.id} entry={e} row={row} paper={paper}/>)}</div>}
 </section>;
}
