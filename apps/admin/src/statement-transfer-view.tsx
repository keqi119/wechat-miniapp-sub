import {api,moneyToCents} from './core';
import {Command,CommandInputError,FormFields,DetailActions,DetailSummary,decision,reason,textField,own,type Row} from './domain-ui';
import type {BusinessField} from './domain-commands';
import {hasPartnerCapability} from './partner-operations';
import {attachment,FinanceFiles} from './partner-finance-evidence';
import {beijingTime,yuan} from './partner-fixed-rent-model';
import './statement-transfer.css';

const can=(name:string)=>hasPartnerCapability(api.session?.user,'partner.'+name);
const paymentReader=()=>can('settlements.read')&&can('payments.read');
const states:Record<string,string>={
 REQUESTED:'已登记付款申请',UNKNOWN:'付款结果待查询',NOT_CREDITED:'未到账，正在核查',RETURNED:'已退回，待重新回查',
 FAILED:'失败结果待复核',PAID:'付款凭证待复核',CONFIRMED_PAID:'已核实付款',CONFIRMED_FAILED:'已确认付款失败',
};
const phases:Record<string,string>={SETTLED:'含抵销，已结清',OFFSET_REVIEW:'抵销待复核',NO_PAYMENT:'本期无需付款',UNPAID:'已复核，待付款',PARTIAL:'部分已付',PAID:'已付清',
 FAILED:'付款失败，待重新安排',IN_REVIEW:'银行结果待复核',IN_FLIGHT:'付款处理中'};
