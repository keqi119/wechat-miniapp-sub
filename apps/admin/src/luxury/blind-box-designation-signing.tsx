import {useCallback,useRef,useState,type FormEvent} from 'react';
import {api,can,money} from '../core';
import {ErrorNotice} from '../ui';
import {useRead} from './workspace';
import {lateAuthorizationInput,type LateAuthority} from './designation-settlement-model';
import {beijingField,beijingInstant} from './blind-box-custody-model';
import type {Designation} from './blind-box-designation-requests';
import {AllocationDocuments} from './blind-box-allocation-documents';

const titles={rent:'指定费',service:'服务费',transport:'运输费'};
const roles={OWNER:'订阅出租方',ACTUAL_OWNER:'实际出租方',PLATFORM:'平台'};
const fields={creditor:'债权人',issuer:'开票方',refundPayer:'退款方',collectionAgent:'代收',refundAgent:'代退'};
type Fee=keyof typeof titles;
type Field=keyof typeof fields;
type Selection=Record<Field,string>;
type Kind='BLIND_BOX_DESIGNATED_RETURN'|'BLIND_BOX_DESIGNATED'|'BLIND_BOX_CROSS_DESIGNATED'|'BLIND_BOX_DESIGNATED_LESSOR';
type Party={role:keyof typeof roles;name:string};
type Payload={
 orderId:string;designationId:string;offerId:string;offerRevision:number;fingerprint:string;receiptAt:string;parties:Party[];
 signing:null|{lateAuthority?:LateAuthority;id:string;revision:number;ready:boolean;canPay:boolean;paymentMessage?:string;channel:string;authorizationEndsAt:string|null;
  documents:{id:string|null;kind:Kind;code:string;revision:number;status:string}[];
  lines:(Selection&{label:string;amountFen:number;key:Fee})[]};
};
type Props={url:string;write:boolean;request:Designation;fingerprint:string;receiptAt:string};
const allFields=Object.keys(fields) as Field[];
const blank=():Selection=>({creditor:'',issuer:'',refundPayer:'',collectionAgent:'DIRECT',refundAgent:'DIRECT'});
function items(v:Designation){
 const names:Fee[]=v.offer!.transportFen?['rent','service','transport']:['rent','service'];
 const amounts={rent:v.designatedFeeFen,service:v.serviceFeeFen,transport:v.offer!.transportFen};
 return names.map(key=>({key,title:titles[key],amount:amounts[key]}));
}
function checked(d:Payload,{request:v,fingerprint,receiptAt}:Props){
 const o=v.offer!,s=d.signing;
 const expected=o.requiresB03?['OWNER','ACTUAL_OWNER','PLATFORM']:['OWNER','PLATFORM'];
 const kinds=o.requiresB03?['BLIND_BOX_CROSS_DESIGNATED','BLIND_BOX_DESIGNATED_LESSOR']:['BLIND_BOX_DESIGNATED'];
 if(o.returnDocument==='B05')kinds.push('BLIND_BOX_DESIGNATED_RETURN');
 const charges=items(v);
 if(d.orderId!==v.orderId||d.designationId!==v.id||d.offerId!==o.id||d.offerRevision!==o.revision||
  d.fingerprint!==fingerprint||d.receiptAt!==receiptAt||d.parties.length!==expected.length||
  !expected.every(role=>d.parties.some(p=>p.role===role&&p.name))||
  (s!==null&&(!s.id||s.revision!==o.revision||typeof s.canPay!=='boolean'||s.canPay&&(!s.ready||!!s.paymentMessage)||s.paymentMessage!=null&&typeof s.paymentMessage!=='string'||!s.channel||
   s.documents.length!==kinds.length||!kinds.every(kind=>s.documents.some(x=>x.kind===kind&&
    x.code===(kind==='BLIND_BOX_DESIGNATED_RETURN'?'B05':kind==='BLIND_BOX_DESIGNATED_LESSOR'?'B03':'B04')&&Number.isSafeInteger(x.revision)&&x.revision>=0&&
    (x.status==='PENDING'?x.id===null:!!x.id)))||s.ready!==s.documents.every(x=>x.status==='ARCHIVED')||
   s.lines.length!==charges.length||!charges.every(f=>s.lines.some(l=>l.key===f.key&&l.amountFen===f.amount&&l.label&&allFields.every(k=>l[k]))))))
  throw Error('签署资料与当前预留或查收版本不一致，请刷新本单。');
 return d;
}

