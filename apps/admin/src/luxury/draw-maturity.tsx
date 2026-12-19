import {useCallback,useRef,useState} from 'react';
import {api,ApiError,can,money,moneyToCents} from '../core';
import {FormFields} from '../domain-ui';
import {ErrorNotice} from '../ui';
import {useRead} from './workspace';
import {settlementRight} from './scene-models';
import {assertMaturity,captions,causes,exitLabels,timeUsed,type Step,type Sheet,type Figures,type Cause} from './draw-maturity-model';
import {DrawClosure} from './draw-closure';
import './draw-maturity.css';

const stamp=(t:number)=>new Date(t+28800000).toISOString().slice(0,19).replace('T',' ');
const resultStates={PROPOSE_EXIT:'PROPOSED',PROPOSE:'PROPOSED',WITHDRAW:'OPEN',REVIEW:'PRESENTED',EXECUTE:'EXECUTED'};
type Input={action:Step;revision:number;sourceHash:string;idempotencyKey:string;note?:string;cause?:Cause;excludedFen?:number;lastMonth?:{finalRentFen:number;reviewedKm?:number};evidenceFileIds?:string[];confirmed?:boolean};
function cents(v:string){try{return moneyToCents(v);}catch{return -1;}}
function Receipt({a,p}:{a:Figures;p:NonNullable<Sheet['posting']>}){
 const [label,amount]:[string,number]=p.unpaidFen?[a.termination?'待付解除补偿':'待补订阅费',p.unpaidFen]:a.balanceDueFen?[a.termination?'解除补偿已付':'补差已结清',a.balanceDueFen]:
  p.refundPendingFen?['待退保证金',p.refundPendingFen]:a.refundFen?['本次保证金已退回',p.returnedFen]:['本次应付余额',0];
 return <aside>
  <span>{label}</span><strong>{money(amount)}</strong>
  {!!a.termination?.rentRefundFen&&<><span>订阅费已退 {money(p.rentReturnedFen)}</span>
   <span>订阅费待退 {money(p.rentPendingFen)}</span></>}
  {a.refundFen>0?<><span>本次应退保证金 {money(a.refundFen)}</span><span>其中已退 {money(p.returnedFen)}</span></>:
   <><span>保证金已冲抵 {money(p.appliedFen)}</span>
    <span>{a.balanceDueFen?'另已付 '+money(a.balanceDueFen-p.unpaidFen):'无需另行支付'}</span></>}
  {(p.refundPendingFen>0||!!p.rentPendingFen)&&<span>退款截止 <time>{p.refundDueAt?stamp(p.refundDueAt):'工作日历待核对'}</time></span>}
 </aside>;
}
function Breakdown({a,exclude,posting}:{a:Figures;exclude:number;posting?:Sheet['posting']}){
 const due=a.termination?a.chargeFen:a.outstandingFen-exclude,applied=a.termination?0:Math.min(a.availableFen,due);
 function lines(data:[string,number][]){
  return data.map(([k,v])=><div key={k}><span>{k}</span><b>{money(v)}</b></div>);
 }
 return <div className="dm-columns">
  {a.termination?<section><h5>提前解除</h5>
   {lines([['签约月费',a.monthlyFen],['已付订阅费',a.paidRentFen],['有效履行费用',a.termination.validRentFen],
    ['应退订阅费',a.termination.rentRefundFen],['提前解除补偿',a.chargeFen]])}
  </section>:<section><h5>最低付费承诺</h5>
   {lines([['签约月费',a.monthlyFen],['最低 3 个月',a.minimumFen],['已付 '+a.paidMonths+' 个月',a.paidRentFen],
    ['原差额',a.outstandingFen],['本次免计',exclude],['核对后应补',due]])}
  </section>}
  <section><h5>履约保证金</h5>
   {lines([['实收',a.depositReceivedFen],['此前已冲抵',a.priorAppliedFen],['此前已退回',a.priorReturnedFen],[posting?'入账前已预留':'其他待退及预留',a.priorReservedFen],
    [posting?'入账前可用':'可用',a.availableFen],[a.termination?'本次应退':posting?'本次已冲抵':'拟用于补差',a.termination?a.refundFen:applied]])}
  </section>
  {posting?<Receipt a={a} p={posting}/>:<aside><span>{a.termination&&due?'待付解除补偿':due>applied?'扣除冲抵后待补':'拟退保证金'}</span>
   <strong>{money(due>applied?due-applied:a.availableFen-applied)}</strong>
   <span>{a.termination?'不重复收取最低承诺补款。保证金单独退回。':'仅含本次最低付费承诺和保证金。'}</span>
  </aside>}
 </div>;
}
function Statement({s,path,refresh,onClosed}:{s:Sheet;path:string;refresh:()=>void;onClosed?:()=>void}){
 const a=s.amounts,permissions=api.session?.user.permissions??[];
 const canDo=(x:Step)=>s.actions.includes(x)&&settlementRight(api.session?.user,true);
 const propose=canDo('PROPOSE')&&can(permissions,'files.write'),review=canDo('REVIEW'),execute=canDo('EXECUTE');
 const early=canDo('PROPOSE_EXIT')&&!!s.exitOption&&can(permissions,'files.write');
 const [reason,select]=useState<Cause|''>(early||a?.outstandingFen?'':'FULFILLED');
 const [exempt,edit]=useState(''),[note,why]=useState(''),[withdraw,explain]=useState('');
 const [proof,attach]=useState<string[]>([]),[confirm,check]=useState(false);
 const [pending,keep]=useState<Input>(),[loading,setBusy]=useState(false),[error,fail]=useState<unknown>();
 const [locked,block]=useState(false),lock=useRef(false);
 const frozen=loading||!!pending||locked;
 const [rent,updateRent]=useState(''),[allowance,updateKm]=useState('');
 const last=s.exitOption?.lastMonth,voluntary=reason==='VOLUNTARY_EXIT';
 const finalRentFen=cents(rent),reviewedKm=/^[0-9]+$/.test(allowance)?Number(allowance):-1;
 const allowanceKm=voluntary?last?.voluntaryKm:reviewedKm;
 const validLast=!last||finalRentFen>=0&&finalRentFen<=s.exitOption!.monthlyFen&&
  (voluntary||reviewedKm>=0&&reviewedKm<=last.monthlyKm);
 const delta=last&&validLast?s.exitOption!.monthlyFen-finalRentFen:0;
 const compensation=voluntary&&s.exitOption?Math.min(s.exitOption.monthlyFen,
  Math.max(0,(3-s.exitOption.paidMonths)*s.exitOption.monthlyFen+delta)):0;
 const needsAmount=reason==='SUPPLIER'||reason==='RELEASED';
 const exclude=needsAmount?cents(exempt):0;
 const valid=!!reason&&(early?validLast&&Object.hasOwn(exitLabels,reason)&&(reason!=='VOLUNTARY_EXIT'||s.exitOption?.voluntaryAllowed):
  !needsAmount||!!a&&exclude>0&&exclude<=a.outstandingFen);
 async function send(action:Step){
  if(!canDo(action)||locked||lock.current||pending&&pending.action!==action)return;
  if((action==='PROPOSE'||action==='PROPOSE_EXIT')&&(!(action==='PROPOSE'?propose:early)||!valid||!note.trim()||!proof.length||proof.length>6)||
    (action==='REVIEW'||action==='EXECUTE')&&!confirm||action==='WITHDRAW'&&!withdraw.trim())return;
  const body=pending??{revision:s.revision,sourceHash:s.sourceHash,idempotencyKey:crypto.randomUUID(),action,
   ...(action==='PROPOSE'||action==='PROPOSE_EXIT'?{cause:reason as Cause,...(action==='PROPOSE'?{excludedFen:exclude}:last?{lastMonth:{finalRentFen,...(voluntary?{}:{reviewedKm})}}:{}),evidenceFileIds:proof,note:note.trim()}:
    action==='WITHDRAW'?{note:withdraw.trim()}:action==='EXECUTE'?{confirmed:true}:{})};
  lock.current=true;setBusy(true);fail(undefined);
  try{
   const next=assertMaturity(await api.request<Sheet>(path,{permission:'luxury-settlements.write',method:'POST',body}),s.orderId);
   if(next.revision!==s.revision+1||next.state!==resultStates[action]&&!(action==='WITHDRAW'&&next.state==='WAITING'))throw Error('记录已更新，请刷新核对后操作。');
   block(true);keep(undefined);refresh();
  }catch(e){
   const retry=e instanceof ApiError&&(e.code==='NETWORK_ERROR'||e.status>=500);
   keep(retry?body:undefined);block(!retry);fail(e);
  }finally{setBusy(false);lock.current=false;}
 }
 return <>
  <header><h4>{a?.termination||s.exitOption?'提前解除':'到期结算'}　·　{early&&s.state==='WAITING'?'待拟定':captions[s.state]}</h4>
   <button className="button" type="button" disabled={loading} onClick={refresh}>刷新结算</button>
  </header>
  {early&&s.exitOption&&<details open={s.state==='OBJECTED'||undefined}>
   <summary>拟定整单提前解除</summary>
   <p>已实际收车。暂停期间仍保留权益，只有客户明确确认整体解除后才结束订阅。请先取得解除依据。</p>
   <fieldset disabled={frozen}>
    <legend>核对解除原因与费用</legend>
    <div className="dm-inputs">
     <label>解除原因<select value={reason} onChange={e=>{select(e.target.value as Cause);updateRent('');updateKm('');}}>
      <option value="">选择解除原因</option>
      {Object.entries(exitLabels).map(([key,title])=><option key={key} value={key}
       disabled={key==='VOLUNTARY_EXIT'&&!s.exitOption?.voluntaryAllowed}>{title}</option>)}
     </select></label>
     <span>签约月费 {money(s.exitOption.monthlyFen)}　已付 {s.exitOption.paidMonths} 个月</span>
     {last&&<span>末月用车 {timeUsed(last.usedMs)}　实驶 {last.verifiedKm} 公里　原额度 {last.monthlyKm} 公里</span>}
     {last&&reason&&<>
      <label>末月有效租金（元）<input value={rent} inputMode="decimal" placeholder="按解除确认单填写" maxLength={12}
       onChange={e=>updateRent(e.target.value)}/></label>
      {rent&&(finalRentFen<0||finalRentFen>s.exitOption.monthlyFen)&&<span className="dm-alert">租金须为非负金额，不可超过签约月费。</span>}
      {voluntary?<span>按用车时长折算额度 {last.voluntaryKm} 公里</span>:
       <label>核定末月额度（公里）<input value={allowance} inputMode="numeric" placeholder="按责任核定" maxLength={10}
        onChange={e=>updateKm(e.target.value)}/></label>}
      {!voluntary&&allowance&&(reviewedKm<0||reviewedKm>last.monthlyKm)&&<span className="dm-alert">请填非负整数，不可超过原月额度。</span>}
      {valid&&<span>应退订阅费 {money(delta)}　{last.verifiedKm>allowanceKm!?'超出 '+(last.verifiedKm-allowanceKm!)+' 公里，另行核算':'未超额度'}</span>}
     </>}
     {valid&&<b>提前解除补偿 {money(compensation)}</b>}
    </div>
    <p>{s.supplyReview?'存在供车异常，请核对责任，不能认定为客户自愿解除。':'自愿解除补偿不超过一个签约月费及剩余未履行的最低付费承诺。'} 不另收最低承诺补款，保证金单独结算。</p>
    <label>客户可见的解除说明<textarea rows={2} maxLength={800} value={note} placeholder="说明收车时间、解除依据和费用，请勿填写内部资料。" onChange={e=>why(e.target.value)}/></label>
    <FormFields fields={[{key:'proof',kind:'files',label:'解除与交还凭证（1 至 6 份）',required:true,
     downloadAllowed:can(permissions,'files.read'),uploadFields:{purpose:'evidence'}}]} values={{proof}}
     setValues={v=>attach(v.proof as string[])} disabled={frozen}/>
    <button type="button" className="button primary" disabled={frozen||!valid||!note.trim()||!proof.length||proof.length>6}
      onClick={()=>send('PROPOSE_EXIT')}>提交独立复核</button>
   </fieldset>
  </details>}
  {!s.exitOption&&s.blockers.map(x=><p key={x} className="dm-alert">{x}</p>)}
  {s.state==='CHANGED'&&<p className="dm-alert">收付或交还凭据已更新，原明细暂停使用。请先核对变化原因。</p>}
  {a&&<>
   <div className="dm-facts">
    <span>累计用车 <b>{timeUsed(a.usedMs)}</b></span>
    <span>{a.termination?'解除后终止':'到期失效'} <b>{timeUsed(a.termination?.endedMs??a.expiredMs)}</b></span>
    <span>其中已付未用 <b>{timeUsed(a.paidExpiredMs)}</b></span>
   </div>
   <div className="dm-meta"><span>实际收车 <time>{stamp(s.receivedAt!)}</time></span>
    <span>合同有效至 <time>{stamp(s.expiresAt)}</time></span><span>到期提醒 <span>{s.noticeCount} 次</span></span></div>
   {s.customerNote&&<p className="dm-alert">客户异议　{s.customerNote}</p>}
   {propose&&s.supplyReview&&a.outstandingFen>0&&<p className="dm-alert">存在供车异常或缺少到期提醒。请先核实受影响期间和免计金额，不能直接归责客户。</p>}
   {a.termination?.lastMonth&&<div className="dm-facts">
    <span>末月有效租金 <b>{money(a.termination.lastMonth.finalRentFen)}</b></span>
    <span>末月实驶 <b>{a.termination.lastMonth.verifiedKm} 公里</b></span>
    <span>核定额度 <b>{a.termination.lastMonth.allowanceKm} 公里</b></span>
    <span>超里程另行核算</span>
   </div>}
   <Breakdown a={a} posting={s.posting} exclude={propose&&valid?exclude:a.excludedFen}/>
   {s.posting&&<div className="dm-meta"><span>客户确认 <time>{stamp(s.posting.confirmedAt)}</time></span>
    <span>结算入账 <time>{stamp(s.posting.postedAt)}</time></span></div>}
   {s.cause&&<div className="dm-review">
    <strong>{causes[s.cause]}</strong><span>{s.note}</span>
    {s.evidence.map((f,i)=><a key={f.id} target="_blank" rel="noopener noreferrer"
     href={api.luxuryMaturityFileUrl(s.orderId,f.id)}>核对凭证 {i+1}（{Math.ceil(f.size/1024)} KB）</a>)}
   </div>}
   {propose&&<fieldset disabled={frozen}>
    <legend>{s.state==='OBJECTED'?'按异议重新核对':'拟定结算明细'}</legend>
    <div className="dm-inputs">
     <label>核定依据<select value={reason} onChange={e=>{select(e.target.value as Cause);edit('');}}>
      {a.outstandingFen>0?<><option value="">选择依据</option>
       {!s.supplyReview&&<option value="CUSTOMER">{causes.CUSTOMER}</option>}
       <option value="SUPPLIER">{causes.SUPPLIER}</option><option value="RELEASED">{causes.RELEASED}</option>
      </>:<option value="FULFILLED">{causes.FULFILLED}</option>}
     </select></label>
     {needsAmount&&<label>免计金额（元）<input inputMode="decimal" value={exempt} onChange={e=>edit(e.target.value)} placeholder="最多两位小数"/>
      {!valid&&<span className="dm-alert">请输入大于零且不超过 {money(a.outstandingFen)} 的金额。</span>}</label>}
    </div>
    <label>给客户的核对说明<textarea rows={2} maxLength={800} value={note} placeholder="写明供车情况、核对区间及计算依据，请勿填写内部资料。" onChange={e=>why(e.target.value)}/></label>
    <FormFields fields={[{key:'proof',kind:'files',label:'内部凭证（1 至 6 份）',required:true,
      downloadAllowed:can(permissions,'files.read'),uploadFields:{purpose:'evidence'}}]} values={{proof}}
      setValues={v=>attach(v.proof as string[])} disabled={frozen}/>
    <button type="button" className="button primary" onClick={()=>send('PROPOSE')}
     disabled={frozen||!valid||!note.trim()||!proof.length||proof.length>6}>提交独立复核</button>
   </fieldset>}
   {review&&<div className="dm-command"><label><input type="checkbox" disabled={frozen} checked={confirm}
    onChange={e=>check(e.target.checked)}/> 已核对供车、收车、收付款及免计凭证</label>
    <button className="button primary" type="button" disabled={!confirm||frozen} onClick={()=>send('REVIEW')}>复核并交客户核对</button></div>}
   {s.state==='PROPOSED'&&!review&&<p>由另一位有权限的同事复核，复核通过后客户可查看明细。</p>}
   {execute?<div className="dm-command"><label><input type="checkbox" disabled={frozen} checked={confirm}
    onChange={e=>check(e.target.checked)}/> 已核对客户确认的金额。入账不会自动扣款或退款。</label>
    <button className="button primary" type="button" disabled={!confirm||frozen} onClick={()=>send('EXECUTE')}>确认入账</button>
   </div>:s.state==='ACCEPTED'&&<p>客户已确认明细，等待财务核对入账。</p>}
  </>}
  {s.posting&&<DrawClosure orderId={s.orderId} path={path+'/closure'} refresh={refresh}
   cashPending={!!(s.posting.unpaidFen||s.posting.refundPendingFen||s.posting.rentPendingFen)} onClosed={onClosed}/>}
  {canDo('WITHDRAW')&&<details><summary>撤回本次明细</summary>
   <label>撤回原因<input value={withdraw} maxLength={800} disabled={frozen} onChange={e=>explain(e.target.value)}/></label>
   <button className="button" type="button" disabled={!withdraw.trim()||frozen} onClick={()=>send('WITHDRAW')}>确认撤回</button>
  </details>}
  {!!error&&<ErrorNotice error={error} retry={refresh}/>}
  {pending&&<button type="button" className="button" disabled={loading} onClick={()=>send(pending.action)}>重试原操作</button>}
 </>;
}
function ReadSheet({id,revision,onClosed}:{id:string;revision:number;onClosed?:()=>void}){
 const path='/admin/luxury/blind-box/orders/'+encodeURIComponent(id)+'/maturity';
 const read=useRead(useCallback(async(signal?:AbortSignal)=>assertMaturity(await api.request<Sheet>(path,
  {signal,permission:'luxury-settlements.read'}),id),[path,id,revision]));
 if(read.error)return read.error instanceof ApiError&&['DRAW_MATURITY_VERSION','BLIND_BOX_R4_CONTRACT_REQUIRED'].includes(read.error.code)?
  <p>本单暂无已生效的灵活抽卡合同。旧版合同请按原约定结算。</p>:<ErrorNotice error={read.error} retry={read.retry}/>;
 return read.value?<Statement key={read.value.revision+'-'+read.value.sourceHash} s={read.value} path={path} refresh={read.retry} onClosed={onClosed}/>:<p role="status">正在核对本单用车与收付款记录…</p>;
}
export function DrawMaturity({orderId,early=false,entry,refreshKey=0,onClosed}:{orderId:string;entry?:'funds';early?:boolean;refreshKey?:number;onClosed?:()=>void}){
 const [open,toggle]=useState(false);
 if(!settlementRight(api.session?.user,false))return null;
 return <div className="draw-maturity">
  <button type="button" className="button" aria-expanded={open} onClick={()=>toggle(!open)}>{entry==='funds'?(open?'收起结算':'到期结算与提前解除'):early?(open?'收起提前解除':'核对提前解除'):(open?'收起到期结算':'核对到期结算')}</button>
  {open&&<ReadSheet key={orderId} id={orderId} revision={refreshKey} onClosed={onClosed}/>}
 </div>;
}
