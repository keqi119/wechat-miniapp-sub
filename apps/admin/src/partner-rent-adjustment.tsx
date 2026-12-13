import {useEffect,useRef,useState} from 'react';
import {api} from './core';
import {Command,type Row} from './domain-ui';
import {DraftAccount,accountField,settlementBase,statementList} from './partner-draft-account';
import {hasPartnerCapability} from './partner-operations';
import {beijingTime,yuan} from './partner-fixed-rent-model';
import {RentalEvidence} from './partner-rental-evidence';

const can=(name:string)=>hasPartnerCapability(api.session?.user,'partner.'+name);
const address=(ownerId:string,id:string)=>statementList(ownerId)+'&record='+encodeURIComponent(id)+'&view=details';
type Props={row:Row;line:Row};
function check(x:Row,row:Row,line:Row){
 const prior=line.sourceSnapshot.preview.additional;
 if(!x||x.originalLineId!==line.id||x.revision!==row.revision||x.statementHash!==row.c04.statementHash||
  !/^[a-f0-9]{64}$/.test(x.sourceHash)||!['CLAIMED','UNCHANGED','READY'].includes(x.state)||
  x.previousBasisFen!==prior.basisFen||x.previousFen!==prior.partnerFen||
  ![x.updatedFen,x.updatedBasisFen,x.serviceRefundFen,x.transportRefundFen].every(v=>Number.isSafeInteger(v)&&v>=0)||
  x.serviceRefundFen>prior.serviceFen||x.transportRefundFen>prior.transportFen||
  x.deltaFen!==x.updatedFen-x.previousFen||x.deltaFen>0||x.platformDeltaFen>0||
  x.basisDeltaFen!==x.updatedBasisFen-x.previousBasisFen||x.basisDeltaFen!==x.deltaFen+x.platformDeltaFen||
  x.basisDeltaFen>0||x.updatedFen>x.updatedBasisFen||!x.documentNumber||
  !/^\d{4}-(0[1-9]|1[0-2])$/.test(x.period)||x.occurredOn?.slice(0,7)!==x.period||
  (x.state==='CLAIMED'?!x.successorId:x.state==='UNCHANGED'?x.basisDeltaFen!==0:x.basisDeltaFen>=0)){
  throw Error('核定信息与本行不一致，请刷新原单后重试。');
 }
 return x;
}
function Comparison({x}:{x:Row}){
 return <div className="c04-totals c03-deltas">
  <div>合作商调减<strong>{yuan(-x.deltaFen)}</strong></div>
  <div>上次应分<strong>{yuan(x.previousFen)}</strong></div>
  <div>本次应分<strong>{yuan(x.updatedFen)}</strong></div>
  <div>平台调减<strong>{yuan(-x.platformDeltaFen)}</strong></div>
 </div>;
}
function Allocation({x}:{x:Row}){
 return <>
  <div className="c03-difference">
   <p><span>指定租金</span><span>{yuan(x.previousBasisFen)} → {yuan(x.updatedBasisFen)}</span><span>核减 {yuan(-x.basisDeltaFen)}</span></p>
   <p><span>服务费核减 {yuan(x.serviceRefundFen)}</span><span>运输费核减 {yuan(x.transportRefundFen)}</span><span>两项均不计分成</span></p>
  </div>
 </>;
}

