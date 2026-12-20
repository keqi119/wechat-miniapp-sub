import {BlindBoxInitialQueue} from './luxury/blind-box-initial';
import {mainCarRights} from './luxury/models';
import {useDuration} from './luxury/segmented-model.ts';
import {useCallback,useEffect,useRef,useState,type ReactNode} from 'react';
import {api,date,money,type Page,type Session} from './core';
import {ErrorNotice,Loading} from './ui';
import {MainCarReview,type Execute} from './maincar-order-review';
import {verifiedOrderRefund,orderAccess,orderDesk,home,root,deskHref,canStartDelivery,deliveryTime,deliveryCommand,settingPayload,type Access,type DirectOrder,type OrderSettings} from './maincar-order-model.ts';
import './maincar-order-desk.css';

type Assignee={id:string;name:string;username:string};
const endStates=['REJECTED','EXPIRED','CANCELLED'];
const reservation=['PENDING_REVIEW','NEEDS_INFO','PENDING_SIGNATURE'];
function useLive<T>(path:string,interval=0){
 const [request,set]=useState<{path:string;value?:T;error?:unknown}>({path});
 const [epoch,update]=useState(0);
 const refresh=useCallback(()=>update(n=>n+1),[]);
 useEffect(()=>{
  const controller=new AbortController();let fetching=false;
  const read=async()=>{
   if(fetching||controller.signal.aborted)return;
   fetching=true;
   try{
    const value=await api.request<T>(path,{signal:controller.signal});
    if(!controller.signal.aborted)set({path,value});
   }catch(error){
    if(!controller.signal.aborted)set(old=>({path,error,value:old.path===path?old.value:undefined}));
   }finally{fetching=false;}
  };
  const tick=()=>{if(document.visibilityState!=='hidden')void read();};
  void read();
  const timer=interval?window.setInterval(tick,interval):undefined;
  if(interval)document.addEventListener('visibilitychange',tick);
  return ()=>{window.clearInterval(timer);document.removeEventListener('visibilitychange',tick);controller.abort();};
 },[path,interval,epoch]);
 const current=request.path===path?request:undefined;
 return {value:current?.value,error:current?.error,refresh};
}
function useCommand(refresh:()=>void,order?:DirectOrder){
 const [busy,setBusy]=useState(false),[error,fail]=useState<unknown>(),[message,say]=useState('');
 useEffect(()=>{say('');},[order]);
 const lock=useRef(false),retry=useRef<{body:string;key:string}|null>(null);
 const execute:Execute=async(title,description,command)=>{
  if(lock.current)return;
  lock.current=true;fail(null);say('');
  try{
   const signature=JSON.stringify(command(''));
   const key=retry.current?.body===signature?retry.current.key:crypto.randomUUID();
   const {path,body}=command(key);
   if(!window.confirm(title+'？\n'+description))return;
   setBusy(true);retry.current={body:signature,key};
   await api.request(path,{method:'POST',body,permission:'orders.write'});
   retry.current=null;
   say(title+'已提交。');
   refresh();
  }catch(e){fail(e);refresh();}
  finally{lock.current=false;setBusy(false);}
 };
 return {busy,execute,info:error?<ErrorNotice error={error} retry={refresh}/>:message?<div className="mc-message" role="status">{message}</div>:null};
}
function Settings({access}:{access:Access}){
 const s=useLive<OrderSettings>(root+'/settings');
 const {busy,execute,info}=useCommand(s.refresh);
 const c=s.value;
 const [form,set]=useState<{revision:number;review:string;signing:string}>();
 if(!c)return s.error?<ErrorNotice error={s.error} retry={s.refresh}/>:<Loading label="正在读取预留设置"/>;
 const v=form?.revision===c.revision?form:{revision:c.revision,review:String(c.reviewHours),signing:String(c.signingHours)};
 return <section className="mc-box">
  <h3>预留设置 <small>{c.ready?'已关联正式须知':'下单条件待核对'}</small></h3>
  <p className="mc-text">仅影响保存后提交的新订单。补件不延长审核预留。已签或已付的车辆占用不会按此时限直接释放。</p>
  <div className="mc-line">{c.notice?c.notice.title+' · 第 '+c.notice.version+' 版':'未找到正式下单须知'}
   <a href="#contract-center">查看文书</a>
  </div>
  {!c.compatible&&<div className="mc-alert">当前须知未匹配直接下单及车辆预留规则。请先完成文书核对。</div>}
  <div className="mc-pair">
   <label>订单审核预留（小时）<input type="number" min="1" max="720" disabled={!access.configure||busy} value={v.review} onChange={e=>set({...v,review:e.target.value})}/></label>
   <label>通过后签约预留（小时）<input type="number" min="1" max="720" disabled={!access.configure||busy} value={v.signing} onChange={e=>set({...v,signing:e.target.value})}/></label>
  </div>
  {info}
  {access.configure&&<button className="button primary" disabled={!c.compatible||busy} onClick={()=>void execute('确认保存预留设置','请确认已核对第 '+c.notice?.version+' 版的预留、取消和授权规则。新订单将使用 '+v.review+' 小时审核和 '+v.signing+' 小时签约预留。此操作不会打开全局交易。',key=>({path:root+'/settings',body:settingPayload(c,Number(v.review),Number(v.signing),key)}))}>保存设置并关联当前须知</button>}
 </section>;
}
function List({access,query,search,closed,changeScope}:{access:Access;closed:boolean;changeScope:(value:boolean)=>void;query:{q:string;page:number};search:(q:{q:string;page:number})=>void}){
 const {q,page}=query;
 const [input,setInput]=useState(q),[settings,toggle]=useState(false);
 const data=useLive<Page<DirectOrder>>(root+'?queue='+(closed?'closed':'open')+'&page='+page+'&pageSize=20&q='+encodeURIComponent(q),20000);
 const items=data.value?.items;
 return <section className="mc-board">
  <header><h2>豪车主驾订阅申请</h2><div className="mc-actions">
   <button className="button" onClick={()=>toggle(v=>!v)}>{settings?'收起预留设置':'预留设置'}</button>
   <button className="button" onClick={data.refresh}>刷新</button>
  </div></header>
  {settings&&<Settings access={access}/>}
  <form className="mc-search" onSubmit={e=>{e.preventDefault();search({q:input.trim(),page:1});}}>
   <select aria-label="申请进度" value={closed?'closed':'open'} onChange={e=>{changeScope(e.target.value==='closed');search({q,page:1});}}>
    <option value="open">待审核及待补件</option><option value="closed">已拒绝、已取消及已失效</option>
   </select>
   <input aria-label="搜索订单号" placeholder="输入订单号或末几位" maxLength={80} value={input} onChange={e=>setInput(e.target.value)}/>
   <button className="button primary">查询</button><button className="button" type="button" onClick={()=>{setInput('');search({q:'',page:1});}}>重置</button>
   <span>共 {data.value?.total??'—'} 单</span>
  </form>
  {!!data.error&&<ErrorNotice error={data.error} retry={data.refresh}/>}
  {!items&&!data.error&&<Loading label="正在核对主驾订单"/>}
  {items&&<div className="mc-grid">
   <table><thead><tr><th>订单 / 创建时间</th><th>客户</th><th>实车 / 期望起租</th><th>周期</th><th>月费 / 保证金</th><th>首期合计</th><th>进度 / 下一步</th><th>操作</th></tr></thead>
    <tbody>{items.map(row=><tr key={row.id}>
     <td><a href={deskHref(row.id)}>{row.number||row.id}</a><small>{date(row.createdAt)}</small></td>
     <td>{row.customer.name||'待核对'}<small>{row.customer.mobile||'—'}</small></td>
     <td>{row.vehicle.brand} {row.vehicle.model}<small>{row.vehicle.year} 款 · {row.requestedStartDate}</small></td>
     <td>{row.subscriptionMonths} 个月</td>
     <td>{money(row.fees.monthlyFen)}<small>{money(row.fees.depositFen)}</small></td>
     <td>{money(row.fees.totalFen)}</td>
     <td><strong>{row.label}</strong><small>{row.issue||row.next}</small></td>
     <td><a href={deskHref(row.id)}>{access.write&&row.phase==='PENDING_REVIEW'?'审核':'查看'}</a></td>
    </tr>)}</tbody>
   </table>
   {!items.length&&<div className="mc-blank">{q?'未找到对应申请':closed?'暂无已结束的申请':'暂无待审核或待补件的申请。审核通过后可在「正式订单」中查看。'}</div>}
  </div>}
  <div className="mc-pages"><button className="button" disabled={page===1} onClick={()=>search({q,page:page-1})}>上一页</button>
   第 {page} 页 <button className="button" disabled={!data.value||page*20>=data.value.total} onClick={()=>search({q,page:page+1})}>下一页</button></div>
 </section>;
}

