import {useCallback,useId,useState,type ReactNode} from 'react';
import {money} from './core';
import {GuidanceLink} from './guidance-link';
import {formalMain} from './order-line-navigation';
import {directory,ReadState,useRead} from './luxury/workspace';
import {modelLabel,type Model,type Document} from './luxury/models';
import {RestorationCalendarEditor} from './luxury/restoration-calendar';
import type {CalendarDocument} from './luxury/restoration-calendar-model';
import './luxury-product-framework.css';

export const luxuryProductSections=[{key:'pricing',label:'主驾定价'},{key:'offers',label:'主驾商品'},{key:'scene',label:'场景换用'},{key:'rules',label:'统一规则'}] as const;
export type LuxuryProductSection=typeof luxuryProductSections[number]['key'];
export function LuxuryProductFramework({section,onChange,disabled,children}:{section:LuxuryProductSection;onChange:(key:LuxuryProductSection)=>void;disabled:boolean;children:ReactNode}){
 const id=useId();
 return <div className="luxury-product-framework"><nav role="tablist" aria-label="豪车产品配置分区">{luxuryProductSections.map((item,index)=><button type="button" role="tab" key={item.key} id={`${id}-${item.key}`} aria-controls={`${id}-panel`} aria-selected={section===item.key} tabIndex={section===item.key?0:-1} disabled={disabled} onClick={()=>onChange(item.key)} onKeyDown={event=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;event.preventDefault();const next=event.key==='Home'?0:event.key==='End'?luxuryProductSections.length-1:(index+(event.key==='ArrowRight'?1:-1)+luxuryProductSections.length)%luxuryProductSections.length;onChange(luxuryProductSections[next].key);document.getElementById(`${id}-${luxuryProductSections[next].key}`)?.focus();}}>{item.label}</button>)}</nav><section id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-${section}`}>{children}</section></div>;
}
type SceneOffer={id:string;version:number;title:string;category:string;models:Model[];yearMin:number;yearMax:number;monthlyFeeAmount:number;leadTime:{days:number;unit:string}|null;availableActions:string[];blockers:{code:string;message:string}[]};
function SceneCatalog(){
 const load=useCallback(()=>directory<SceneOffer>('/admin/luxury/scene-offers','luxury.read'),[]),read=useRead(load);
 return <section className="panel luxury-framework-rules"><h2>当前场景车型</h2><p>读取当前已发布的场景车型与可申请状态；具体日期和履约车辆在订单预约中核对。</p>{!read.value?<ReadState {...read}/>:read.value.length?<div className="luxury-framework-grid">{read.value.map(row=><article key={row.id}><h3>{row.title}</h3><p>第 {row.version} 版 · {row.category==='BUSINESS'?'商务':'性能'} · {row.yearMin}—{row.yearMax} 款</p><p>{row.models.map(modelLabel).join('、')}</p><p>执行主驾月费 {money(row.monthlyFeeAmount)} / 月，用于换用差价核算</p><p>{row.leadTime?`预约需提前 ${row.leadTime.days} 个${row.leadTime.unit==='WORKING_DAYS'?'工作日':'自然日'}`:'预约提前期尚未核定'}</p><strong>{row.availableActions.includes('REQUEST_SCENE')?'可申请换用':'暂不可申请换用'}</strong>{row.blockers.length?<ul>{row.blockers.map(blocker=><li key={blocker.code}>{blocker.message}</li>)}</ul>:null}</article>)}</div>:<p>当前没有已发布场景车型，请先核对主驾商品及场景规则。</p>}</section>;
}
export function LuxurySceneRules(){return <><SceneCatalog/><section className="panel luxury-framework-rules"><h2>场景换用计费与履约</h2><p>依据主驾换用方案核对规则。每次预约的费用、供给和特殊限制仍需按已批准规则确认。</p><div className="luxury-framework-grid">
 <article><h3>车型升级差价</h3><p>日差价 = max(0，目标车型执行月费 − 主驾车型执行月费) ÷ 30，向上取整到 50 元，再乘换用天数。</p><p>商务、性能用于选购分类，可跨分类换用；价格取双方车型及年款的主驾定价。</p></article>
 <article><h3>换用与运输费用</h3><dl><div><dt>完整换用服务费</dt><dd>800 元 / 次，包含换出与返回</dd></div><div><dt>上海外环内板车</dt><dd>0 元</dd></div><div><dt>外环外板车</dt><dd>7.5 元 / 公里 × 确认单距离，不重复乘 2</dd></div></dl></article>
 <article><h3>预约与供给</h3><p>按完整 24 小时预约，3—14 天。须同时核对目标车及返回主驾的供给；主驾到期时直接归还场景车并结清。</p><p>车型、年款、车况与特殊限制组成履约承诺，实际车辆在履约时确认。</p></article>
 <article><h3>规则与订单办理</h3><p>特殊车型的里程、保证金及限制须在商品与规则中单列。场景预约、排期和履约在对应订单详情办理。</p><a className="button" href="#legal-documents">核对场景规则版本</a><GuidanceLink href={'#'+formalMain}>打开主驾订单</GuidanceLink></article>
 </div></section></>;}
const ruleKinds=[{type:'usage-policy-luxury-maincar-monthly-v2',title:'月度里程政策',description:'每服务月按产品包含里程核验并结算，同月主驾和场景合计，未用额度不结转。'},{type:'luxury-scene-policy-v2',title:'场景服务政策',description:'恢复期限7个自然日，法定放假日期暂停计时；保留无车租费退还与低价车型差价。'},{type:'luxury-scene-scheduling-v1',title:'场景排期规则',description:'分别核定预约工作日、国务院放假日期、适用车型及稀缺标志。'},{type:'ELECTRONIC_LUXURY_MAINCAR_SEGMENTED_V2',title:'主驾合同模板',description:'核对承诺车型、年款、车况、逐单价格、事故损失与严重违约规则。'},{type:'ELECTRONIC_LUXURY_SEGMENTED_SCENE_V2',title:'场景确认书模板',description:'与本版主驾合同配套，核对换用车辆、费用及恢复期限。'}];
export function LuxuryUnifiedRules(){
 const load=useCallback(()=>directory<Document>('/admin/legal-documents','legal-documents.read'),[]),read=useRead(load);
 const [saved,setSaved]=useState<CalendarDocument[]>([]),documents=read.value?[...read.value.filter(d=>!saved.some(s=>s.id===d.id)),...saved]:[];
 return <section className="panel luxury-framework-rules"><h2>统一规则与版本</h2><p>方案口径：合同生效后12个月内分段使用，最低付费承诺3个月；每次至少1个完整服务月并支付本段费用；保证金为两个锁定月费，暂停不退；每月里程取产品配置。</p><p>以下状态来自当前规则档案；正文经核对启用后，仍须在主驾商品草稿中选择对应版本。</p>{!read.value?<ReadState {...read}/>:<><div className="luxury-framework-grid">{ruleKinds.map(rule=>{const versions=documents.filter(row=>row.type===rule.type),latest=versions.reduce<Document|undefined>((last,row)=>!last||row.version>last.version?row:last,undefined),active=versions.filter(row=>row.status==='PUBLISHED'&&row.confirmedBy&&row.confirmedAt).sort((a,b)=>b.version-a.version)[0];return <article key={rule.type}><h3>{rule.title}</h3><p>{rule.description}</p>{latest?<p>{latest.title} · 第 {latest.version} 版 · {latest.status==='DRAFT'?'草稿':latest.status==='PUBLISHED'?'已发布':'已停用'}</p>:<p>尚未建立规则版本</p>}<p>{active?`当前已确认启用：第 ${active.version} 版`:'暂无已确认启用的版本'}</p><a className="button" href="#legal-documents">核对{rule.title}</a></article>;})}</div><RestorationCalendarEditor docs={documents} onSaved={row=>setSaved(rows=>[...rows.filter(d=>d.id!==row.id),row])}/></>}</section>;
}