export function paymentStage(row:Row){
 const p=row.c04?.recoveryProgress||row.recoveryProgress;
 if(p)return p.phase==='RECOVERED'?'调减已结清':p.phase==='PARTIAL'?'调减部分处理':p.phase==='IN_REVIEW'?'调减待复核':'调减待处理';
 const balance=row.c04?.balance||row.paymentProgress;
 if(!balance)return '';
 if(balance.phase==='PARTIAL'&&balance.offsetFen)return '已部分结清，含抵销';
 const state=row.c04?.transfers?.at(-1)?.state||balance.currentState;
 return (balance.inFlightFen&&states[state])||phases[balance.phase]||'待核对付款';
}
export function settlementAmounts(row:Row){
 const p=row.c04?.recoveryProgress||row.recoveryProgress;
 if(p)return '待处理 '+yuan(p.outstandingFen);
 const balance=row.c04?.balance||row.paymentProgress;
 return balance?yuan(balance.paidFen)+' / '+yuan(balance.unpaidFen):'—';
}
const blocked=(row:Row)=>row.feedback?.some((f:Row)=>f.status==='OPEN');
const vehicle=(row:Row,id:string)=>{
 const a=row.lines.find((l:Row)=>l.id===id)?.sourceSnapshot?.preview?.agreement;
 return a?a.plateNumber+' · '+a.number+' 第 '+a.version+' 版':'车辆待核';
};
const dateField=(key:string,label:string):BusinessField=>({key,label,kind:'datetime-local',includeSeconds:true,required:true});
const local=(v:unknown)=>beijingTime(String(v)).replace(' ','T')+'+08:00';
function AmountPreview({rows,lines,unpaid}:{rows:unknown;lines:Row[];unpaid:number}){
 const values=Array.isArray(rows)?rows:[];
 const seen=new Set<string>();
 let total=0,valid=values.length>0;
 const details=values.map((value:Row,i)=>{
  const line=lines.find(l=>l.lineId===value.lineId);
  if(!line){valid=false;return null;}
  let amount=0;
  try{amount=moneyToCents(String(value.amountFen||''));}catch{valid=false;}
  if(!amount||amount>line.unpaidFen||seen.has(line.lineId))valid=false;
  seen.add(line.lineId);total+=amount;
  return <p key={i}>{line.display+'　'}待付 {yuan(line.unpaidFen)}{line.dueOn?'　·　约定 '+line.dueOn:''}</p>;
 });
 return <div className="c04-total-preview" role="status">
  {details}
  <div><span>本次申请<strong>{valid?yuan(total):'待填写核对'}</strong></span>
   <span>核付后剩余<strong>{valid?yuan(unpaid-total):'—'}</strong></span></div>
 </div>;
}
function requestAmounts(v:Record<string,unknown>,lines:Row[]){
 const ids=new Set<string>();
 for(const a of v.allocations as Row[]){
  const line=lines.find(l=>l.lineId===a.lineId);
  if(!line||ids.has(a.lineId))throw new CommandInputError('同一项车辆请合并为一行。');
  if(a.amountFen<=0||a.amountFen>line.unpaidFen)throw new CommandInputError('本次金额须大于零，且不能超过该车待付余额 '+yuan(line.unpaidFen)+'。');
  if(line.dueOn&&line.dueOn!==a.dueOn)throw new CommandInputError('请沿用已核实付款的到期日 '+line.dueOn+'。');
  ids.add(a.lineId);
 }
 return {...v,requestedAt:local(v.requestedAt)};
}
function Request({row,path,reload}:Props){
 const lines:Row[]=row.c04.balance.lines.filter((l:Row)=>l.unpaidFen>0).map((line:Row)=>({...line,display:vehicle(row,line.lineId)}));
 if(!lines.length||blocked(row)||!can('payments.record'))return null;
 const first=lines.length===1?lines[0]:undefined;
 return <Command label="登记付款申请" submitLabel="保存付款申请" path={path+'/requests'} revision={row.revision}
  afterUpload={()=>{}} after={reload} triggerTone="primary"
  note={'本单待付 '+yuan(row.c04.balance.unpaidFen)+'。按线下申请逐车登记，可分次支付。交易标识应唯一，保存不会向银行发起转账。'}
  initial={{allocations:[{lineId:first?.lineId||'',dueOn:first?.dueOn||'',dueBasis:first?.dueBasis||''}]}}
  fields={[textField('applicant','付款申请人'),dateField('requestedAt','申请时间（北京时间）'),
   textField('channel','付款渠道'),textField('transactionId','渠道交易标识'),
   {key:'allocations',label:'逐车分配',kind:'rows',required:true,fields:[
    {key:'lineId',label:'对应车辆',kind:'select',required:true,choices:lines.map(l=>({value:l.lineId,label:l.display}))},
    {key:'amountFen',label:'本次付款（元）',kind:'money',required:true},{key:'dueOn',label:'约定付款日',kind:'date',required:true},
    textField('dueBasis','到期日依据')]},{...attachment(row.ownerId,'PAYMENT'),label:'付款申请凭证'}]}
  renderFields={props=><><FormFields {...props}/><AmountPreview rows={props.values.allocations} lines={lines} unpaid={row.c04.balance.unpaidFen}/></>}
  build={v=>requestAmounts(v,lines)}/>;
}
type Props={row:Row;path:string;reload:()=>Promise<void>};
function currentOperator(t:Row){
 return own(t.recordedBy)||t.request.evidence.some((e:Row)=>own(e.adminId))
  ||t.events.some((e:Row)=>e.payload.evidence&&(own(e.recordedBy)||e.payload.evidence.some((f:Row)=>own(f.adminId))));
}
function Inquiry({row,path,reload,t}:{t:Row}&Props){
 const last=t.events.at(-1);
 const shared={revision:row.revision,after:reload,afterUpload:()=>{}};
 if(['FAILED','PAID'].includes(t.state)){
  if(!last||!can('payments.review')||currentOperator(t))return null;
  const failed=t.state==='FAILED';
  return <Command {...shared} triggerTone="primary" label="独立复核回查" path={path+'/reconcile'} submitLabel="提交核对结果"
   note={failed?'请核对银行明确失败的凭证。通过后才可重新申请，退回仅要求继续核查原交易。':
    '请核对 '+yuan(t.amount)+' 的金额、收款账户、回单和交易标识。通过后才计入已付，退回仍须继续核查。'}
   fields={[{...decision,choices:[{value:'APPROVE',label:failed?'确认交易失败':'确认实际付款'},{value:'REJECT',label:'退回继续核查'}]},reason]}
   build={v=>{
    if(!failed&&v.decision==='APPROVE'&&blocked(row))throw Error('结算异议待处理，暂不能确认付款。');
    return {...v,observationId:last.id};
   }}/>;
 }
 if(!can('payments.record')||!['REQUESTED','UNKNOWN','NOT_CREDITED','RETURNED'].includes(t.state))return null;
 const when={key:'outcome',value:'PAID'};
 return <Command {...shared} triggerTone="primary" label="登记银行回查" submitLabel="保存回查结果" path={path+'/results'}
  note={'对应交易 '+t.request.transactionId+'，申请金额 '+yuan(t.amount)+'。未到账或结果不明时继续核查同一笔，勿重复转账。'}
  fields={[dateField('queriedAt','查询时间（北京时间）'),textField('queryRef','查询编号'),
   {key:'outcome',label:'银行结果',kind:'select',required:true,choices:[
    {value:'UNKNOWN',label:'结果未知'},{value:'NOT_CREDITED',label:'未到账'},{value:'FAILED',label:'已明确失败'},{value:'PAID',label:'已付款，有银行回单'}]},
   {...dateField('paidAt','实付时间（北京时间）'),when},{key:'amountFen',label:'回单金额（元）',kind:'money',required:true,when},
   {...textField('receipt','银行回单号'),when},{key:'note',label:'情况说明',kind:'textarea',required:true},
   {...attachment(row.ownerId,'PAYMENT'),label:'银行回查或回单凭证'}]}
  build={v=>{
   if(v.outcome==='PAID'&&v.amountFen!==t.amount)throw new CommandInputError('回单与申请金额不一致，请继续核查。');
   return {...v,queriedAt:local(v.queriedAt),...(v.outcome==='PAID'?{paidAt:local(v.paidAt)}:{})};
  }}/>;
}
export function MonthlyTransferActions(props:Props){
 const {row,path}=props,{balance,transfers,status}=row.c04;
 if(status!=='VERIFIED'||!balance||!paymentReader()||!Array.isArray(transfers))return null;
 const t=transfers.at(-1);
 return <>
  <DetailSummary>
   {blocked(row)&&<p className="c04-pending">有结算异议待处理。请先核清异议，再申请或确认付款。</p>}
   {t&&balance.inFlightFen>0&&<div className="c04-transfer-overview">
    <strong>{paymentStage(row)}　{yuan(t.amount)}</strong>
    <p>{t.request.channel}　·　{t.request.transactionId}　·　收款尾号 {row.accountSnapshot.accountNumber.slice(-4)}</p>
    <p>该笔已包含在待付余额内。{['FAILED','PAID'].includes(t.state)?'请由其他人员核对原件。':'请继续查询原交易。'}</p>
    <details><summary>核对本次申请与回查凭证</summary><History row={row} t={t}/></details>
   </div>}
  </DetailSummary>
  <DetailActions>
   {row.status==='APPROVED'&&balance.unpaidFen>0&&!balance.inFlightFen&&!balance.pendingOffsetFen&&<Request {...props} key={'request-'+row.id+'-'+row.revision}/>}
   {row.status==='PAYMENT_RECORDED'&&!!balance.inFlightFen&&t&&
    <Inquiry {...props} t={t} key={t.id+'-'+row.revision} path={path+'/'+encodeURIComponent(t.id)}/>}
  </DetailActions>
 </>;
}