export function DesignationSigning(props:Props){
 const {url,request,write,fingerprint,receiptAt}=props;
 const load=useCallback(async(signal?:AbortSignal)=>checked(await api.request<Payload>(url,{permission:'luxury.read',signal}),
  {url,request,write,fingerprint,receiptAt}),[url,request,write,fingerprint,receiptAt]);
 const read=useRead(load),d=read.value,s=d?.signing;
 const writable=write&&can(api.session?.user.permissions??[],'electronic-documents.write');
 if(read.error)return <><ErrorNotice error={read.error}/><button type="button" className="text-button" onClick={read.retry}>重读签署条件</button></>;
 if(!d)return <span role="status">正在核对签署方…</span>;
 if(!s)return writable?<FeeForm {...props} parties={d.parties} refresh={read.retry}/>:<span>待有豪车及电子文书办理权限的人员核对费用主体</span>;
 const stopped=s.documents.some(doc=>['WITHDRAWN','DECLINED','EXPIRED','RETIRED'].includes(doc.status));
 return <div className="designation-signing">
  <div className="blind-application-line"><strong>{stopped?'签署已停止，请释放预留后重新办理':s.canPay?'已归档 · 待客户预付':s.ready?'已归档 · 待核对收款':'换用文件签署'}</strong>
   <span>{s.channel}{s.authorizationEndsAt?' · 授权至 '+beijingField(s.authorizationEndsAt).replace('T',' '):''}</span>
   <button type="button" className="text-button" onClick={read.retry}>刷新文件状态</button></div>
  {request.offer?.returnDocument&&<small>返程由原订阅出租方、客户和平台确认。若返程另换出租方，须按返程实车另办跨方签署。</small>}
  {s.ready&&s.paymentMessage&&<span>{s.paymentMessage}</span>}
  <div className="blind-application-route">{s.lines.map(l=><span key={l.key}>{l.label} {money(l.amountFen)} · 债权人 {l.creditor} · 开票 {l.issuer} · 退款 {l.refundPayer} · 代收 {l.collectionAgent} · 代退 {l.refundAgent}</span>)}</div>
  {s.lateAuthority&&<small>指定车普通迟还 · {s.lateAuthority.creditor} 委托 {s.lateAuthority.agent} 代收退 · 上限 {money(s.lateAuthority.limitFen)} · 至 {beijingField(s.lateAuthority.endsAt).slice(0,16).replace('T',' ')}</small>}
  <div className="blind-application-line"><AllocationDocuments row={{id:s.id,revision:s.revision,requiredDocuments:s.documents.map(x=>x.kind),
    documents:s.documents.flatMap(x=>x.id?[{...x,id:x.id}]:[])}} write={writable&&!stopped} refresh={read.retry}/></div>
 </div>;
}

