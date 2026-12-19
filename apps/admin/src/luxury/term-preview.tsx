import {useCallback,useState} from 'react';
import {applicationStatus} from './application-status';
import {api,money} from '../core';
import type {Offer,Product} from './models';
import {useRead} from './workspace';
import {albumPath,photoSrc,credits,type AlbumState} from './product-album-model';
import {startingRate,termsFor,type DisplayTerm} from './term-pricing';
import './term-preview.css';

const imported=import.meta.glob<string>('../../../luxury-miniprogram/src/assets/drive/*.jpg',{eager:true,query:'?url',import:'default'});
const artwork=Object.fromEntries(Object.entries(imported).map(([path,url])=>[path.slice(path.lastIndexOf('/assets/')),url]));
export function displayOnly(offer:Offer,source?:Product){
 if(offer.status==='DRAFT'&&offer.productVersionId===source?.id&&termsFor(source).length===3)return false;
 return !offer.termMonthlyFees&&(!!offer.publishedTerms?.length||offer.mileagePolicy?.monthlyAllowanceKm!=null||
  source?.configurationVersion===3);
}

export function MiniProgramPreview({offer,source,rows,showDraft=false}:{
 offer?:Offer;source?:Product;rows?:DisplayTerm[];showDraft?:boolean;
}){
 const versionId=source?.id??offer?.productVersionId;
 const rates=rows??termsFor(offer??source),base=startingRate(rates);
 const [term,setTerm]=useState(rates[0]?.months),[page,setPage]=useState<'home'|'detail'>('home');
 const selected=rates.find(r=>r.months===term)??rates[0];
 const [broken,setBroken]=useState('');
 const read=useRead(useCallback(async(signal?:AbortSignal)=>{
  if(!versionId)throw Error('未关联定价版本');
  return api.request<AlbumState>(albumPath(versionId),{permission:'luxury.read',signal,cache:'no-store'});
 },[versionId]));
 const album=read.value;
 const design=(showDraft?album?.draft:null)??album?.published??album?.preset?.content;
 const image=album&&design&&versionId?photoSrc(album,'cover',design.photos.cover,artwork,id=>api.productAlbumImageUrl(versionId,id)):'';
 const models=offer?.models?.length?offer.models:album?.models;
 const car=models?.[0];
 const title=car?.name||offer?.title||source?.name||'主驾订阅';
 const active=offer?.status==='PUBLISHED'&&!showDraft;
 const mileage=offer?.mileagePolicy?.monthlyAllowanceKm??source?.mileagePerMonthKm;
 const years=car?models?.map(m=>m.modelYear).filter(Boolean).sort().join(' / '):
  offer&&(offer.yearMin===offer.yearMax?offer.yearMin:offer.yearMin+'–'+offer.yearMax);
 const scope=offer?.policyDraft?.sceneModelDefinitionIds;
 const legacy=!!offer&&displayOnly(offer,source);
 const intake=active?applicationStatus(offer,legacy,source?.status==='SUSPENDED'||source?.status==='RETIRED'):undefined;
 const status=active?'已发布商品':showDraft?'草稿预览':'定价预览';
 const cover=page==='home';
 return <section className="lt-preview" aria-label="小程序商品预览">
  <div className={'lt-screen '+(cover?'is-home':'is-detail')}>
   <div className="lt-photo">
    {image&&image!==broken?<img alt={title+' 封面'} src={image} onError={()=>setBroken(image)}/>:null}
    <div className="lt-cover-id"><b>宁达汽车</b><span>主驾订阅</span></div>
    <div className="lt-cover-title">{car?.brand&&<small>{car.brand}</small>}<strong>{title}</strong>
     {cover&&design?.headline?<span>{design.headline}</span>:null}
    </div>
   </div>
   {cover?<div className="lt-screen-cta">
     {base?<div>{money(base.monthlyFeeAmount)}<small> / 月{base.from?'起':''}</small></div>:null}
     <button className="lt-view" type="button" onClick={()=>setPage('detail')}>查看订阅方案</button>
    </div>:<div className="lt-screen-plans">
     <b>选择订阅周期</b>
     <div className="lt-options">
      {rates.map(r=><button key={r.months} type="button" aria-pressed={r.months===selected.months}
       onClick={()=>setTerm(r.months)}>{r.months} 个月<small>{money(r.monthlyFeeAmount).replace(/\.00$/,'')} / 月</small></button>)}
     </div>
     {selected&&<dl><dt>首月订阅费</dt><dd>{money(selected.monthlyFeeAmount)}</dd><dt>履约保证金</dt><dd>{money(selected.depositAmount)}</dd>
      <dt>首月合计</dt><dd>{money(selected.monthlyFeeAmount+selected.depositAmount)}</dd></dl>}
    </div>}
  </div>
  <div className="lt-preview-info">
   <div className="lt-mode"><button type="button" aria-pressed={cover} onClick={()=>setPage('home')}>首页封面</button>
    <button type="button" aria-pressed={!cover} onClick={()=>setPage('detail')}>订阅详情</button></div>
   <div className="lt-caption">{status} · {offer?'商品第 '+offer.version+' 版':source?'定价第 '+source.version+' 版':'未关联商品'}</div>
   <h3>{offer?.title??title}{years?<small>{years} 款</small>:null}</h3>
   {!active?<p>仅用于核对，客户暂时看不到此版本。</p>:null}
   {!rates.length?<p className="luxury-workbench-warning">尚未读取本版金额，请核对定价来源。</p>:null}
   {legacy&&<p>{rates.length>1?'各周期价格来自分别发布的历史商品。':'当前商品只发布了一个周期。'}如需开放三档申请，请统一定价、发布定价版本，再关联并发布新版主驾商品。</p>}
   {read.error||image&&broken===image?<div>封面读取失败。<button type="button" className="text-button" onClick={()=>{setBroken('');read.retry();}}>重试</button></div>:
     !album?'正在读取图册…':image&&design?<p>{showDraft&&album.draft?'图册草稿':album.published?'已发布图册':'内置图册'} · {credits[design.photos.cover.credit]}</p>:<p>请在商品图册核对封面。</p>}
   <dl>
    <dt>订阅周期</dt><dd>{rates.map(t=>t.months).join(' / ')||'—'} 个月</dd>
    {mileage!=null?<><dt>每月里程</dt><dd>{mileage.toLocaleString('zh-CN')} 公里</dd></>:null}
    {offer&&<><dt>换用范围</dt><dd>{scope===undefined?'按原版本':scope.length?scope.length+' 个车型':'仅主驾'}</dd>
     <dt>车况标准</dt><dd>{offer.conditionStandard||'未填写'}</dd>
     <dt>使用限制</dt><dd>{offer.specialRestrictions||'无'}</dd></>}
    {intake&&<><dt>{offer?.checkoutMode?'直订状态':'申请状态'}</dt><dd>{intake.ready&&!offer?.checkoutMode?'可提交主驾申请':intake.label+' · '+intake.detail}</dd></>}
   </dl>
   <p>切换周期可核对首月费用，预览不会{offer?.checkoutMode?'下单、预留车辆':'提交申请'}或收款。</p>
  </div>
 </section>;
}
