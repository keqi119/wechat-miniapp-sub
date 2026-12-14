import {DesignationChange,RentAdjustment} from './partner-rent-adjustment';
import {SceneRentLine} from './partner-scene-rent-line';
import {AdditionalRentLine} from './partner-extra-rent-line';
import {BaseRentLine} from './partner-base-rent-line';
import {createPortal} from 'react-dom';
import {api} from './core';
import {DetailActions,Command,reason,decision,textField,own,type Row} from './domain-ui';
import {hasPartnerCapability} from './partner-operations';
import {FinanceFiles,attachment} from './partner-finance-evidence';
import {beijingTime,exactTime,yuan,kinds,reasons} from './partner-fixed-rent-model';
import './partner-monthly-statement.css';
import {Difference} from './fixed-adjustment';
import {FixedRentPreview} from './partner-fixed-rent';
import {RecoveryTrace} from './statement-recovery-view';
import {RecoveryActions} from './statement-recovery-editor';
import {MonthlyTransferActions,TransferTrace,paymentStage} from './statement-transfer-view';

const cap=(name:string)=>hasPartnerCapability(api.session?.user,'partner.'+name);
const period=(d:Row)=>beijingTime(d.startsAt)+' 至 '+(d.endsAt?beijingTime(d.endsAt):'尚未结束');
function confirmedTime(value:unknown){
 if(typeof value!=='string'||!Number.isFinite(Date.parse(value)))throw Error('请填写真实的双方确认时间');
 return beijingTime(value).replace(' ','T')+'+08:00';
}
function stage(row:Row){
 if(row.status==='REJECTED')return row.reviewedBy?'已退回':'已撤回';
 if(row.status==='DRAFT')return '草稿';
 if(row.status==='SUBMITTED')return row.c04.confirmation?'待财务复核':'待双方确认';
 if(paymentStage(row))return paymentStage(row);
 if(row.status==='OFFSET_REQUIRED')return '调减待处理';
 return row.status==='PAID'?'已付清':row.status==='PAYMENT_RECORDED'?'付款凭证待核':'已复核';
}
const address=(ownerId:string,id:string)=>'#partner-settlements?ownerId='+encodeURIComponent(ownerId)+'&record='+encodeURIComponent(id)+'&view=details';
function CorrectionLinks({row,line}:{row:Row;line:Row}){
 const {agreement:a,calculation:c,facts}=line.sourceSnapshot.preview;
 const {adjustments=[],status,statementHash}=row.c04;
 if(status!=='VERIFIED')return null;
 const next=adjustments.filter((item:Row)=>item.originalLineId===line.id);
 const canEdit=cap('settlements.write')&&cap('settlements.read')&&api.session?.user.permissions?.includes('partners.write')&&
  !next.some((item:Row)=>item.status!=='REJECTED');
 if(!canEdit&&!next.length)return null;
 return <div className="c04-corrections">
  {next.map((item:Row)=><a key={item.id} href={address(row.ownerId,item.id)}>查看后续更正　{item.status==='REJECTED'?'已撤回或退回':item.status==='DRAFT'?'草稿':item.status==='SUBMITTED'?'待确认或复核':'已复核'} · {item.payableAmount<0?'调减':item.payableAmount>0?'调增':'无差额'} {yuan(Math.abs(item.payableAmount))}</a>)}
  {canEdit&&<FixedRentPreview key={row.id+'-'+row.revision+'-'+line.id} identity={a} monthlyAmountFen={c.monthlyAmountFen}
   correction={{id:row.id,revision:row.revision,originalLineId:line.id,statementHash,previousFen:c.payableFen,facts}}/>}
 </div>;
}
function CorrectionSummary({row,change:x,paper,reviewed,paid}:{row:Row;change:Row;paper:boolean;reviewed:boolean;paid:number}){
 return <>
  <Difference previous={x.previousFen} updated={x.updatedFen} material/>
  <section className="c04-adjustment-history">
   <div className="c04-pair"><h4>第 {x.sequence} 次更正　·　{x.occurredOn}</h4>
    {!paper&&<a href={address(row.ownerId,x.originalSettlementId)}>查看上次单据</a>}</div>
   <p>新事实凭证　{x.documentNumber}　·　{x.reason}</p>
   <p>上次双方确认　{x.originalDocumentNumber}　·　单据 {x.originalSettlementId}　·　第 {x.originalRevision} 版</p>
   <p>原明细　{x.originalLineId}　·　上次明细金额 {yuan(x.originalAmountFen)}</p>
   {x.rootSettlementId!==x.originalSettlementId&&<p>首次对账单　{paper?x.rootSettlementId:<a href={address(row.ownerId,x.rootSettlementId)}>{x.rootSettlementId}</a>}</p>}
   <p className="c04-consequence">{x.deltaFen<0?(row.c04.recoveryProgress?'返还、抵销及未处理余额单独列示，原付款记录保留。':'调减单独处理，未自动抵销，也未改动原付款。'):
    x.deltaFen===0?'本次只更正核算依据，无需另行付款。':reviewed?'本单已付 '+yuan(paid)+(row.c04.balance?.offsetFen?'　·　已抵销 '+yuan(row.c04.balance.offsetFen):'')+
     '　·　待付 '+yuan(row.c04.balance?.unpaidFen??x.deltaFen-paid):'调增仅涉及差额，需双方确认并通过独立复核后再付款。'}
    <span>客户退款 {yuan(x.customerRefundFen)}　·　平台收入变动 {yuan(x.platformRevenueFen)}</span></p>
   {paper?<><p>上次对账单摘要　<code>{x.originalStatementHash}</code></p><p>上次确认摘要　<code>{x.originalProofHash}</code></p></>:
    <details><summary>核对上次单据摘要</summary>
     <p>对账单　<code>{x.originalStatementHash}</code></p><p>确认凭证　<code>{x.originalProofHash}</code></p></details>}
  </section>
 </>;
}
function LineDetail({row,line,paper,payment}:{row:Row;line:Row;paper:boolean;payment?:Row}){
 if(line.sourceType==='C03_SCENE')return <SceneRentLine line={line} payment={payment} paper={paper}/>;
 if(line.sourceType==='C03_ADJUSTMENT')return <DesignationChange row={row} line={line} paper={paper}/>;
 if(line.sourceType==='C03_ADDITIONAL')return <AdditionalRentLine line={line} payment={payment} paper={paper}>
  {!paper&&<RentAdjustment key={row.id+'-'+row.revision+'-'+line.id} row={row} line={line}/>}
 </AdditionalRentLine>;
 if(line.sourceType==='C03_BASE')return <BaseRentLine line={line} payment={payment} paper={paper}/>;
 const {preview,parties,evidence}=line.sourceSnapshot;
 const {agreement:a,facts,calculation:c}=preview;
 const pending=c.slices.filter((s:Row)=>s.state==='REVIEW');
 const intervals=c.slices.filter((s:Row)=>s.state!=='PAYABLE'||s.sourceIds.length);
 const factsBlock=<div className="c04-source">
  <p>车辆 ID　{a.vehicleId}　·　VIN　{a.vin}</p>
  <p>原合作文件　{parties.contractNumber}　·　{a.number} 第 {a.version} 版</p>
  <p>有效授权　{period(a)} 前</p>
  <p>停供约定　{a.suspensionTerms}</p>
  <p>签约原件摘要　<code>{a.signedSha256}</code></p>
  <h5>供车及停供依据</h5>
  {facts.deployments.map((d:Row)=><p key={d.id}>投放 {d.id}　{period(d)} {d.exitRef?' · 退出 '+d.exitRef:''}</p>)}
  {facts.events.map((e:Row)=><p key={e.id}>{e.id}　{kinds[e.kind as keyof typeof kinds]} · {e.reason}　{period(e)}
    <br/>事实 {e.evidenceRef}{e.noticeRef&&' · 通知 '+e.noticeRef}{e.decisionRef&&' · 认定 '+e.decisionRef}{e.restoredRef&&' · 恢复 '+e.restoredRef}</p>)}
  {!!intervals.length&&<><h5>去重后的例外时段</h5>{intervals.map((s:Row,i:number)=><p key={i}>{period(s)}　{reasons[s.reason as keyof typeof reasons]}　{[s.deploymentId,...s.sourceIds].join(' · ')}</p>)}</>}
  <h5>{line.sourceSnapshot.adjustment?'新事实凭证摘要':'投放凭证摘要'}</h5>{evidence.map((e:Row,i:number)=><p key={e.id}>{i+1}　<code>{e.sha256}</code></p>)}
  {!paper&&<FinanceFiles ownerId={a.ownerId} ids={line.evidenceFileIds}/>}
 </div>;
 return <section className="c04-line">
  <div className="c04-pair"><h4>{a.plateNumber} <small>{a.number} · 第 {a.version} 版</small></h4><strong>{line.sourceSnapshot.adjustment?'本车重算 '+yuan(c.payableFen):yuan(line.payableAmount)}</strong></div>
  <div className="c04-measure">
   <div>自然月保底<strong>{yuan(c.monthlyAmountFen)}</strong></div>
   <div>计付时间<strong>{exactTime(c.payableMs)}</strong></div>
   <div>扣减停供<strong>{exactTime(c.suspendedMs)}</strong></div>
   <div>待核时间<strong>{exactTime(c.reviewMs)}</strong></div>
  </div>
  <p>{c.daysInMonth} 天为基数，按本月可计付时长所占比例折算，合计四舍五入至分。{c.vacantMs?'可供空置 '+exactTime(c.vacantMs)+' 已计付。':''}</p>
  {!!pending.length&&<div className="c04-pending"><b>待核参考额 {yuan(c.reviewCeilingFen)}，未计入本期应付</b>
   {pending.map((s:Row,i:number)=><div key={i}>{s.day}　{reasons[s.reason as keyof typeof reasons]}　{[s.deploymentId,...s.sourceIds].join(' · ')}</div>)}</div>}
  <p>{a.taxBasis}　·　每月 {a.statementDay} 日对账　·　{a.paymentTerms}</p>
  <p>开票约定　{a.invoiceTerms}</p>
  {!paper&&payment&&<p className="c04-paid">该车已付 {yuan(payment.paidFen)}{payment.offsetFen?'　·　已抵销 '+yuan(payment.offsetFen):''}　·　待付 {yuan(payment.unpaidFen)}
   {payment.dueOn&&'　·　约定付款日 '+payment.dueOn}</p>}
  {paper?factsBlock:<details><summary>核对签约、投放与停供原件</summary>{factsBlock}</details>}
  {!paper&&<CorrectionLinks row={row} line={line}/>}
 </section>;
}
function Statement({row,paper=false}:{row:Row;paper?:boolean}){
 const {statementHash,confirmation:proof}=row.c04;
 const {parties,adjustment}=row.lines[0].sourceSnapshot;
 const amended=row.lines[0].sourceType==='C03_ADJUSTMENT';
 const scene=row.lines[0].sourceType==='C03_SCENE';
 const extra=row.lines[0].sourceType==='C03_ADDITIONAL',rent=scene||extra||amended||row.lines[0].sourceType==='C03_BASE';
 const types=new Set(extra?row.lines.map((l:Row)=>l.sourceSnapshot.preview.kind):[]);
 const kind=scene?'主驾场景补差分成':amended?'指定租金调整':extra?(types.size>1?'指定及留用租金分成':types.has('RETENTION')?'留用租金分成':'指定租金分成'):rent?'基础月租分成':'固定保底';
 const title=amended?'指定租金调整单':adjustment?'固定保底更正单':'月度对账单';
 const basis=rent?row.lines.reduce((n:number,l:Row)=>n+l.sourceShareAmount,0):0;
 const pending=rent?0:row.lines.reduce((n:number,l:Row)=>n+l.sourceSnapshot.preview.calculation.reviewCeilingFen,0);
 const account=row.accountSnapshot;
 const reviewed=row.c04.status==='VERIFIED';
 const paid=row.c04.balance?.paidFen??(row.status==='PAID'?row.payableAmount:0);
 return <article className={paper?(rent?'c04-paper c04-revenue':'c04-paper'):'c04-statement'} aria-label={adjustment?title:kind+title}>
  <header className="c04-cover">
   <div className="c04-pair"><span>C04　/　{row.periodStart.slice(0,7)}　·　{kind}</span><b>{stage(row)}</b></div>
   <h3>{title}</h3>
   <p>{parties.ownerName}　与　{parties.platformName}</p>
   <small className="c04-metadata"><span>单据编号　{row.id}</span><span>流程版本 {row.revision}</span><span>编制于 {beijingTime(row.createdAt)}</span></small>
  </header>
  {amended?null:adjustment?<CorrectionSummary row={row} paper={paper} change={adjustment} reviewed={reviewed} paid={paid}/>:<div className="c04-totals">
   <div>{reviewed?'已复核应付':'拟对账金额'}<strong>{yuan(row.payableAmount)}</strong></div>
   <div>{rent?'归集基数':'待核参考额'}<strong>{yuan(rent?basis:pending)}</strong></div>
   <div>已核实付款<strong>{yuan(paid)}</strong></div>
   <div>待付余额<strong>{reviewed?yuan(row.c04.balance?.unpaidFen??row.payableAmount-paid):'待复核'}</strong></div>
  </div>}
  {row.lines.map((line:Row)=><LineDetail row={row} line={line} paper={paper} key={line.id} payment={row.c04.balance?.lines?.find((l:Row)=>l.lineId===line.id)}/>)}
  <RecoveryTrace row={row} paper={paper}/>
  <TransferTrace row={row} paper={paper}/>
  <section className="c04-proof">
   <h4>双方确认</h4>
   {paper&&<p>{row.periodStart.slice(0,7)}　·　{row.id}　·　{parties.ownerName} 与 {parties.platformName}</p>}
   {proof?<><p>凭证 {proof.documentNumber}　·　{beijingTime(proof.confirmedAt)}</p>
    <p>合作商　{proof.ownerSigner}　·　{proof.ownerAuthority}</p>
    <p>平台方　{proof.platformSigner}　·　{proof.platformAuthority}</p>
    <p>凭证摘要　<code>{proof.proofHash}</code></p>
    {!paper&&<FinanceFiles ownerId={row.ownerId} ids={proof.evidenceFileIds}/>}</>:<p>尚未登记双方确认凭证。仅核对本单明确列示的无争议部分，生成表单不代表已签署、复核或付款。</p>}
   {row.status==='REJECTED'&&<p>原因　{row.reviewReason}</p>}
   <p>收款账户　{account.accountName}　·　{account.bankName}　·　尾号 {account.accountNumber.slice(-4)}</p>
   {paper&&rent&&<p>{amended?'本次核对金额（调减）':reviewed?'已复核金额':'本次核对金额'}　{yuan(amended?-row.payableAmount:row.payableAmount)}　·　{row.lines.length} 项　·　流程版本 {row.revision}</p>}
   <p>本单仅列{kind}。时间均为北京时间，起点计入，终点不计入。</p>
   <p>对账单摘要　<code>{statementHash}</code></p>
   {paper?<div className="c04-signatures">
    {row.status==='SUBMITTED'&&!proof?<>{rent&&<p>签署地点 __________________</p>}<p>合作商有权代表签署 __________________　日期 ____________</p>
     <p>平台方有权代表签署 __________________　日期 ____________</p></>:
     <p>{proof?'核对联，双方确认内容和授权以归档原件为准。':'核对联，未提交或已撤回的单据不能用于确认。'}</p>}
    </div>:
    <button type="button" className="button" onClick={()=>{
     document.body.classList.add('c04-printing');
     try{window.print();}finally{document.body.classList.remove('c04-printing');}
    }}>打印对账单</button>}
  </section>
 </article>;
}