function FeeForm({url,request:v,parties,refresh,fingerprint}:Props&{parties:Party[];refresh:()=>void}){
 const [late,enableLate]=useState(false),[limit,setLimit]=useState(''),[deadline,setDeadline]=useState('');
 const [fees,change]=useState({rent:blank(),service:blank(),transport:blank()});
 const [until,date]=useState(''),[confirmed,confirm]=useState(false),[busy,working]=useState(false),[error,fail]=useState<unknown>();
 const retry=useRef({hash:'',key:''}),guard=useRef(false);
 const charges=items(v),o=v.offer!;
 const delegated=charges.some(({key})=>fees[key].collectionAgent==='PLATFORM'||fees[key].refundAgent==='PLATFORM');
 const expiry=Date.parse(until+':00+08:00');
 let lateTerms:ReturnType<typeof lateAuthorizationInput>|undefined;
 try{lateTerms=lateAuthorizationInput(late,limit,deadline?beijingInstant(deadline):'',o.requiresB03,v.endsAt);}catch{/* Show the requirements below the optional fields. */}
 const ready=!!lateTerms&&confirmed&&charges.every(({key})=>allFields.every(k=>fees[key][k]))&&(!delegated||expiry>Date.parse(v.endsAt));
 function select(key:Fee,k:Field,value:string){
  confirm(false);fail(undefined);
  const row={...fees[key],[k]:value};
  if(row.creditor==='PLATFORM')row.collectionAgent='DIRECT';
  if(row.refundPayer==='PLATFORM')row.refundAgent='DIRECT';
  change({...fees,[key]:row});
 }
 async function save(e:FormEvent){
  e.preventDefault();
  if(guard.current||!ready)return;
  guard.current=true;working(true);fail(undefined);
  try{
   if(Date.now()>=Date.parse(o.expiresAt))throw Error('预留已到期，请刷新订单。');
   const body={...lateTerms,offerRevision:o.revision,fingerprint,confirmed:true,fees:{...fees,transport:o.transportFen?fees.transport:null},
    authorizationEndsAt:delegated?new Date(expiry).toISOString():null};
   const hash=JSON.stringify(body);
   if(retry.current.hash!==hash)retry.current={hash,key:crypto.randomUUID()};
   const res=await api.request<{offerId:string;signing:{id:string}}>(url,{method:'POST',permission:'luxury.write',
    body:{...body,idempotencyKey:retry.current.key}});
   if(res.offerId!==o.id||!res.signing?.id)throw Error('提交结果与本次预留不符，请刷新本单。');
   refresh();
  }catch(e){fail(e);}
  finally{guard.current=false;working(false);}
 }
 return <form className="designation-signing" onSubmit={save}>
  <div className="blind-application-line"><strong>核对签署条件</strong><span>按协议分项选择主体，确认后生成文件。</span></div>
  <div className="designation-fees">{charges.map(({key,title,amount})=><div key={key}>
   <strong>{title} {money(amount)}</strong>
   {allFields.map(k=>{
    const agent=k==='collectionAgent'||k==='refundAgent';
    const direct=agent&&fees[key][k==='collectionAgent'?'creditor':'refundPayer']==='PLATFORM';
    return <label key={k}>{fields[k]}<select aria-label={title+fields[k]} value={fees[key][k]} disabled={busy||direct} onChange={e=>select(key,k,e.target.value)}>
     {agent?<><option value="DIRECT">自行办理</option><option value="PLATFORM">平台受托</option></>:<>
      <option value="">请选择</option>{parties.map(p=><option key={p.role} value={p.role}>{p.name}（{roles[p.role]}）</option>)}</>}
    </select></label>;
   })}
  </div>)}</div>
  <div className="blind-application-line">
   <label><input type="checkbox" checked={late} disabled={busy} onChange={e=>{enableLate(e.target.checked);confirm(false);}}/>另行签署指定车普通迟还代收退授权</label>
   {late?<><span>{parties.find(p=>p.role===(o.requiresB03?'ACTUAL_OWNER':'OWNER'))?.name} 委托平台，按实际归还核定</span>
    <label>金额上限（元）<input type="text" inputMode="decimal" value={limit} disabled={busy} onChange={e=>{setLimit(e.target.value);confirm(false);}}/></label>
    <label>授权截止（北京时间）<input type="datetime-local" disabled={busy} value={deadline} min={beijingField(v.endsAt).slice(0,16)} onChange={e=>{setDeadline(e.target.value);confirm(false);}}/></label>
    {!lateTerms&&<small>请填写正金额，授权截止须晚于约定归还。</small>}</>:<small>未勾选时不代收该项。此项不计入换车预付。</small>}
  </div>
  <div className="blind-application-line">
   {delegated&&<label>授权截止（北京时间）<input type="datetime-local" value={until} disabled={busy} min={beijingField(v.endsAt).slice(0,16)}
    onChange={e=>{date(e.target.value);confirm(false);}}/>{!(expiry>Date.parse(v.endsAt))&&<small>须晚于换用结束时间</small>}</label>}
   <label><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>confirm(e.target.checked)}/>已核对收退及开票安排</label>
   <button type="submit" disabled={busy||!ready}>{busy?'确认中…':'确认签署条件'}</button>
  </div>
  {!!error&&<ErrorNotice error={error}/>}
 </form>;
}
