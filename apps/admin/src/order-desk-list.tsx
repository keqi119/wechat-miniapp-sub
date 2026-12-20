import {useEffect,useLayoutEffect,useRef,useState,type FormEvent} from 'react';
import {ChevronLeft,ChevronRight,RefreshCw,Search,SlidersHorizontal} from 'lucide-react';
import {api,can,date,money,type Session} from './core';
import {Loading,ErrorNotice} from './ui';
import {lineLabels,orderHome,type OrderLine} from './order-line-navigation';
import {orderAccess} from './maincar-order-model';
import {ReservationSettings} from './maincar-order-desk';
import {deskAction,deskQuery,deskStage,deskTarget,defaults,readPage,sources,stateLabel,subject,
 type DeskPage,type DeskFilters,type DeskRow,type DeskStage} from './order-desk-model';
import './order-desk.css';

export const deskPath='/admin/orders/desk/records';
type User=Session['user'];
type Saved={filters:DeskFilters;top:number;left:number;number?:string;advanced:boolean};
// Never put customer names or phone searches into hashes or persistent storage.
const historyBySession=new WeakMap<User,Map<OrderLine,Saved>>();
function cache(user:User){
 let map=historyBySession.get(user);
 if(!map){map=new Map();historyBySession.set(user,map);}
 return map;
}
function initial(user:User,line:OrderLine){
 const args=new URLSearchParams(window.location.hash.split('?')[1]);
 const stage=args.get('stage')||'';
 const old=args.get('status')||'';
 if(!args.has('keyword')&&!args.has('page')&&!stage&&!old){
  const saved=cache(user).get(line);
  if(saved)return saved;
 }
 const byStatus:Record<string,DeskStage>={SUBMITTED:'review',IN_REVIEW:'review',NEEDS_INFO:'review',AWAITING_CONFIRMATION:'review',
  AWAITING_SIGNATURE:'sign',AWAITING_CONTRACT_REVIEW:'sign',AWAITING_PAYMENT:'pay',AWAITING_HANDOVER:'delivery',
  ACTIVE:'active',SETTLING:'settle',COMPLETED:'closed',CANCELLED:'closed',REJECTED:'closed',EXPIRED:'closed'};
 const page=Number(args.get('page'));
 const filters={...defaults,stage:Object.hasOwn(deskStage,stage)?stage as DeskStage:Object.hasOwn(byStatus,old)?byStatus[old]:'all' as const,
   keyword:(args.get('keyword')||'').slice(0,100),page:page>0&&page<=10000&&Number.isSafeInteger(page)?page:1};
 return {filters,top:0,left:0,number:undefined,advanced:false};
}
const months=[1,2,3,6,9,12,18,24,36,48,60];
const lineSources:Record<OrderLine,string[]>={
 ev:['application','order'],maincar:['direct','maincar','application','order'],draw:['draw','application','order'],
 legacy:['legacy','application','order'],unclassified:['application','order']
};
export function StageChip({row}:{row:DeskRow}){
 const label=stateLabel(row),stage=deskStage[row.stage];
 return <span className="od-state" data-stage={row.stage}>
  <span>{stage}</span>{stage!==label&&<small>{label}</small>}
 </span>;
}
export function DeskList({user,line}:{user:User;line:OrderLine}){
 const [saved]=useState<Saved>(()=>initial(user,line));
 const [filters,setFilters]=useState(saved.filters);
 const [draft,setDraft]=useState(saved.filters);
 const [advanced,expand]=useState(saved.advanced);
 const [settings,showSettings]=useState(false);
 const [epoch,reload]=useState(0);
 const [report,setReport]=useState<{key:string;page?:DeskPage;error?:unknown}>();
 const [problem,tell]=useState('');
 const table=useRef<HTMLDivElement>(null);
 const position=useRef({top:saved.top,left:saved.left,number:saved.number});
 const [highlight,mark]=useState(saved.number);
 const access=orderAccess(user.role,user.permissions);
 const intake=can(user.permissions,'applications.read');
 const query=deskQuery(line,filters),key=query+'#'+epoch;
 const result=report?.key===key?report.page:undefined;
 const error=report?.key===key?report.error:undefined;
 const pending=!result&&!error;
 const pages=Math.max(1,Math.ceil((result?.total||0)/20));
 const selected=Number(!!draft.months)+Number(!!draft.source)+Number(draft.sort==='oldest');
 const remember=(number?:string)=>{
  const el=table.current;
  cache(user).set(line,{filters,top:el?.scrollTop||0,left:el?.scrollLeft||0,number,advanced});
 };
 useEffect(()=>{
  const abort=new AbortController();
  api.request<DeskPage>(deskPath+'?'+query,{signal:abort.signal,permission:'orders.read'}).then(data=>{
   if(abort.signal.aborted)return;
   const page=readPage(data,{line,stage:filters.stage,page:filters.page});
   const max=Math.max(1,Math.ceil(page.total/page.pageSize));
   if(page.page>max){setFilters(old=>({...old,page:max}));return;}
   setReport({key,page});
  }).catch(e=>{if(!abort.signal.aborted)setReport({key,error:e});});
  return ()=>abort.abort();
 },[key,query,line,filters.page,filters.stage]);
 useLayoutEffect(()=>{
  if(!result||!table.current)return;
  const el=table.current;
  el.scrollTop=position.current.top;el.scrollLeft=position.current.left;
  const link=el.querySelector<HTMLElement>('[data-return-row] a');
  if(link){
   link.focus({preventScroll:true});
   const r=link.getBoundingClientRect(),bounds=el.getBoundingClientRect();
   if(r.top<bounds.top+42||r.bottom>bounds.bottom)link.scrollIntoView({block:'nearest',inline:'nearest'});
  }
 },[result]);
 function apply(next:DeskFilters){
  if(next.from&&next.to&&next.from>next.to){tell('结束日期不能早于开始日期');return;}
  tell('');position.current={top:0,left:0,number:undefined};mark(undefined);
  setFilters(next);setDraft(next);cache(user).set(line,{...position.current,filters:next,advanced});
 }
 function search(e:FormEvent){
  e.preventDefault();apply({...draft,stage:filters.stage,keyword:draft.keyword.trim(),page:1});
 }
 const reset=()=>{apply({...defaults});expand(false);};
 function refresh(){
  position.current={top:table.current?.scrollTop||0,left:table.current?.scrollLeft||0,number:highlight};
  reload(v=>v+1);
 }
 return <section className="od-list" aria-labelledby="desk-title">
  <header className="od-top">
   <h1 id="desk-title">{lineLabels[line]}订单</h1>
   <div className="od-tools">
    {line==='maincar'&&access.configure&&<button type="button" className="button" aria-expanded={settings} onClick={()=>showSettings(!settings)}>{settings?'收起预留设置':'预留设置'}</button>}
    <select aria-label="历史与待分类" value={line==='legacy'||line==='unclassified'?orderHome(line):''} onChange={e=>{if(e.target.value){remember();window.location.hash=e.target.value;}}}>
     <option value="" disabled>历史与待分类</option><option value="orders?line=legacy">历史豪车订单</option><option value="orders?line=unclassified">待分类订单</option>
    </select>
    <button type="button" className="button" aria-label="刷新订单列表" title="刷新订单列表" disabled={pending} onClick={refresh}><RefreshCw size={15}/></button>
   </div>
  </header>
  {settings&&access.configure&&line==='maincar'&&<ReservationSettings access={access}/>}
  <div className="od-card">
   <div role="group" aria-label="订单阶段" className="od-stages">
    {(Object.keys(deskStage) as DeskStage[]).map(stage=><button key={stage} type="button" aria-pressed={filters.stage===stage}
      onClick={()=>apply({...draft,keyword:draft.keyword.trim(),stage,page:1})}>{deskStage[stage]} <span>{result?.counts[stage]??'–'}</span></button>)}
   </div>
   <form className="od-filters" onSubmit={search}>
    <label className="od-search"><Search size={16}/>
     <input type="search" maxLength={100} value={draft.keyword} autoComplete="off" aria-label="订单搜索"
      placeholder={intake?'客户、手机号、车型、车牌、订单号或原申请编号':'客户、车型、车牌或订单号'}
      onChange={e=>setDraft({...draft,keyword:e.target.value})}/>
    </label>
    <div className="od-dates"><span>订单日期</span>
     <input type="date" aria-label="订单开始日期" value={draft.from} onChange={e=>setDraft({...draft,from:e.target.value})}/>
     至<input type="date" aria-label="订单结束日期" value={draft.to} onChange={e=>setDraft({...draft,to:e.target.value})}/>
    </div>
    <div className="od-tools">
     <button type="button" className="button" aria-expanded={advanced} onClick={()=>expand(!advanced)}><SlidersHorizontal size={14}/>更多条件{selected?' ('+selected+')':''}</button>
     <button type="submit" className="button primary">查询</button>
     <button className="text-button" type="button" onClick={reset}>重置</button>
    </div>
    {advanced&&<div className="od-extra">
     <label>订阅周期<select value={draft.months} onChange={e=>setDraft({...draft,months:e.target.value})}><option value="">全部周期</option>{months.map(m=><option value={m} key={m}>{m} 个月</option>)}</select></label>
     {intake&&<label>业务来源<select value={draft.source} onChange={e=>setDraft({...draft,source:e.target.value})}><option value="">全部来源</option>{lineSources[line].map(k=><option value={k} key={k}>{sources[k as keyof typeof sources]}</option>)}</select></label>}
     <label>日期排序<select value={draft.sort} onChange={e=>setDraft({...draft,sort:e.target.value as DeskFilters['sort']})}><option value="newest">最新在前</option><option value="oldest">最早在前</option></select></label>
    </div>}
    {problem&&<p role="alert">{problem}</p>}
   </form>
   <div className="od-scroll" ref={table} aria-busy={pending}>
    <table className="od-table" aria-label={lineLabels[line]+'订单列表'}>
     <thead><tr><th>业务编号</th><th>客户</th><th>{line==='draw'?'订阅套餐':'车型或套餐'}</th><th>周期</th><th>月费</th><th>订单状态</th><th>下一步操作</th></tr></thead>
     <tbody>{result?.items.map(r=>{
      const action=deskAction(r,user);
      const open=()=>remember(r.number);
      return <tr key={r.number} data-return-row={highlight===r.number||undefined}>
       <th scope="row"><a href={deskTarget(r)} title={r.number} onClick={open}>{r.number}</a><small>{date(r.createdAt)}</small></th>
       <td>{r.customer||'姓名待核对'}{r.phoneHint&&<small>{r.phoneHint}</small>}</td>
       <td><strong>{subject(r)||'待确认'}</strong>{(r.plate||r.line==='draw'&&r.vehicle)&&<small>{r.line==='draw'?r.vehicle:''} {r.plate}</small>}</td>
       <td data-label="周期">{r.months?r.months+' 个月':'待确认'}</td>
       <td data-label="月费">{r.monthlyFeeAmount===null?(r.stage==='review'?'待报价':'待核对'):money(r.monthlyFeeAmount)}</td>
       <td><StageChip row={r}/></td>
       <td className="od-action"><a href={deskTarget(r,'',action.view)} onClick={open}>{action.label}</a></td>
      </tr>;
     })}</tbody>
    </table>
    {pending?<Loading label="正在读取订单"/>:error?<ErrorNotice error={error} retry={refresh}/>:!result?.items.length?
     <div className="od-empty"><strong>没有符合条件的订单</strong>{(filters.stage!=='all'||filters.keyword||filters.source||filters.months||filters.to||filters.from)&&<button className="text-button" type="button" onClick={reset}>清除筛选</button>}</div>:null}
   </div>
   <footer className="od-pager">
    <span role="status">共 <strong>{result?.total??'–'}</strong> 笔订单</span>
    <button type="button" className="button" disabled={!result||filters.page<=1} onClick={()=>apply({...filters,page:filters.page-1})}><ChevronLeft size={14}/>上一页</button>
    <span>{filters.page} / {result?pages:'–'}</span>
    <button type="button" className="button" disabled={!result||filters.page>=pages} onClick={()=>apply({...filters,page:filters.page+1})}>下一页<ChevronRight size={14}/></button>
   </footer>
  </div>
 </section>;
}
