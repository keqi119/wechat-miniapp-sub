import {useCallback,useEffect,useRef,useState} from 'react';
import {home,orderAccess,root} from '../maincar-order-model';
import {mainCarTerms,type Term} from './term-pricing';
import {api,ApiError,can,money} from '../core';
import type {Offer} from './models';
import {checkedAvailability,directMode,monthPolicy,noticeVersion,sameCustomerOffer,type CustomerEntry} from './application-status';
import {ModelStock} from './model-stock';
import {coverageRange,stockLines,validStock,validIssues,type StockIssue,type StockReview,type CoverageRange} from './stock-status';
import {useRead} from './workspace';
import './application-check.css';

const today=()=>new Date(Date.now()+8*3600000).toISOString().slice(0,10);
const readOnly=(headers:Record<string,string>,signal?:AbortSignal)=>({headers,signal,cache:'no-store' as const});
const dateValid=(day:string)=>/^\d{4}-\d\d-\d\d$/.test(day)&&day>=today()&&day<='9998-12-31'&&
 Number.isFinite(Date.parse(day))&&new Date(day).toISOString().slice(0,10)===day;
function errorLabel(e:unknown){
 return e instanceof ApiError&&(e.status===404||e.status===409)?'商品已变化，请刷新列表后重新核对。':'暂时无法核对，结果未核实，请稍后重试。';
}

async function publicNotice(headers:Record<string,string>,signal?:AbortSignal){
 try{return noticeVersion(await api.request('/public/legal/luxury-application',readOnly(headers,signal)));}
 catch(e){return e instanceof ApiError&&e.status===404?null:undefined;}
}

type OrderEntry={
 stockReview?:StockReview;gateIssues?:StockIssue[];coverageWindow?:CoverageRange;transactionsEnabled?:boolean;
  offerVersionId:string;offerSnapshotHash:string;requestedStartDate:string;subscriptionMonths:Term;
  fees:{monthlyFen:number;depositFen:number;totalFen:number};blockers:string[];availableCount:number;canSubmit:boolean;
  noticeVersion:number|null;noticeReady:boolean;noticeBound:boolean;creditReady:boolean;sourceReady:boolean;contractReady:boolean;
};

async function checkDay(customer:CustomerEntry,day:string,term:Term,signal?:AbortSignal){
 const query=new URLSearchParams({offerVersionId:customer.id,offerSnapshotHash:customer.snapshotHash!,
   subscriptionMonths:String(term),requestedStartDate:day});
 const row=await api.request<OrderEntry>(root+'/vehicle-check?'+query,{permission:'orders.read',signal,cache:'no-store'});
 const fee=customer.termMonthlyFees?.[term],deposit=customer.termDepositAmounts?.[term];
 if(row.offerVersionId!==customer.id||row.offerSnapshotHash!==customer.snapshotHash||row.requestedStartDate!==day||
   row.subscriptionMonths!==term||!Number.isSafeInteger(row.availableCount)||row.availableCount<0||
   ![row.noticeReady,row.noticeBound,row.creditReady,row.contractReady,row.sourceReady,row.canSubmit].every(v=>typeof v==='boolean')||
   row.stockReview!==undefined&&!validStock(row.stockReview)||row.gateIssues!==undefined&&!validIssues(row.gateIssues)||
  row.transactionsEnabled!==undefined&&typeof row.transactionsEnabled!=='boolean'||
  !Array.isArray(row.blockers)||!row.blockers.every(s=>typeof s==='string'&&!!s.trim())||
   !fee||deposit==null||row.fees?.monthlyFen!==fee||row.fees.depositFen!==deposit||row.fees.totalFen!==fee+deposit||
   row.canSubmit!==(row.availableCount>0&&row.noticeReady&&row.noticeBound&&row.creditReady&&row.sourceReady&&row.contractReady)||
   row.canSubmit!==!row.blockers.length)throw Error('所选日期、商品或金额已变化。');
 return row;
}

