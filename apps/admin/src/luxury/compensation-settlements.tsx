import {useState} from 'react';
import {api,date,money,can} from '../core';
import {Gate,ReadState} from './workspace';
import {ReceiptOriginal} from './receipt-original';
import {CaseQueue} from './case-queue';
import {addr,Blockers,command,Facts,Form,Link,useDocument,type Field,type Work} from './scene-workspace';
import {cases,iso,nameOf,settlements,type Row,type ScopedSceneProps} from './scene-models';

export function CompensationSettlementsPage(props:ScopedSceneProps={}){return <Gate finance><CaseQueue {...props} finance render={(c,w,write)=><Ledger c={c} work={w} write={write} orderId={props.orderId}/>}/></Gate>;}
type LedgerProps={c:Row;work:Work;write:boolean;orderId?:string};
function Ledger({c,work,write,orderId}:LedgerProps){
 const [selection,choose]=useState(''),rows=c.settlements as Row[],s=rows.find(r=>r.id===selection)||rows.at(-1);
 if(!s)return <p>运营尚未提出结算草案。</p>;
 return <section><h3>结算版本</h3><label>核对记录<select value={s.id} disabled={work.locked} onChange={e=>choose(e.target.value)}>{rows.map(v=><option value={v.id} key={v.id}>{v.id} · {nameOf(v.status)} · v{v.revision}</option>)}</select></label>
 <Settlement key={s.id} c={c} s={s} work={work} write={write} orderId={orderId}/></section>;
}
function Settlement({c,s,work,write,orderId}:LedgerProps&{s:Row}){
 const path=addr(settlements,s.id),read=useDocument<Row>(path+'/finance','luxury-settlements.read',{orderId,recordId:s.id,idField:'settlementId'}),f=read.value;
 if(!f)return <ReadState {...read}/>;
 const same=f.revision===s.revision&&f.sourceHash===s.sourceHash&&f.status===s.status;
 const run=(action:string,title:string,body:Row)=>command(work,path+'/'+action,title,body,path+'/finance',[addr(cases,c.id)]);
 const locked=work.locked||!same,body={revision:f.revision,sourceHash:f.sourceHash};
 const billIds=[...new Set<string>([...f.lines.flatMap((l:Row)=>[l.chargeBillId,...l.adjustments.map((r:Row)=>r.billId),...l.credits.map((r:Row)=>r.billId)]),...f.refunds.map((r:Row)=>r.billId)].filter(Boolean))];
 return <section><Facts items={[[ '当前状态',nameOf(f.status)],['冻结来源摘要',f.sourceHash],['事实版本',s.factRevision],['客户回应',nameOf(s.customerResponse)||'尚无回应'],['独立复核',date(s.reviewedAt)],['客户确认',date(s.confirmedAt)],['执行记录',date(s.executedAt)],['舍入调整',money(s.calculation?.roundingAdjustmentFen)],['核算净额',money(s.calculation?.netFen)]]}/>
 {!same&&<p role="alert">结算来源已变化，请刷新核对当前版本。</p>}
 <Blockers items={s.blockers}/><Blockers items={f.blockers}/>
 {s.calculation?.lines?.map((l:Row)=><div key={l.key}><p>{nameOf(l.kind)} · {date(l.startAt)} 至 {date(l.endAt)} · {money(l.displayFen)} {s.disputedLineKeys?.includes(l.key)&&<strong>有异议</strong>}</p><small>核算行 {l.key}</small></div>)}
 {f.deadline&&<><Facts items={[[ '补偿起算时间',date(f.deadline.triggerAt)],['办理期限',f.deadline.workingDays+' 个工作日'],['补偿到期时间',f.deadline.status==='CALCULATED'?date(f.deadline.dueAt):'待核定']]}/>{f.deadline.status==='CALENDAR_REQUIRED'&&<p role="status">缺少{f.deadline.missingYear}年工作日历，补偿期限待核定。</p>}</>}
 {write&&same&&s.availableActions?.includes('review')&&<button className="button" disabled={locked} onClick={()=>run('review','复核当前结算',body)}>复核当前结算</button>}
 {write&&same&&f.availableActions?.includes('execute')&&<button className="button primary" disabled={locked} onClick={()=>run('execute','执行客户已确认结算',body)}>执行客户已确认结算</button>}
 {write&&same&&f.availableActions?.includes('unperformed')&&f.unperformedCommand&&<button className="button" disabled={locked} onClick={()=>run('unperformed','执行未履行服务减免',{...body,exitFactHash:f.unperformedCommand.exitFactHash,exitAmountHash:f.unperformedCommand.exitAmountHash})}>执行未履行服务减免</button>}
 <h3>服务减免与应收账单</h3>{!f.lines.length&&<p>暂无入账明细。</p>}{f.lines.map((l:Row)=><div key={l.id}><p>{nameOf(l.kind)} · {l.direction===-1?'冲回':'入账'} · {money(l.amount)} <Link view="bills" id={l.chargeBillId}>查看应收账单</Link></p>{l.adjustments.map((a:Row)=><p key={a.id}>服务减免{a.direction===-1?'冲回':''} {money(a.amount)} · <Link view="bills" id={a.billId}>账单 {a.billId}</Link></p>)}</div>)}
 <h3>补偿抵扣</h3>{f.lines.flatMap((l:Row)=>[...l.credits.map((a:Row)=><p key={a.id}>抵扣 {money(a.amount)} · 已释放 {money(a.releasedAmount)} · <Link view="bills" id={a.billId}>账单 {a.billId}</Link></p>),...l.releasedCredits.map((a:Row)=><p key={a.id}>冲回抵扣 {money(a.amount)} · {a.creditId}</p>)])}
 <h3>实际净现金</h3>{billIds.length?billIds.map(id=><BillCash key={id} id={id} orderId={orderId}/>):<p>暂无关联现金账单。</p>}
 <h3>原路退款</h3>{f.refunds.map((r:Row)=><p key={r.id}>应退 {money(r.amount)} · 已完成 {money(r.completedAmount)} · 剩余 {money(r.remainingAmount)} · {nameOf(r.status)} · 退款到期时间 {r.dueAt?date(r.dueAt):'待核定'} · <Link view="bills" id={r.billId}>核对账单</Link>{r.requiresRefundSourceReview&&' · 待核对原支付来源'}</p>)}{!f.refunds.length&&<p>暂无原路退款义务。</p>}
 <h3>额外现金赔付</h3>{!f.payouts.length&&<p>暂无额外出款。</p>}{f.payouts.map((p:Row)=><Payout key={p.id+':'+p.revision} p={p} write={write&&same} locked={locked} run={b=>run('payouts','办理额外现金赔付',b)}/>)}</section>;
}
function BillCash({id,orderId}:{id:string;orderId?:string}){return can(api.session?.user.permissions||[],'bills.read')?<BillFacts id={id} orderId={orderId}/>:<Link view="bills" id={id}>在账单核对净现金记录</Link>;}
function BillFacts({id,orderId}:{id:string;orderId?:string}){
 const read=useDocument<Row>(addr('/admin/bills',id),'bills.read',{orderId,recordId:id}),b=read.value;
 const fields=[['原应收','grossAmount'],['服务减免','serviceReductionAmount'],['有效应收','effectiveReceivableAmount'],['净实付','netCashAppliedAmount'],['补偿抵扣','creditAmount'],['待付','payableAmount'],['待退现金','cashRefundDueAmount']];
 const verified=b?.balanceReview===false&&fields.every(([,key])=>Number.isSafeInteger(b[key]));
 return <div><Link view="bills" id={id}>账单 {id}</Link>{!b?<ReadState {...read}/>:verified?<Facts items={fields.map(([label,key])=>[label,money(b[key])])}/>:<p role="status">账单余额来源待核对</p>}</div>;
}
const payoutTitles:Record<string,string>={record:'登记银行入账回单',trace:'追踪原笔出款',confirm:'独立确认银行回单',verifyFailure:'核验原笔未转账'};
function Payout({p,write,locked,run}:{p:Row;write:boolean;locked:boolean;run:(v:Row)=>unknown}){
 const [action,set]=useState(''),[opened,open]=useState(false);
 const allowed=(p.availableActions||[]).filter((v:string)=>payoutTitles[v]),original=action==='confirm'||action==='verifyFailure';
 const fields:Field[]=original?[{key:'verified',label:action==='confirm'?'已核验原始回单的收款、金额与到账结果':'已核验原始失败回执且未转账',type:'check'}]:[
 {key:'bankCode',label:'付款银行代码'},{key:'payerName',label:'付款方户名'},{key:'externalReceipt',label:'原始银行流水号'},{key:'amount',label:'回单金额（整数分）',type:'integer'},
 ...(action==='record'?[{key:'accountNumber',label:'原始回单收款账号',type:'secret' as const},{key:'paidAt',label:'实际入账时间',type:'time' as const}]:[{key:'outcome',label:'原笔结果',options:[{value:'UNKNOWN',label:'结果未知'},{value:'FAILED',label:'原笔失败，待独立核验'}]}]),
 {key:'evidenceFileId',label:'原始银行回单',type:'file',purpose:'refund-bank'}];
 return <section><Facts items={[[ '出款单',p.id],['来源金额',money(p.originalAmount)],['已撤销',money(p.cancelledAmount)],['本次应付',money(p.amount)],['状态',nameOf(p.status)],['收款账号',p.maskedAccount||'待客户绑定'],['实际到账',date(p.paidAt)]]}/><Blockers items={p.blockers}/>
 {write&&allowed.length>0&&<label>出款事项<select disabled={locked} value={action} onChange={e=>{set(e.target.value);open(false);}}><option value="">请选择</option>{allowed.map((a:string)=><option value={a} key={a}>{payoutTitles[a]}</option>)}</select></label>}
 {write&&allowed.includes(action)&&<>{original&&p.receiptFileId&&<><ReceiptOriginal key={action+':'+p.receiptHash} fileId={p.receiptFileId} fileHash={p.receiptFileHash} onRead={()=>open(true)}/><p>回单记录摘要 {p.receiptHash}</p></>}
 <Form key={action} title={payoutTitles[action]} locked={locked||(original&&(!opened||!p.receiptHash))} fields={fields} submit={v=>{
 const base={payoutId:p.id,revision:p.revision};
 if(original)return run({...base,action:action==='confirm'?'CONFIRM':'VERIFY_FAILURE',receiptHash:p.receiptHash,...(action==='confirm'?{verifiedBankReceipt:true}:{verifiedNoTransfer:true})});
 if(Number(v.amount)!==p.amount||!Number.isSafeInteger(Number(v.amount))||!p.recipientHash)throw Error('原始回单金额或收款信息与当前出款单不一致');
 const receipt={...base,amount:Number(v.amount),recipientHash:p.recipientHash,evidenceFileId:v.evidenceFileId,bankCode:v.bankCode,payerName:v.payerName,externalReceipt:v.externalReceipt};
 return run(action==='record'?{...receipt,action:'RECORD',accountNumber:v.accountNumber,paidAt:iso(v.paidAt),result:'SETTLED'}:{...receipt,action:'TRACE',outcome:v.outcome});
 }}/></>}</section>;
}
