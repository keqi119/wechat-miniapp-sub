import {useCallback,useEffect,useRef,useState} from 'react';
import {api,ApiError,can} from '../core';
import type {Offer} from './models';
import {checkedAvailability,monthPolicy,noticeVersion,sameCustomerOffer,type CustomerEntry} from './application-status';
import {ModelStock} from './model-stock';
import {useRead} from './workspace';
import './application-check.css';

const today=()=>new Date(Date.now()+8*3600000).toISOString().slice(0,10);
const readOnly=(headers:Record<string,string>,signal?:AbortSignal)=>({headers,signal,cache:'no-store' as const});
const dateValid=(day:string)=>/^\d{4}-\d\d-\d\d$/.test(day)&&day>=today()&&day<='9998-12-31'&&
 Number.isFinite(Date.parse(day))&&new Date(day).toISOString().slice(0,10)===day;
function errorLabel(e:unknown){
 return e instanceof ApiError&&(e.status===404||e.status===409)?'商品已变化，请刷新列表后重新核对。':'暂时无法核对，请稍后重试。';
}

async function publicNotice(headers:Record<string,string>,signal?:AbortSignal){
 try{return noticeVersion(await api.request('/public/legal/luxury-application',readOnly(headers,signal)));}
 catch(e){return e instanceof ApiError&&e.status===404?null:undefined;}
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
 const dateRead=useRead(useCallback(async(signal?:AbortSignal)=>{
  if(!datesEnabled||!customer?.snapshotHash||!dateValid(day))return undefined;
  const params=new URLSearchParams({requestedStartDate:day,offerSnapshotHash:customer.snapshotHash});
  const reply=await api.request(path+'/first-use-availability?'+params,readOnly(headers,signal));
  return checkedAvailability(reply,customer,day);
 },[path,headers,customer,day,datesEnabled]));
 const available=datesEnabled?dateRead.value:undefined;
 const notice=result?.notice;
 const currentNotice=!!notice&&notice===check?.noticeVersion;
 const canSubmit=available===true&&currentNotice&&check?.sourceReady===true&&check.billingPolicy===monthPolicy;
 const verdict=read.error?errorLabel(read.error):!result?'正在核对小程序…':priceDisabled?'对应定价已停用':
  !monthly?'小程序月付申请未开放':!same?'两端商品版本或价格不一致，请刷新列表。':
  !check?'申请条件待核实，请刷新列表。':!check.sourceReady?'定价或规则版本待核对':
  !datesEnabled||check.billingPolicy!==monthPolicy?'当前版本不支持按日期核对':
  !dateValid(day)?'请选择今天或之后的日期':dateRead.error?errorLabel(dateRead.error):
  available==null?'正在核对首月档期…':!available?'当日暂无合格档期':canSubmit?'当日可提交申请':'有合格档期，申请须知待核对';
 const dateState=!dateValid(day)?'日期待选择':dateRead.error?'待重查':available==null?(datesEnabled?'核对中':'未核实'):available?'有合格车源':'暂无合格车源';
 const permissions=api.session?.user.permissions??[];
 const canStock=['luxury.read','vehicles.read','products.read','goods.read'].every(p=>can(permissions,p));
 const detail='#luxury-product-workbench?'+new URLSearchParams({record:productId,view:'pricing',versionId:offer.productVersionId,offerVersionId:offer.id});
 return <section className="lc-intake" aria-label="主驾申请核对" ref={section} tabIndex={-1}>
  <div className="lc-intake-head"><strong>{offer.title} · 商品第 {offer.version} 版</strong>
   <label>起租日期 <input type="date" min={today()} max="9998-12-31" value={day} onChange={e=>{setDay(e.target.value);showStock(false);}}/></label>
   <button type="button" className="button" onClick={()=>{showStock(false);refresh(n=>n+1);}}>重新核对</button>
   <button type="button" className="text-button" onClick={close}>收起核对</button>
  </div>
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
  <p>按小程序入口和所选日期核对。申请不锁车，提交时仍须核验客户资料及最新车源。正式建单另受交易开关和逐单审核限制。</p>
  {stock&&canStock&&dateValid(day)&&<ModelStock key={day} priceId={offer.productVersionId} offerVersionId={offer.id}
   references={[offer]} refreshVersion={attempt} fixedDate={day}/>}
 </section>;
}