function OrderRefund({result}:{result:ReturnType<typeof verifiedOrderRefund>}){
 if(!result)return <div className="mc-alert mc-refund">退款信息待核对，请重新读取原单。</div>;
 const {label,rent,deposit,remainingFen,depositAppliedFen}=result;
 return <section className="mc-box mc-refund">
  <h3>本次结算<small>{label}</small></h3>
  <div className="mc-summary">
   <div><small>订阅费 · 应退 / 已退</small>{money(rent.dueFen)} / {money(rent.refundedFen)}</div>
   <div><small>保证金 · 应退 / 已退</small>{money(deposit.dueFen)} / {money(deposit.refundedFen)}</div>
   <div><small>保证金冲抵</small>{money(depositAppliedFen)}</div>
   <div><small>待退合计</small><strong>{money(remainingFen)}</strong></div>
  </div>
 </section>;
}

function Usage({usage:u,plate}:{usage:NonNullable<DirectOrder['usage']>;plate?:string}){
 if(![u.remainingMs,u.prepaidRemainingMs].every(ms=>Number.isSafeInteger(ms)&&ms>=0)||
    u.prepaidRemainingMs>u.remainingMs||!deliveryTime(u.asOf)||!deliveryTime(u.validUntil))
  return <div className="mc-alert">用车时长待读取，请重新核对本单。</div>;
 return <section className="mc-box mc-usage">
  <div className="mc-line"><h3>本单用车</h3><small>截至 {deliveryTime(u.asOf)}（北京时间）</small></div>
  <div className="mc-summary">
   <div><small>剩余用车时长</small><strong>{useDuration(u.remainingMs)}</strong></div>
   <div><small>其中已付未用</small><strong>{useDuration(u.prepaidRemainingMs)}</strong></div>
   {u.requestedStartDate&&<div><small>预约恢复</small>{u.requestedStartDate}</div>}
   {u.requestedReturnDate&&<div><small>预约收车</small>{u.requestedReturnDate}</div>}
   {u.nextDueAt&&<div><small>下期付款时间</small>{deliveryTime(u.nextDueAt)}</div>}
   <div><small>有效至</small>{deliveryTime(u.validUntil)}</div>
  </div>
  {u.deliveryCar&&<div className="mc-line mc-meta">
   本次交付车辆　{u.deliveryCar.brand} {u.deliveryCar.model} {u.deliveryCar.year} 款{plate?' · '+plate:''}
  </div>}
 </section>;
}