export function MonthlyStatement({row,reload}:{row:Row;reload:()=>Promise<void>}){
 const c04=row.c04,base='/admin/partner-settlements/'+encodeURIComponent(row.id);
 const record=cap('settlements.write'),draft=row.status==='DRAFT',submitted=row.status==='SUBMITTED';
 const independent=cap('settlements.review')&&!own(row.createdBy)&&!own(row.submittedBy)&&
  !own(c04.confirmation?.recordedBy)&&!row.lines.some((l:Row)=>l.sourceSnapshot.evidence.some((e:Row)=>own(e.adminId)));
 const common={revision:row.revision,after:reload};
 return <>
  <Statement row={row}/>
  <RecoveryActions row={row} path={base+'/recoveries'} reload={reload}/>
  <MonthlyTransferActions row={row} path={base+'/payments'} reload={reload}/>
  {createPortal(<Statement row={row} paper/>,document.body)}
  <DetailActions>
   {draft&&record&&<>
    <Command label="提交结算复核" submitLabel="提交待对账" path={base+'/submit'} {...common}
     note="提交后不可修改。双方对账完成后，请单独登记确认凭证。"/>
    <Command label="撤回草稿" path={base+'/discard-rent'} {...common} fields={[reason]} note={row.lines[0].sourceSnapshot.adjustment?'更正草稿将保留在历史记录中，可从上次单据重新发起。':'原单保留在历史记录中，相应明细可以重新制单。'}/>
   </>}
   {submitted&&record&&!c04.confirmation&&<Command label="登记双方确认" submitLabel="保存对账凭证"
     path={base+'/rent-confirmation'} {...common} afterUpload={()=>{}}
     fields={[textField('documentNumber','对账凭证编号'),textField('ownerSigner','合作商确认人'),textField('ownerAuthority','合作商授权依据'),
      textField('platformSigner','平台确认人'),textField('platformAuthority','平台授权依据'),
      {key:'confirmedAt',label:'双方确认时间（北京时间）',kind:'datetime-local',required:true},
      {...attachment(row.ownerId,'SETTLEMENT'),label:'双方对账原件'}]}
     build={v=>({...v,confirmedAt:confirmedTime(v.confirmedAt),statementHash:c04.statementHash})}
     note="请核验双方有权代表的真实凭证及其对应的对账单摘要。待核明细未计入本单，保存后仍须独立复核。"/>}
   {submitted&&independent&&(!c04.confirmation?
    <Command label="退回重编" path={base+'/review'} {...common} fields={[reason]} build={v=>({...v,decision:'REJECT'})}/>:
    <Command label="复核结算单" submitLabel="提交复核结论" path={base+'/review'} {...common} fields={[decision,reason]}
     note={'请核对双方签署权限、对账原件、时段、金额和收款账户。'+(row.payableAmount>0?'复核通过后仍须另行登记付款。':row.payableAmount<0?'调减需另行处理，不会自动抵销。':'无需付款。')}/>)}
  </DetailActions>
 </>;
}