const eventNames:Record<string,string>={PAID:'银行回单已登记',FAILED:'银行已反馈失败',UNKNOWN:'查询时结果未知',NOT_CREDITED:'查询时未到账'};
function History({row,t}:{row:Row;t:Row}){
 const request=t.request;
 return <ol className="c04-history">
  <li><div className="c04-pair"><strong>付款申请</strong><time>{beijingTime(request.requestedAt)}</time></div>
   <p>{request.applicant}　·　{request.channel}<br/>交易标识 {request.transactionId}</p>
   {request.allocations.map((a:Row)=><p key={a.lineId}>{vehicle(row,a.lineId)}　{yuan(a.amountFen)}<br/>
    约定付款日 {a.dueOn}　·　{a.dueBasis}</p>)}
   <FinanceFiles ownerId={row.ownerId} ids={request.evidenceFileIds} kind="payments"/>
  </li>
  {t.events.map((e:Row)=>{
   const data=e.payload;
   return <li key={e.id}><div className="c04-pair">
    <strong>{eventNames[e.kind]||states[e.kind]}</strong>{(data.queriedAt||e.createdAt)&&<time>{beijingTime(data.queriedAt||e.createdAt)}</time>}
   </div>
   {data.queryRef&&<p>查询编号 {data.queryRef}</p>}
   {data.paidAt&&<p>回单金额 {yuan(data.amountFen)}<br/>交易时间 {beijingTime(data.paidAt)}<br/>回单 {data.receipt}</p>}
   <p>{data.note||data.reason}</p>
   {data.evidenceFileIds&&<FinanceFiles ownerId={row.ownerId} ids={data.evidenceFileIds} kind="payments"/>}
   </li>;
  })}
 </ol>;
}
export function TransferTrace({row,paper}:{row:Row;paper:boolean}){
 const {balance,transfers}=row.c04;
 if(!balance)return null;
 const show=!paper&&paymentReader()&&Array.isArray(transfers);
 if(!show||!transfers.length)return balance.inFlightFen>0?
  <p className="c04-processing">待付余额中有 {yuan(balance.inFlightFen)} 正在处理，尚未计入实付。</p>:null;
 return <section className="c04-trace" aria-label="付款追踪">
  <div className="c04-pair"><h4>付款追踪</h4><span>共 {transfers.length} 笔申请</span></div>
  {balance.inFlightFen>0&&<p>其中 {yuan(balance.inFlightFen)} 正在处理，已包含在待付余额内。</p>}
  {[...transfers].reverse().map((t:Row,i)=><details key={t.id+'-'+t.state} open={i===0}>
   <summary>第 {t.version} 笔　{yuan(t.amount)}　·　{states[t.state]}</summary>
   <History row={row} t={t}/>
  </details>)}
 </section>;
}