function Assign({row,busy,execute}:{row:DirectOrder;busy:boolean;execute:Execute}){
 const [staff,select]=useState(''),[note,setNote]=useState(''),[keyword,filter]=useState('');
 const roster=useLive<Page<Assignee>>('/admin/handover-tasks/assignees?pageSize=50&keyword='+encodeURIComponent(keyword.trim()));
 return <section className="mc-box">
  <h3>指派交接人员</h3>
  {!!roster.error&&<ErrorNotice error={roster.error} retry={roster.refresh}/>}
  <div className="mc-trio">
   <label>查找交接人员<input value={keyword} disabled={busy} onChange={e=>{filter(e.target.value);select('');}} placeholder="姓名或账号"/></label>
   <label>交接人员<select aria-label="交接人员" value={staff} disabled={busy} onChange={e=>select(e.target.value)}>
    <option value="">{!roster.value?'正在读取':roster.value.total?'选择一名现场人员':'暂无可选人员'}</option>
    {roster.value?.items.map(a=><option key={a.id} value={a.id}>{a.name} · {a.username}</option>)}
   </select></label>
   <label>交接说明<input maxLength={500} value={note} disabled={busy} onChange={e=>setNote(e.target.value)} placeholder="地点、时间和核验事项"/></label>
  </div>
  <button className="button primary" disabled={!staff||busy} onClick={()=>void execute('指派交接人员','任务将进入 '+roster.value?.items.find(a=>a.id===staff)?.name+' 的现场交接工作台。',key=>deliveryCommand(row,staff,note,key))}>指派交接</button>
 </section>;
}