export function RentAdjustment({row,line}:Props){
 const [data,set]=useState<Row>(),[loading,busy]=useState(false),[error,fail]=useState('');
 const active=useRef<AbortController|null>(null);
 useEffect(()=>()=>active.current?.abort(),[]);
 const preview=line.sourceSnapshot.preview;
 if(row.c04.status!=='VERIFIED'||preview.kind!=='DESIGNATION'||!can('settlements.read'))return null;
 const path=settlementBase+'/'+encodeURIComponent(row.id)+'/additional-adjustment';
 const next:Row[]=(row.c04.adjustments||[]).filter((a:Row)=>a.originalLineId===line.id);
 const taken=next.some(a=>a.status!=='REJECTED');
 const submit=can('settlements.write')&&can('accounts.read');
 async function refresh(){
  active.current?.abort();
  const request=new AbortController();active.current=request;
  busy(true);fail('');set(undefined);
  try{
   const x=await api.request(path+'?lineId='+encodeURIComponent(line.id),{signal:request.signal}) as Row;
   if(!request.signal.aborted)set(check(x,row,line));
  }catch(e){
   if(!request.signal.aborted)fail(e instanceof Error?e.message:'读取失败，请重试');
  }finally{if(!request.signal.aborted)busy(false);}
 }
 return <section className="c04-start c03-followup" aria-label="指定租金调整试算">
  {next.map(a=><p key={a.id}><a href={address(row.ownerId,a.id)}>查看后续调整　{a.status==='REJECTED'?'已撤回或退回':
   a.status==='DRAFT'?'草稿':a.status==='SUBMITTED'?'待确认或复核':a.status==='RECOVERED'?'已结清':'已复核'} · 调减 {yuan(-a.payableAmount)}</a></p>)}
  {!taken&&<div className="c04-start-heading"><h4>指定租金复查</h4>
   <button type="button" className="button" disabled={loading} onClick={refresh}>{loading?'正在核对…':'核对后续调整'}</button>
  </div>}
  {error&&<p role="alert">{error}</p>}
  {!taken&&data&&(data.state==='CLAIMED'?<p><a href={address(row.ownerId,data.successorId)}>查看后续调整</a></p>:
   data.state==='UNCHANGED'?<p role="status">指定租金未变，无需调整分成。</p>:<>
    <p className="c03-record"><span>{data.occurredOn}</span><span>指定换用结算 {data.documentNumber}</span></p>
    <Comparison x={data}/><Allocation x={data}/>
    {submit?<DraftAccount key={data.sourceHash} ownerId={row.ownerId} trigger="编制调整单" openLabel="打开调整草稿">
     {(accounts,onResult)=><Command label="编制调整单" submitLabel="生成调整草稿" initiallyOpen triggerTone="primary"
      note="保留原单及原付款记录。双方确认差额并独立复核后，再按有效依据办理返还或抵销。"
      path={path} revision={row.revision} fields={[accountField(accounts)]}
      build={v=>({accountVersionId:v.accountVersionId,originalLineId:line.id,sourceHash:data.sourceHash,statementHash:data.statementHash})}
      onResult={onResult}/>}
    </DraftAccount>:<p>编制调整单需要结算编制和收款账户查看权限。</p>}
   </>)}
 </section>;
}

export function DesignationChange({row,line,paper}:Props&{paper:boolean}){
 const {adjustment:x,preview:p}=line.sourceSnapshot;
 const {agreement:a,decision:d}=p;
 const evidence=<RentalEvidence line={line}>
  <h5>指定结算</h5>
  <p>指定单 {d.sourceId}　·　报价 {d.offerId}　·　预付 {d.checkoutId}</p>
  <p>上次 {x.previousDecisionId}　·　本次 {d.id}　·　核定于 {beijingTime(d.decidedAt)}</p>
  <p>原明细　{x.originalLineId}　·　上次确认单 {x.originalDocumentNumber}　·　流程版本 {x.originalRevision}</p>
  <p>上次对账单摘要　<code>{x.originalStatementHash}</code></p>
  <p>上次确认摘要　<code>{x.originalProofHash}</code></p>
  <p>本次归集摘要　<code>{p.additional.sourceHash}</code></p>
 </RentalEvidence>;
 return <>
  <Comparison x={x}/>
  <section className="c04-line c03-rent c03-correction">
   <div className="c04-pair"><h4>{a.plateNumber} <small>{a.number} · 第 {a.version} 版　/　原签 {a.partnerRateBps/100}%</small></h4>
    {!paper&&<a href={address(row.ownerId,x.originalSettlementId)}>查看上次单据</a>}</div>
   <p className="c03-record"><span>第 {x.sequence} 次调整　·　{x.occurredOn}</span><span>{x.reason}</span></p>
   <p className="c03-record"><span>原收款月 {p.postedMonth}</span><span>订单 {p.orderId}</span><span>账单 {p.additional.billId}</span></p>
   <p className="c03-record"><span>上次单据 {x.originalSettlementId}</span><span>双方确认 {x.originalDocumentNumber}</span></p>
   {x.rootSettlementId!==x.originalSettlementId&&<p>首次对账单　{paper?x.rootSettlementId:<a href={address(row.ownerId,x.rootSettlementId)}>{x.rootSettlementId}</a>}</p>}
   <Allocation x={x}/>
   {p.additional.intervals.map((w:Row)=><p className="c03-record" key={w.from}><span>交付 {beijingTime(w.from)}</span><span>交还 {beijingTime(w.to)}</span></p>)}
   <p>{x.deltaFen===0?'合作商应分金额未变，无需返还。':'本单只核对分成差额，返还与抵销以单独核实的凭证为准。'}</p>
   {paper?evidence:<details><summary>核对原单与本次依据</summary>{evidence}</details>}
   {!paper&&<RentAdjustment key={row.id+'-'+row.revision+'-'+line.id} row={row} line={line}/>}
  </section>
 </>;
}
