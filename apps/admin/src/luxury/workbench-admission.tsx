import {useCallback,type ReactNode} from 'react';
import {home} from '../maincar-order-model';
import {applicationStatus,availableProductCount} from './application-status';
import {api} from '../core';
import {GuidanceLink} from '../guidance-link';
import {useRead} from './workspace';
import type {Offer,Product} from './models';
import {displayOnly} from './term-preview';
import type {WorkbenchSceneOffer} from '../luxury-product-publishing';

type Blocker={code:string;message:string};
type Result={ready:boolean;blockers:Blocker[]};
type PlatformReadiness={
 scope:'GLOBAL_CONFIGURATION';orderVerificationRequired:true;
 catalog:Result&{publishedVersions:number;usableVersions:number;offers:(Result&{id:string})[]};
 maincarTransactions:Result&{enabled:boolean};
 scenarioTransactions:Result&{enabled:boolean};
};
function State({title,ready,value,reason,children}:{title:string;ready?:boolean;value:string;reason:string;children:ReactNode}){
 return <div><header><strong>{title}</strong>
  <span className={'luxury-workbench-badge '+(ready===undefined?'':ready?'is-ready':'is-pending')}>{value}</span>
 </header><p>{reason}</p>{children}</div>;
}
function reasons(blockers:Blocker[]){
 return [...new Set(blockers.map(row=>row.message))].join('；');
}
export function WorkbenchAdmission({offers,products,scenes,refreshVersion,locked,showRules,showCalendar,showProducts}:{
 offers?:Offer[];products?:Product[];scenes?:WorkbenchSceneOffer[];refreshVersion:number;locked:boolean;
 showRules:()=>void;showCalendar:()=>void;showProducts:()=>void;
}){
 const load=useCallback(async(signal?:AbortSignal)=>{
  const row=await api.request<PlatformReadiness>('/admin/luxury/maincar-readiness',{permission:'luxury.read',signal});
  if(row?.scope!=='GLOBAL_CONFIGURATION'||row.orderVerificationRequired!==true||!Array.isArray(row.catalog?.offers)||
   ![row.catalog,row.maincarTransactions,row.scenarioTransactions].every(item=>typeof item?.ready==='boolean'&&Array.isArray(item.blockers))||
   ![row.maincarTransactions,row.scenarioTransactions].every(item=>typeof item.enabled==='boolean'))throw Error('平台状态待读取');
  return row;
 },[refreshVersion]);
 const read=useRead(load);
 if(!read.value)return <section className="luxury-admission-loading" aria-label="主驾开放状态">
  {read.error?<><span>平台开放状态未核实，商品列表仍可单独核对。</span><button className="text-button" onClick={read.retry}>重新核对开放状态</button></>:'核对平台开放状态…'}
 </section>;
 const {catalog,maincarTransactions:main,scenarioTransactions:scene}=read.value;
 const readyVersions=new Set(catalog.offers.filter(item=>item.ready).map(item=>item.id));
 const byId=new Map(products?.map(source=>[source.id,source]));
 const entries=products?offers?.flatMap(o=>{
  const price=byId.get(o.productVersionId);
  if(!price||o.status!=='PUBLISHED'||o.catalogState&&o.catalogState!=='VISIBLE')return [];
  const preview=displayOnly(o,price);
  const state=applicationStatus(o,preview,price.status==='SUSPENDED'||price.status==='RETIRED');
  return [{productId:price.productId,preview,detail:state.detail,ready:readyVersions.has(o.id)&&state.ready}];
 }):undefined;
 const previewOnly=new Set(entries?.filter(row=>row.preview).map(row=>row.productId)).size;
 const direct=offers?.some(o=>o.status==='PUBLISHED'&&o.checkoutMode);
 const applicable=entries?availableProductCount(entries):undefined;
 const attention=[...new Set(entries?.filter(row=>!row.ready&&!row.preview).map(row=>row.detail))].join('、');
 const bookable=scenes?.filter(item=>item.availableActions.includes('REQUEST_SCENE')).length;
 const sourceIssues=catalog.offers.flatMap(row=>row.blockers);
 const sceneIssues=[...scene.blockers,...(bookable===0?scenes?.flatMap(item=>item.blockers??[])??[]:[])];
 const go=(action:()=>void,title:string)=><button type="button" disabled={locked} className="text-button" onClick={action}>{title}</button>;
 return <section aria-label="主驾开放状态" className="luxury-admission">
  <State title="商品浏览" ready={catalog.ready} value={catalog.ready?'来源有效 '+catalog.usableVersions+' 个':'待核对'}
   reason={reasons(sourceIssues)||reasons(catalog.blockers)||'已发布 '+catalog.publishedVersions+' 个商品，按最新版本核对。'}>
   {go(showProducts,'核对商品')}
  </State>
  <State title={direct?'主驾直订':'主驾申请'} ready={applicable===undefined?undefined:applicable>0} value={applicable===undefined?'待核实':(direct?'直订入口就绪 ':'可申请 ')+applicable+' 个'}
   reason={applicable===undefined?'等待商品列表。':previewOnly?previewOnly+' 个分档商品仅供预览，须先发布统一定价和关联商品。':attention|| (direct?'按商品核对直订入口，所选档位、实车及首月档期需另外核对。':applicable?'按今日起租核对，提交时复核所选日期。':'请到商品列表逐款核对申请条件。')}>
   {direct?<GuidanceLink href="#luxury-maincar-catalog">核对下单条件</GuidanceLink>:applicable?<GuidanceLink href="#luxury-maincar-requests">查看申请</GuidanceLink>:<GuidanceLink href="#luxury-maincar-catalog">核对商品申请</GuidanceLink>}
  </State>
  <State title={direct?'审核与签约':'正式建单'} ready={main.enabled&&main.ready} value={!main.enabled?'未开放':main.ready?'平台已就绪':'待核对'}
   reason={reasons(main.blockers)||(direct?'客户提交后生成订单并预留车辆。审核通过后方可发起签约。':'仍须核对首车、风控、报价及签约主体。')}>
   {direct?<GuidanceLink href={home}>查看主驾订单</GuidanceLink>:!main.enabled?<small>请平台管理员开启主驾新交易</small>:main.ready?<GuidanceLink href="#applications?line=maincar">办理旧版主驾报价</GuidanceLink>:go(showRules,'核对规则与文书')}
  </State>
  <State title="场景换用" ready={!scene.enabled||!scene.ready?false:bookable===undefined?undefined:bookable>0}
   value={!scene.enabled?'未开放':!scene.ready?'待核对':bookable===undefined?'待核实':'可预约 '+bookable+' 个'}
   reason={reasons(sceneIssues)||(!bookable?'核对场景商品和可预约档期。':'按平台当前档期统计，实际范围以客户合同为准。')}>
   {!scene.enabled?<small>请平台管理员开启新场景预约</small>:sceneIssues.some(item=>item.code==='SCENE_SCHEDULING_REQUIRED')?go(showCalendar,'核对日历'):
    !scene.ready?go(showRules,'核对场景规则'):<GuidanceLink href="#luxury-inventory">核对档期</GuidanceLink>}
  </State>
 </section>;
}