function Detail({id,access}:{id:string;access:Access}){
 const live=useLive<DirectOrder>(root+'/'+id,12000);
 const {value:row}=live,cmd=useCommand(live.refresh,row);
 const formal=row?.orderId===id;
 const list=new URLSearchParams(window.location.hash.split('?')[1]);
 list.delete('order');if(formal)list.set('tab','orders');
 useEffect(()=>{
  if(!row)return;
  const q=new URLSearchParams(window.location.hash.split('?')[1]);
  if(q.get('order')!==id||formal===(q.get('tab')==='orders'))return;
  if(formal)q.set('tab','orders');else q.delete('tab');
  window.history.replaceState(window.history.state,'','#orders?'+q);
  window.dispatchEvent(new Event('process-location'));
 },[formal,id,row]);
 if(!row)return live.error?<ErrorNotice error={live.error} retry={live.refresh}/>:<Loading label="正在读取订单与车辆预留"/>;
 const review=['PENDING_REVIEW','NEEDS_INFO'].includes(row.phase),v=row.vehicle,d=row.delivery;
 const locked=cmd.busy||!!live.error;
 const showRefund=!!row.refundProgress&&['SETTLING','COMPLETED'].includes(row.phase);
 const refund=showRefund&&!live.error?verifiedOrderRefund(row):null;
 return <section className="mc-board">
  <header><div className="mc-line"><a href={formal?'#orders?'+list:home}>{formal?'← 正式订单':'← 申请列表'}</a><h2>{row.id}</h2><span className="mc-status">{row.label}</span></div>
   <button className="button" disabled={cmd.busy} onClick={live.refresh}>重新核对</button></header>
  {!!live.error&&<ErrorNotice error={live.error} retry={live.refresh}/>}
  <div className="mc-box">
   <div className="mc-summary">
    <div><small>客户</small><strong>{row.customer.name||'姓名待核对'}</strong> · {row.customer.mobile||'—'}</div>
    <div><small>下单实车</small><strong>{v.brand} {v.model}</strong>　{v.year} 款 · {v.city}</div>
    <div><small>期望起租 / 周期</small>{row.requestedStartDate} · {row.subscriptionMonths} 个月</div>
    <div><small>{row.activeSince?'原订单首期合计':'首期合计'}</small><strong>{money(row.fees.totalFen)}</strong></div>
   </div>
   <div className="mc-line mc-meta">
    <span>月费 {money(row.fees.monthlyFen)}　履约保证金 {money(row.fees.depositFen)}</span>
    <span>创建于 {date(row.createdAt)}</span>
    {reservation.includes(row.phase)&&<span>预留至 {date(row.expiresAt)}</span>}
   </div>
   {!live.error&&(!showRefund||refund)&&<p>{row.next}{row.phase==='PENDING_SIGNATURE'&&!row.signingStep&&row.signingReady===false?' · 正在准备合同，系统将自动更新':''}</p>}
   {row.reason&&<div className="mc-text">处理说明　{row.reason}</div>}
   {row.supplement&&<div className="mc-text">客户补充　{row.supplement}</div>}
   {row.issue&&<div className="mc-alert">{row.issue}</div>}
  </div>
  {!live.error&&showRefund&&<OrderRefund result={refund}/>}
  {row.usage&&!live.error&&<Usage usage={row.usage} plate={row.reservedPlate}/>}
  {!endStates.includes(row.phase)&&d&&<div className="mc-box">
    <h3>{d.resumed?'本次恢复交接':d.status==='COMPLETED'?'首次交付记录':'交车进度'}{d.revision?' · 交接单第 '+d.revision+' 版':''}</h3>
    {(d.assignee||row.phase==='PENDING_ASSIGNMENT')&&<div className="mc-line">交接人员　{d.assignee||'待指派'}</div>}
    {d.actualAt&&<div className="mc-line">实际交付　{deliveryTime(d.actualAt)} · {d.readingKm} 公里</div>}
    {d.customerConfirmedAt&&<div className="mc-line">客户确认　{deliveryTime(d.customerConfirmedAt)}</div>}
    {!d.resumed&&row.confirmedAt&&<div className="mc-line">运营确认起租　{deliveryTime(row.confirmedAt)}</div>}
    {canStartDelivery(row)&&access.start&&<button className="button primary" disabled={locked}
      onClick={()=>void cmd.execute(d.resumed?'确认恢复用车':'确认起租','客户已确认第 '+d.revision+' 版电子交接单。确认后自实际交付时间 '+deliveryTime(d.actualAt)+' 起计时计费，起始里程 '+d.readingKm+' 公里。',key=>deliveryCommand(row,'','',key))}>{d.resumed?'确认恢复用车':'确认起租'}</button>}
  </div>}
  {!row.activeSince&&!!row.bills?.length&&<section className="mc-box"><h3>首期账单</h3>{row.bills.map(b=><div className="mc-line" key={b.type}>{b.type==='DEPOSIT'?'履约保证金':'首月订阅费'}　{money(b.amount)}　{b.status==='PAID'?'已核清':'待核销'}</div>)}</section>}
  {row.phase==='PENDING_ASSIGNMENT'&&d?.taskId&&access.assign&&<Assign key={d.taskId} row={row} busy={locked} execute={cmd.execute}/>}
  {review&&row.checks&&<MainCarReview key={[id,row.revision,row.checks.profileHash].join(':')} row={row} busy={locked} write={access.write} execute={cmd.execute}/>}
  {row.orderId&&!review&&<div className="mc-actions"><a className="button" href={'#orders?record='+encodeURIComponent(row.orderId)}>履约与账务详情</a></div>}
  {cmd.info}
 </section>;
}

export function OrderHub({hash,user,children}:{hash:string;user:Session['user'];children:ReactNode}){
 const access=orderAccess(user.role,user.permissions),desk=orderDesk(hash);
 const [query,search]=useState({q:'',page:1});
 const [closed,changeScope]=useState(false);
 if(!desk)return children;
 if(!access.read)return <section className="panel">当前账号没有主驾订单权限。</section>;
 return <>
  {desk.order?<Detail key={desk.order} id={desk.order} access={access}/>:<List access={access} query={query} search={search} closed={closed} changeScope={changeScope}/>}
 </>;
}

export function DrawApplications({user}:{user:Session['user']}){
 const rights=mainCarRights(user);
 const [,lock]=useState(false);
 if(!rights.read)return <p role="alert">当前账号没有抽卡申请权限。</p>;
 return <div className="luxury-maincar"><section className="luxury-workbench-overview">
   <BlindBoxInitialQueue intake refreshVersion={0} write={rights.write} onLockedChange={lock}/>
 </section></div>;
}