type Props={productId:string;offer:Offer;headers:Record<string,string>;priceDisabled:boolean;close:()=>void};
export function ApplicationCheckPanel({productId,offer,headers,priceDisabled,close}:Props){
 const [day,setDay]=useState(today),[attempt,refresh]=useState(0),[stock,showStock]=useState(false);
 const section=useRef<HTMLElement>(null);
 useEffect(()=>{section.current?.focus({preventScroll:true});section.current?.scrollIntoView({block:'nearest'});},[offer.id]);
 const path='/public/luxury/maincar-offers/'+encodeURIComponent(offer.id);
 const check=offer.applicationCheck;
 const read=useRead(useCallback(async(signal?:AbortSignal)=>{
  const [customer,notice]=await Promise.all([
   api.request<CustomerEntry>(path,readOnly(headers,signal)),publicNotice(headers,signal)
  ]);
  if(customer?.id!==offer.id||typeof customer.canApply!=='boolean')throw Error('未核实对应商品。');
  return {customer,notice};
 },[path,offer.id,headers,attempt]));
 const result=read.value,customer=result?.customer;
 const same=!!customer&&sameCustomerOffer(offer,customer);
 const monthly=customer?.applicationBillingPolicy===monthPolicy;
 const datesEnabled=!!(same&&monthly&&customer?.firstUseDateCheck&&!priceDisabled&&check?.sourceReady!==false);
 // Staff can inspect the same frozen scope even when pricing blocks new orders.
 const canDiagnose=!!(same&&monthly&&(datesEnabled||priceDisabled||check?.sourceReady===false));
 const direct=offer.checkoutMode!==undefined||customer?.checkoutMode!==undefined;
 const session=api.session?.user,perms=session?.permissions??[];
 const access=orderAccess(session?.role,perms);
 const [term,changeTerm]=useState<Term>(3);
 const probe=useRead(useCallback(async(signal?:AbortSignal)=>{
  if(!access.read||!canDiagnose||!dateValid(day)||!customer?.snapshotHash||offer.checkoutMode!==directMode||
      customer.checkoutMode!==directMode)return;
  return checkDay(customer,day,term,signal);
 },[access.read,customer,canDiagnose,day,term,offer.checkoutMode]));
 const dateRead=useRead(useCallback(async(signal?:AbortSignal)=>{
  if(direct||!datesEnabled||!customer?.snapshotHash||!dateValid(day))return undefined;
  const params=new URLSearchParams({requestedStartDate:day,offerSnapshotHash:customer.snapshotHash});
  const reply=await api.request(path+'/first-use-availability?'+params,readOnly(headers,signal));
  return checkedAvailability(reply,customer,day);
 },[path,headers,customer,day,datesEnabled,direct]));
 const available=datesEnabled?dateRead.value:undefined;
 const notice=result?.notice;
 const currentNotice=!!notice&&notice===check?.noticeVersion;
 const canSubmit=available===true&&currentNotice&&check?.sourceReady===true&&check.billingPolicy===monthPolicy;
 const verdict=read.error?errorLabel(read.error):!result?'正在核对小程序…':priceDisabled?'对应定价已停用':
  !monthly?'小程序月付申请未开放':!same?'两端商品版本或价格不一致，请刷新列表。':
  !check?'申请条件待核实，请刷新列表。':!check.sourceReady?'定价或规则版本待核对':
  !datesEnabled||check.billingPolicy!==monthPolicy?'当前版本不支持按日期核对':
  !dateValid(day)?'请选择今天或之后的日期':dateRead.error?errorLabel(dateRead.error):
  available==null?'正在核对首月档期…':!available?'所选日期未通过车源核验，具体原因待核实':canSubmit?'当日可提交申请':'有合格档期，申请须知待核对';
 const dateState=!dateValid(day)?'日期待选择':dateRead.error?'待重查':available==null?(datesEnabled?'核对中':'未核实'):available?'有合格车源':'暂无合格车源';
 const status=probe.value;
 const gate=customer?.checkoutReadiness;
 const checkedNotice=!!status&&!!currentNotice&&status.noticeVersion===notice&&status.noticeReady;
 const contractMissing=offer.documentRelease!==undefined&&offer.documentRelease!=='R8'||status?.contractReady===false||
    gate?.blockers?.some(item=>item.code==='MAINCAR_ORDER_PRODUCT');
 const allowed=!!(datesEnabled&&status?.canSubmit&&checkedNotice&&!contractMissing&&check?.billingPolicy===monthPolicy&&check.sourceReady&&
    gate?.ready===true&&gate.blockers?.length===0&&offer.checkoutReadiness?.ready===true&&offer.checkoutReadiness.blockers?.length===0);
 const directResult=!access.read?'当前账号无主驾订单读取权限':read.error?errorLabel(read.error):!customer?'正在核对小程序…':
    priceDisabled?'定价已停用':!monthly||!same||customer.checkoutMode!==directMode||offer.checkoutMode!==directMode?'两端直订版本或定价不一致，请刷新。':
    !dateValid(day)?'请选择今天或之后的日期':!canDiagnose?'当前商品来源或核验入口未核实':
    probe.error?errorLabel(probe.error):!status?'正在核对下单条件…':allowed?'所选日期可提交订单':
    !checkedNotice?'下单须知未匹配，请核对已启用版本':!status.noticeBound?'预留时限未绑定':!status.creditReady?'信用核验说明待核对':
    contractMissing?'商品未匹配 R8':!status.sourceReady?'定价或文书未通过核验':!status.availableCount?'所选日期没有通过核验的实车':'商品或文书状态已变化，请刷新列表。';
 const trading=status?.transactionsEnabled??check?.transactionsEnabled;
 const details=probe.error&&canDiagnose&&priceDisabled?[errorLabel(probe.error)]:status&&[...new Set([
  ...(status.gateIssues??[]).filter(i=>!priceDisabled||i.code!=='MAINCAR_ORDER_SOURCE').map(i=>i.message),
  ...(!status.availableCount||status.stockReview?.issues.length?stockLines(status.stockReview):[]),
  ...(!status.stockReview||!status.gateIssues?status.blockers:[]),
 ])].filter(m=>m!==directResult);
 const permissions=perms;
 const canStock=['luxury.read','vehicles.read','products.read','goods.read'].every(p=>can(permissions,p));
 const detail='#luxury-product-workbench?'+new URLSearchParams({record:productId,view:'pricing',versionId:offer.productVersionId,offerVersionId:offer.id});
 return <section className="lc-intake" aria-label={direct?'主驾下单核对':'主驾申请核对'} ref={section} tabIndex={-1}>
  <div className="lc-intake-head"><strong>{offer.title} · 商品第 {offer.version} 版</strong>
   {direct&&<label>订阅周期 <select value={term} onChange={e=>changeTerm(Number(e.target.value) as Term)}>
      {mainCarTerms.map(n=><option key={n} value={n}>{n} 个月</option>)}</select></label>}
   <label>起租日期 <input type="date" min={today()} max="9998-12-31" value={day} onChange={e=>{setDay(e.target.value);showStock(false);}}/></label>
   <button type="button" className="button" onClick={()=>{showStock(false);refresh(n=>n+1);}}>重新核对</button>
   <button type="button" className="text-button" onClick={close}>收起核对</button>
  </div>
  {direct?<><div className="lc-intake-facts">
   <div>首期合计<strong>{status?money(status.fees.totalFen):'待核对'}</strong></div>
   <div>下单须知与预留<strong>{!status?'待核对':!checkedNotice?'须知待核对':!status.noticeBound?'预留时限未绑定':'第 '+notice+' 版 · 已绑定'}</strong></div>
   <div>主驾合同与换用<strong>{contractMissing?'商品未匹配 R8':status?.contractReady?'R8 · 已匹配':'待核对'}</strong></div>
   <div>首月 30 天<strong>{!status?'待核对':!status.sourceReady?'商品条件未通过':status.availableCount?'有 '+status.availableCount+' 台可选':'无合格车源'}</strong></div>
   <div>签约开关<strong>{trading===undefined?'未核实':trading?'已开放，须通过审核':'签约未开放'}</strong></div>
  </div>
  <div className="lc-intake-result"><strong role="status" className={allowed?'is-ready':''}>{directResult}</strong>
   {(priceDisabled||!same||!check?.sourceReady||status?.sourceReady===false)&&<a href={detail}>核对产品版本</a>}
  {contractMissing&&<a href={'#luxury-product-workbench?'+new URLSearchParams({record:productId,view:'rules',versionId:offer.productVersionId})}>核对商品文书</a>}
   {can(permissions,'legal-documents.read')&&status&&!checkedNotice&&<a href="#legal-documents?productType=LUXURY_SUBSCRIPTION&view=notice-drafts">核对下单须知</a>}
   {access.configure&&checkedNotice&&!status?.noticeBound&&<a href={home}>前往主驾订单 · 预留设置</a>}
   {canStock&&dateValid(day)&&<button type="button" className="text-button" aria-expanded={stock}
     onClick={()=>showStock(value=>!value)}>{stock?'收起车源明细':'查看车源明细'}</button>}
  </div>
  {details&&details.length>0&&<ul className="lc-intake-issues">{details.map(message=><li key={message}>{message}</li>)}</ul>}
   {status&&status.availableCount>0&&validStock(status.stockReview)&&status.stockReview.checked>0&&!status.stockReview.issues.length&&
    <p>{stockLines(status.stockReview).join('。')}</p>}
   {status?.coverageWindow&&<p>首月核验　{coverageRange(status.coverageWindow)}</p>}
   <p>{status&&<>月费 {money(status.fees.monthlyFen)} ＋ 履约保证金 {money(status.fees.depositFen)}。 </>}
    仅核对所选档位和日期。客户提交时复核资料、授权、保险和车源，成功后预留车辆。签约须另行通过审核。</p></>:<>
  <div className="lc-intake-facts">
   <div>小程序月付入口<strong>{!customer?'待核实':!monthly?'未开放':!same?'价格待核对':'三档价格一致'}</strong></div>
   <div>主驾申请须知<strong>{notice===undefined?'待核实':notice===null?'暂无有效版本':'须知第 '+notice+' 版'+(currentNotice?'':' · 待核对')}</strong></div>
   <div>首月 30 天<strong>{dateState}</strong></div>
   <div>正式建单开关<strong>{!check?'待核实':check.transactionsEnabled?'已开放，仍须逐单核验':'新交易未开放'}</strong></div>
  </div>
  <div className="lc-intake-result"><strong role="status" className={canSubmit?'is-ready':''}>{verdict}</strong>
   {canStock&&dateValid(day)&&<button type="button" className="text-button" aria-expanded={stock}
    onClick={()=>showStock(value=>!value)}>{stock?'收起车源明细':'查看车源明细'}</button>}
   {!canStock&&<span>当前账号无法查看实车明细</span>}
   {can(permissions,'legal-documents.read')&&!currentNotice&&<a href="#legal-documents?productType=LUXURY_SUBSCRIPTION&view=notice-drafts">核对申请须知</a>}
   {priceDisabled||!same||!check?.sourceReady?<a href={detail}>核对产品版本</a>:null}
  </div>
  {!available&&dateValid(day)&&day===check?.asOfDate&&offer.stockReview&&<ul className="lc-intake-issues">{stockLines(offer.stockReview).map(message=><li key={message}>{message}</li>)}</ul>}
   <p>按小程序入口和所选日期核对。申请不锁车，提交时仍须核验客户资料及最新车源。正式建单另受交易开关和逐单审核限制。</p></>}
  {stock&&canStock&&dateValid(day)&&<ModelStock key={day} priceId={offer.productVersionId} offerVersionId={offer.id}
   references={[offer]} refreshVersion={attempt} fixedDate={day}/>}
 </section>;
}
