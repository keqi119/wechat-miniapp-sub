import {useEffect,useState,type FormEvent} from 'react';
import {SceneStock} from './model-stock';
import type {DeskEditor} from './workbench-detail';
import {money,moneyToCents} from '../core';
import {ErrorNotice} from '../ui';
import {productWarehouseHref} from '../product-business';
import {approvedPolicy,carLabel,currentMainCarPricing,modelSceneDailyRent,modelLabel,offersPath,scopedCars,sourceDraft,type Car,type Document,type Limits,type Model,type Offer,type Product} from './models';
import {directory,ReadState,useRead,type Execute} from './workspace';
import {dailyRentDescription,workbenchRuleHref} from '../luxury-product-workbench-model';
import {draftPolicyPair} from './models';
import {mainCarTerms,readTermFees,readTermDeposits,pricingRows,termPriceText,type Term,type DepositInputs} from './term-pricing';

async function readStock(){
 const [models,cars]=await Promise.all([readModels(),directory<Car>('/admin/vehicles','vehicles.read')]);
 return {models,cars:cars.filter(c=>!c.virtualAcceptanceScopeId)};
}
const readModels=async()=>(await directory<Model>('/admin/model-definitions','model-definitions.read')).filter(m=>Number.isInteger(m.modelYear));
function StockChecks({cars,selected,onChange}:{cars:Car[];selected:string[];onChange:(ids:string[])=>void}){
 return <fieldset><legend>实际库存车辆</legend>{cars.length?cars.map(c=><label key={c.id}><input type="checkbox" checked={selected.includes(c.id)} onChange={e=>onChange(e.target.checked?[...selected,c.id]:selected.filter(id=>id!==c.id))}/>{carLabel(c)}</label>):<p>当前范围内没有库存，请先在<a href="#vehicles">车辆台账</a>登记实车及归属车型。</p>}</fieldset>;
}
const field=(data:FormData,key:string)=>String(data.get(key)||'').trim();
function Inputs({name,label,value,long=false,max=500}:{name:string;label:string;value?:string;long?:boolean;max?:number}){
 return <label>{label}{long?<textarea required name={name} defaultValue={value} maxLength={max}/>:<input required name={name} defaultValue={value} maxLength={max}/>}</label>;
}
export type SourceVersion=Product&{revision?:number;configurationVersion:number;energyDescription:string;conditions:string};
type SourceRecord={id:string;revision:number;version:SourceVersion;versions?:SourceVersion[];suggestedScarcity?:boolean};
const yuanInput=(amount?:number)=>Number.isSafeInteger(amount)?(amount!/100).toFixed(2):undefined;
async function pricingSources(){
 const [models,versions]=await Promise.all([readModels(),mainCarProductVersions()]);
 return {models,versions};
}
export function SourceEditor({execute,locked,prior,onDirty,inline}:{inline?:DeskEditor;execute:Execute;locked:boolean;prior?:SourceRecord;onDirty?:(value:boolean)=>void}){
 const [extra,setExtra]=useState(()=>({
  name:prior?.version.name??'',energy:prior?.version.energyDescription??'',conditions:prior?.version.conditions??'',
  mileage:String(prior?.version.configurationVersion===3?prior.version.mileagePerMonthKm??'':''),
  excess:prior?.version.configurationVersion===3?yuanInput(prior.version.excessMileagePriceAmount)??'':'15.00',
  scarcity:prior?.version.scarceVehicle===true?'scarce':prior?.version.scarceVehicle===false?'normal':'',
 }));
 const previous=prior?.version;
 const fixedModel=previous?.luxuryPricingModelId||(previous?.modelDefinitionIds.length===1?previous.modelDefinitionIds[0]:'');
 const [model,setModel]=useState(fixedModel),[error,setError]=useState<unknown>();
 const initial=previous?pricingRows(previous,prior?.versions??[previous]):[];
 const amountFor=(n:Term)=>yuanInput(initial.find(row=>row.months===n)?.monthlyFeeAmount)??'';
 const [rates,setRates]=useState<DepositInputs>(()=>({3:amountFor(3),6:amountFor(6),12:amountFor(12)}));
 const [manual,setManual]=useState<Partial<DepositInputs>>(()=>previous?.termDepositAmounts?
  {3:yuanInput(previous.termDepositAmounts[3]),6:yuanInput(previous.termDepositAmounts[6]),12:yuanInput(previous.termDepositAmounts[12])}:{});
 const [otherYears,setOtherYears]=useState(previous?.modelDefinitionIds.filter(id=>id!==fixedModel)??[]);
 const updateDraft=previous?.status==='DRAFT'&&Number.isInteger(previous.revision);
 function cents(input:string){try{const n=moneyToCents(input);return n>0?n:undefined;}catch{return undefined;}}
 const amount=(n:Term)=>manual[n]??yuanInput((cents(rates[n])??NaN)*2)??'';
 const depositYuan={3:amount(3),6:amount(6),12:amount(12)};
 // Compare the displayed fields, not the history of input events. A checkbox
 // may move within its list when toggled, but the primary model stays fixed.
 const monetary=(value:string)=>{try{return moneyToCents(value);}catch{return value.trim();}};
 const signature=JSON.stringify([model,[...otherYears].sort(),extra.name.trim(),extra.scarcity,extra.mileage,
  monetary(extra.excess),extra.energy.trim(),extra.conditions.trim(),mainCarTerms.map(n=>[monetary(rates[n]),monetary(depositYuan[n])])]);
 const [original]=useState(signature);
 const dirty=signature!==original;
 useEffect(()=>{onDirty?.(dirty);},[dirty,onDirty]);
 useEffect(()=>()=>onDirty?.(false),[onDirty]);
 function capture(e:FormEvent<HTMLFormElement>){
  const field=e.target as HTMLInputElement;
  if(Object.hasOwn(extra,field.name)){
   const {name,value}=field;
   setExtra(prev=>({...prev,[name]:value}));
  }
  setError(undefined);
 }
 let priceError='';
 try{readTermDeposits(readTermFees(rates[3],rates[6],rates[12]),depositYuan);}catch(reason){priceError=(reason as Error).message;}
 const daily=modelSceneDailyRent(cents(rates[3])??0);
 const sources=useRead(pricingSources),chosenModel=sources.value?.models.find(row=>row.id===model);
 const siblings=sources.value?.models.filter(m=>chosenModel&&m.brand===chosenModel.brand&&m.name===chosenModel.name&&m.modelYear!==chosenModel.modelYear)??[];
 const competing=sources.value?.versions.find(v=>v.productId!==prior?.id&&(v.luxuryPricingModelId===model||(['DRAFT','PUBLISHED','SUSPENDED'].includes(v.status)&&v.modelDefinitionIds.includes(model))));
 const onQuote=inline?.onQuote;
 const relevantYears=siblings.filter(m=>otherYears.includes(m.id));
 const selectedIds=[model,...relevantYears.map(row=>row.id)];
 function compose(){
  return sourceDraft({name:extra.name,monthlyYuan:rates[3],sixMonthlyYuan:rates[6],twelveMonthlyYuan:rates[12],
   depositYuan,excessYuan:extra.excess,mileagePerMonthKm:extra.mileage,energyDescription:extra.energy,conditions:extra.conditions,
   scarceVehicle:extra.scarcity==='scarce'?true:extra.scarcity==='normal'?false:undefined,modelDefinitionIds:selectedIds});
 }
 let issue=priceError||(!chosenModel?'请核对适用车型与年款。':competing?'请在原产品中调整定价。':'');
 if(inline&&!issue){
  if(relevantYears.length!==otherYears.length)issue='适用年款档案有变化，请刷新核对。';
  else try{compose();}catch(reason){issue=(reason as Error).message;}
 }
 useEffect(()=>{
  if(!onQuote)return;
  const rows=issue?[]:mainCarTerms.map(months=>({months,monthlyFeeAmount:cents(rates[months])!,depositAmount:cents(depositYuan[months])!}));
  onQuote({rows,valid:!issue,message:issue,invalidAmount:!!priceError,models:sources.value?.models});
 },[onQuote,issue,rates,manual,sources.value,priceError]);
 async function save(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(locked||!chosenModel||competing||inline&&!dirty)return;
   const review=!!inline&&(e.nativeEvent as SubmitEvent).submitter?.getAttribute('data-save-review')==='true';
   setError(undefined);
   if(inline&&issue){setError(Error(issue));return;}
   try{const body=compose();
   const path=prior?'/admin/products/'+encodeURIComponent(prior.id)+'/versions':'/admin/products';
   await execute({path:updateDraft?path+'/'+encodeURIComponent(previous.id):path,readPath:'/admin/products',
    body:{...body,revision:updateDraft?previous.revision:prior?.revision??body.revision},label:'保存主驾定价草稿',source:true,
    ...(review&&prior?{reviewProductId:prior.id}:{}),
    ...(updateDraft?{updatePricingDraftId:previous.id}:{})});
  }catch(e){setError(e);}
 }
 return <form id={inline?.formId} className="panel luxury-admin-form lt-pricing-editor" onChangeCapture={capture} onSubmit={save}>{!inline&&<h2>{updateDraft?'编辑定价草稿':prior?'新建三档定价版本':'新增车型定价'}</h2>}<p>客户选择 3、6 或 12 个月，按所选档逐月预付。首次交付起 12 个月有效，最低付费 3 个月。每月 30 天，暂停后保留剩余时长。</p>
 {!inline&&prior&&<p>{updateDraft?'正在编辑第 '+previous.version+' 版草稿。':'新版本参考原定价与条款。'}保存草稿不会更改在售商品或已签订单。</p>}
 {error?<ErrorNotice error={error}/>:null}{!sources.value?<ReadState {...sources}/>:<fieldset disabled={locked}><Inputs name="name" label="内部定价方案名" value={previous?.name}/>
 <label>适用车型与年款<select aria-label="适用车型与年款" required disabled={!!fixedModel} value={chosenModel?.id||''} onChange={e=>{setModel(e.target.value);setOtherYears([]);}}><option value="">请选择车型</option>{sources.value.models.map(m=><option key={m.id} value={m.id}>{modelLabel(m)}</option>)}</select></label>
 {competing?<p>此车型已有定价。<a href={'#luxury-product-workbench?'+new URLSearchParams({record:competing.productId,view:'new-version'})}>打开原定价产品追加版本</a></p>:null}
 {siblings.length>0?<fieldset><legend>同时适用的年款</legend>{siblings.map(m=><label key={m.id}><input type="checkbox" checked={otherYears.includes(m.id)} onChange={e=>setOtherYears(e.target.checked?[...otherYears,m.id]:otherYears.filter(id=>id!==m.id))}/>{m.modelYear} 款</label>)}<small>只调整定价适用年款。对客商品的承诺年款及实车范围请在「履约与换用」核对。</small></fieldset>:null}
 <label>预约分类<select aria-label="预约分类" name="scarcity" required defaultValue={previous?.scarceVehicle===true?'scarce':previous?.scarceVehicle===false?'normal':''}>
  <option value="">请选择预约分类</option><option value="normal">普通车型 · 恢复或换用至少提前 3 个工作日</option><option value="scarce">稀缺车型 · 恢复或换用至少提前 7 个自然日</option>
 </select></label>
 <p className="lt-source-note">首次启用时，所选车型在起租日及履约期间有合格档期且可安排交付，可选今天或之后的日期。提交申请不锁车，不承诺交付。</p>
 {previous?.scarceVehicle==null&&prior?.suggestedScarcity!==undefined?<p>历史商品标记为{prior.suggestedScarcity?'稀缺':'普通'}车型，请核对本版分类。</p>:null}
 {previous&&!previous.termMonthlyFees&&initial.length>1?<p className="lt-source-note">已带入各周期最近发布的月费。请核对三档金额，再保存为统一定价。</p>:null}
 <fieldset className="luxury-term-pricing"><legend>订阅月费与履约保证金</legend>
  <p>三档一起保存。月费随订阅周期递减，首月收取一个月订阅费和该档保证金。</p>
  <div className="lt-inputs">
   <div className="lt-head" aria-hidden="true"><span>订阅周期</span><span>月费（元）</span><span>履约保证金（元）</span><span>首月合计</span></div>
   {mainCarTerms.map(n=>{
    const label=n+' 个月档月费（元）',fee=cents(rates[n]),deposit=cents(depositYuan[n]);
    const valid=fee&&deposit&&fee+deposit<=2147483647;
    return <div className="lt-edit-row" key={n}>
     <div><strong>{n} 个月</strong><small>{n*30} 天</small></div>
     <label><span>月费（元）</span><input required aria-label={label} inputMode="decimal" name={'monthly'+n} placeholder="请填写" value={rates[n]}
      onChange={e=>setRates({...rates,[n]:e.target.value})}/></label>
     <div className="lt-deposit"><label><span>保证金（元）</span><input required aria-label={n+' 个月档履约保证金（元）'} inputMode="decimal" name={'deposit'+n} value={depositYuan[n]} placeholder="随月费计算"
      onChange={e=>setManual({...manual,[n]:e.target.value})}/></label>
      {manual[n]!==undefined?<button type="button" className="text-button" aria-label={n+' 个月档恢复默认保证金'} onClick={()=>{setManual({...manual,[n]:undefined});}}>恢复默认</button>:<small>默认 × 2</small>}</div>
     <div className="lt-total"><strong>{valid?money(fee+deposit):'—'}</strong><small>{deposit?'含保证金 '+money(deposit):'首月合计'}</small></div>
    </div>;
   })}
  </div>
  {priceError&&(mainCarTerms.every(n=>rates[n]!=='')||mainCarTerms.some(n=>rates[n]!==''&&(!cents(rates[n])||!cents(depositYuan[n]))))?<p role="status" className="luxury-workbench-warning">{priceError}</p>:null}
  <p>{previous?.termDepositAmounts?'本版沿用已保存的保证金。点「恢复默认」后，该档保证金随月费调整。':'默认保证金为该档月费的两倍，可按档修改。'}场景临租日价 <strong>{daily?money(daily):'—'}</strong>，按目标车 3 个月档计算。</p>
 </fieldset>
 <fieldset className="luxury-rule-check"><legend>里程与使用条件</legend><p>每服务月核验并结算超公里，未用额度不结转，同月主驾与场景车辆合并累计。普通车型15元/公里，特殊车型例外须在签前单列。</p><label>每服务月包含里程（公里）<input required type="number" name="mileage" min={0} step={1} defaultValue={previous?.configurationVersion===3?previous.mileagePerMonthKm:undefined}/></label><Inputs name="excess" label="核定超里程单价（元/公里）" value={previous?.configurationVersion===3?yuanInput(previous.excessMileagePriceAmount):'15.00'}/><Inputs name="energy" label="能源费用说明" value={previous?.energyDescription}/><Inputs name="conditions" label="适用条件" value={previous?.conditions} long/></fieldset>
 {!inline&&<div className="lt-save"><button className="button primary" disabled={!chosenModel||!!competing||!!priceError}>保存定价草稿</button>
   {dirty&&<strong className="lt-dirty" role="status">定价有未保存的修改</strong>}
   <span>{priceError?'请核对三档月费和保证金。':(!chosenModel?'请选择适用车型与年款。':competing?'请在已有产品中修改定价。':'保存后可在车型详情核对并发布三档定价。')}</span>
  </div>}</fieldset>}</form>;
}

export async function mainCarProductVersions(signal?:AbortSignal){
 const products=await directory<{id:string;versions:Product[];currentPricingVersionId?:string|null;luxuryPricingModelId?:string|null}>('/admin/products?businessKind=LUXURY_MAINCAR','products.read',signal);
 for(const product of products){
  if(!product.versions.length||product.versions.some(v=>v.businessKind!=='LUXURY_MAINCAR'||v.productId!==product.id))throw Error('主驾来源产品目录与当前业务不一致，请重新读取。');
 }
 return products.flatMap(p=>p.versions.map(version=>({...version,currentPricingVersionId:p.currentPricingVersionId,luxuryPricingModelId:p.luxuryPricingModelId})));
}
async function offerSources(){
 const [stock,versions,docs,publishedOffers]=await Promise.all([readStock(),mainCarProductVersions(),directory<Document>('/admin/legal-documents?status=PUBLISHED&productType=LUXURY_SUBSCRIPTION','legal-documents.read'),directory<Offer>(offersPath+'?status=PUBLISHED','luxury.read')]);
 const currentPriceIds=new Set(versions.filter(currentMainCarPricing).map(version=>version.id));
 const publishedSceneModels=new Set(publishedOffers.filter(offer=>currentPriceIds.has(offer.productVersionId)).flatMap(offer=>offer.modelDefinitionIds));
 return {...stock,versions,docs,publishedSceneModels};
}
const limits:Record<keyof Limits,string>={allowFireDamage:'允许火烧记录',allowFloodDamage:'允许水淹记录',allowStructuralDamage:'允许结构损伤'};
function PolicySelect({docs,kind,initial,current=false}:{docs:Document[];kind:'quarter'|'monthly'|'scene';initial?:string;current?:boolean}){
 const choices=docs.filter(d=>approvedPolicy(d,kind,current));
 const type=kind==='quarter'?'usage-policy-luxury-maincar-quarter-v1':kind==='monthly'?'usage-policy-luxury-maincar-monthly-v'+(current?'2':'1'):'luxury-scene-policy-v'+(current?'3':'1');
 const label=kind==='quarter'?'季度里程政策':kind==='monthly'?'月度里程政策':'场景服务政策';
 const previousAvailable=choices.some(d=>d.id===initial);
 const defaultId=previousAvailable?initial:choices.length===1?choices[0].id:'';
 return <div><label>{label}<select aria-label={label} name={kind} defaultValue={defaultId}><option value="">尚未选择政策</option>{choices.map(d=><option key={d.id} value={d.id}>{d.title} · 第 {d.version} 版{kind==='scene'&&current?(d.type==='luxury-scene-policy-v3'?' · 临租日价补差':' · 原月价差规则'):''}</option>)}</select></label>
 {!choices.length?<p>待启用。<a href={workbenchRuleHref(type)}>办理{label}</a></p>:null}
 {initial&&!previousAvailable&&choices.length>0?<p>原关联版本已不可选，请核对本次选择的已启用版本。</p>:null}</div>;
}
function SegmentedPolicyFields({docs,prior,upgrade}:{docs:Document[];prior?:Offer;upgrade:boolean}){
 const initial=draftPolicyPair(docs,prior?.policyDraft,upgrade);
 const [scene,setScene]=useState(initial.scene);
 const scenes=docs.filter(doc=>approvedPolicy(doc,'scene',true));
 const daily=upgrade||scenes.some(doc=>doc.id===scene&&doc.type==='luxury-scene-policy-v3');
 const monthlyType=daily?'usage-policy-luxury-maincar-monthly-v3':'usage-policy-luxury-maincar-monthly-v2';
 const monthly=docs.filter(doc=>doc.type===monthlyType&&approvedPolicy(doc,'monthly',true));
 const available=scenes.filter(doc=>!upgrade||doc.type==='luxury-scene-policy-v3');
 const selected=scene===initial.scene?initial.monthly:monthly.length===1?monthly[0].id:'';
 return <>
  <label>场景服务政策<select aria-label="场景服务政策" name="scene" value={scene} onChange={event=>setScene(event.target.value)}>
   <option value="">尚未选择政策</option>{available.map(doc=><option key={doc.id} value={doc.id}>{doc.title} · 第 {doc.version} 版 · {doc.type==='luxury-scene-policy-v3'?'临租日价补差':'原月价差规则'}</option>)}
  </select></label>
  <label>月度里程政策<select key={scene} aria-label="月度里程政策" name="monthly" defaultValue={selected}>
   <option value="">尚未选择政策</option>{monthly.map(doc=><option key={doc.id} value={doc.id}>{doc.title} · 第 {doc.version} 版</option>)}
  </select></label>
  {daily?<p>临租日价补差 · {dailyRentDescription} 已签订单沿用签约版本。</p>:scene?<p>本版沿用原月价差规则。选择临租日价补差后，需配套新版月度里程政策。</p>:null}
  {!scenes.some(doc=>doc.type==='luxury-scene-policy-v3')?<p>临租日价补差尚未启用。<a href={workbenchRuleHref('luxury-scene-policy-v3')}>核对新版场景政策</a></p>:null}
  {!monthly.length?<p>缺少配套的月度里程政策。<a href={workbenchRuleHref(monthlyType)}>核对里程政策</a></p>:null}
 </>;
}
type OfferEditorProps={prior?:Offer;execute:Execute;locked:boolean;productId?:string;sourceVersionId?:string;upgradeDaily?:boolean};
type OfferSources=Awaited<ReturnType<typeof offerSources>>;
const sourceModels=(data:OfferSources,source?:Product)=>source?data.models.filter(model=>
 source.modelDefinitionIds.includes(model.id)||data.cars.some(car=>car.modelDefinitionId===model.id&&source.vehicleIds.includes(car.id))):[];
type SceneMode=''|'maincar'|'specified';
function SceneScopeEditor({mode,setMode,selected,setSelected,models,published}:{mode:SceneMode;setMode:(mode:SceneMode)=>void;selected:string[];setSelected:(ids:string[])=>void;models:Model[];published:Set<string>}){
 const [query,setQuery]=useState('');
 const keyword=query.trim().toLocaleLowerCase();
 const matches=keyword?models.filter(model=>modelLabel(model).toLocaleLowerCase().includes(keyword)):models;
 const [inventory,showInventory]=useState(false);
 const missing=selected.filter(id=>!models.some(model=>model.id===id));
 return <fieldset className="luxury-scene-scope"><legend>允许换用的车型</legend>
  <div className="luxury-scene-scope-options">
   <label><input type="radio" name="sceneMode" checked={mode==='maincar'} onChange={()=>setMode('maincar')}/>仅主驾</label>
   <label><input type="radio" name="sceneMode" checked={mode==='specified'} onChange={()=>setMode('specified')}/>指定换用车型</label>
  </div>
  {mode==='specified'&&<><label>搜索车型或年款<input type="search" value={query} onChange={event=>setQuery(event.target.value)}/></label>
   <p>已选 {selected.length} 个车型。客户按商品版本预约，办理时核对所选档期的实车。</p>
   <div className="luxury-scene-scope-list">{matches.map(model=><label key={model.id}>
    <input type="checkbox" checked={selected.includes(model.id)} onChange={event=>setSelected(event.target.checked?[...selected,model.id]:selected.filter(id=>id!==model.id))}/>
    <span>{modelLabel(model)}{!published.has(model.id)&&<small> · 场景商品待上架</small>}</span>
   </label>)}{!matches.length&&<p>没有匹配的车型。</p>}</div>
   {!!selected.length&&<><button className="text-button" type="button" aria-expanded={inventory} onClick={()=>showInventory(v=>!v)}>{inventory?'收起换用档期':'核对已选车型日价与档期'}</button>
    {inventory&&<SceneStock modelIds={selected}/>}</>}
   {missing.map(id=><p key={id} role="status">一项已选车型资料待核对 <button type="button" className="text-button" onClick={()=>setSelected(selected.filter(value=>value!==id))}>移除</button></p>)}
  </>}
 </fieldset>;
}
export function OfferEditor(props:OfferEditorProps){
 const sources=useRead(offerSources);
 return sources.value?<OfferDraftForm {...props} data={sources.value}/>:<ReadState {...sources}/>;
}
function OfferDraftForm({prior,execute,locked,productId,sourceVersionId,data,upgradeDaily=false}:OfferEditorProps&{data:OfferSources}){
 const inScope=data.versions.filter(version=>(!productId||version.productId===productId)&&(!sourceVersionId||version.id===sourceVersionId));
 const options=inScope.filter(currentMainCarPricing);
 const defaultSource=options.find(version=>version.id===(sourceVersionId||prior?.productVersionId));
 const defaultModels=sourceModels(data,defaultSource);
 const previousModels=prior?.modelDefinitionIds.filter(id=>defaultModels.some(model=>model.id===id))||[];
 const initialModels=previousModels.length?previousModels:defaultModels.length===1?[defaultModels[0].id]:[];
 const singleYear=initialModels.length===1?defaultModels.find(model=>model.id===initialModels[0])?.modelYear:undefined;
 const [sourceId,setSourceId]=useState(defaultSource?.id||'');
 const [modelIds,setModelIds]=useState(initialModels);
 const [cars,setCars]=useState(prior?.vehicleIds||[]);
 const previousSceneModels=prior?.policyDraft.sceneModelDefinitionIds;
 const [sceneMode,setSceneMode]=useState<SceneMode>(previousSceneModels?(previousSceneModels.length?'specified':'maincar'):'');
 const [sceneModels,setSceneModels]=useState(previousSceneModels||[]);
 const [yearMin,setYearMin]=useState(String(prior?.yearMin??singleYear??''));
 const [yearMax,setYearMax]=useState(String(prior?.yearMax??singleYear??''));
 const [error,setError]=useState<unknown>();
 const source=options.find(version=>version.id===sourceId),models=sourceModels(data,source);
 const fixed=typeof source?.scarceVehicle==='boolean';
 const chosen=models.filter(model=>modelIds.includes(model.id)),allowedCars=source?scopedCars(data.cars,source,modelIds):[];
 const unavailableCars=cars.filter(id=>!allowedCars.some(car=>car.id===id));
 const readySceneScope=sceneMode==='maincar'||sceneMode==='specified'&&sceneModels.length>0&&sceneModels.every(id=>data.models.some(model=>model.id===id));
 function selectSource(value:string){
  const nextModels=sourceModels(data,options.find(version=>version.id===value));
  const single=nextModels.length===1?nextModels[0]:undefined;
  setSourceId(value);setModelIds(single?[single.id]:[]);setCars([]);
  setYearMin(String(single?.modelYear??''));setYearMax(String(single?.modelYear??''));
 }
 function toggleModel(model:Model,checked:boolean){
  const next=checked?[...modelIds,model.id]:modelIds.filter(id=>id!==model.id);
  setModelIds(next);
  if(!checked)setCars(values=>values.filter(id=>data.cars.find(row=>row.id===id)?.modelDefinitionId!==model.id));
 }
 async function save(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(locked||!source||unavailableCars.length||!readySceneScope)return;setError(undefined);
  const data=new FormData(e.currentTarget),min=fixed?Math.min(...chosen.map(m=>m.modelYear!)):Number(yearMin),max=fixed?Math.max(...chosen.map(m=>m.modelYear!)):Number(yearMax);
  try{
   if(!chosen.length||chosen.some(m=>m.brand!==chosen[0].brand||m.name!==chosen[0].name||!m.modelYear||m.modelYear<min||m.modelYear>max))throw Error('请选择同一品牌车型，并核对全部所选年款均在承诺范围内');
   const policyDraft={...(source.configurationVersion===3?{commercialRevision:'LUXURY_MAINCAR_COMMERCIAL_V2',monthlyPolicyDocumentId:field(data,'monthly')||undefined}:{quarterPolicyDocumentId:field(data,'quarter')||undefined}),scenePolicyDocumentId:field(data,'scene')||undefined,sceneModelDefinitionIds:sceneMode==='maincar'?[]:sceneModels,...(!fixed&&typeof prior?.policyDraft.scarce==='boolean'?{scarce:prior.policyDraft.scarce}:{}),specialRestrictions:field(data,'restrictions'),conditionLimits:{allowFireDamage:data.has('allowFireDamage'),allowFloodDamage:data.has('allowFloodDamage'),allowStructuralDamage:data.has('allowStructuralDamage')}};
   await execute({path:offersPath,readPath:offersPath,label:'保存商品草稿',body:{revision:prior?.revision??0,...(prior?{previousVersionId:prior.id}:{}),title:field(data,'title'),description:field(data,'description'),category:field(data,'category'),productVersionId:source.id,modelDefinitionIds:chosen.map(m=>m.id),yearMin:min,yearMax:max,conditionStandard:field(data,'condition'),vehicleIds:allowedCars.filter(c=>cars.includes(c.id)).map(c=>c.id),policyDraft}});
  }catch(e){setError(e);}
 }
 return <form className="panel luxury-admin-form" onSubmit={save}><h2>{prior?'追加主驾商品版本':'新建主驾商品草稿'}</h2>{error?<ErrorNotice error={error}/>:null}
 <fieldset disabled={locked}><label>关联定价方案<select aria-label="关联定价方案" required disabled={!!sourceVersionId} value={source?.id||''} onChange={e=>selectSource(e.target.value)}><option value="">选择已启用的定价版本</option>{options.map(v=><option key={v.id} value={v.id}>{v.name} · 定价第 {v.version} 版 · {termPriceText(v.termMonthlyFees)||money(v.monthlyFeeAmount)+"/月"}</option>)}</select></label>
 {!source&&<p>{inScope.some(version=>version.status==='PUBLISHED'&&(!version.luxuryPricingModelId||typeof version.scarceVehicle!=='boolean'))?'请在原定价产品核对具体车型，追加并发布已确认预约分类的版本。':'请选择该车型已启用的定价版本。'} <a href={productWarehouseHref('LUXURY',productId)}>核对定价版本</a></p>}
 {source&&<p>月费 {termPriceText(source.termMonthlyFees)||money(source.monthlyFeeAmount)} · 每月包含 {source.mileagePerMonthKm??'待核对'} 公里 · 超里程 {money(source.excessMileagePriceAmount)}/公里</p>}
 <p className="lc-governance">对客商品名用于订阅详情。小程序封面使用车型档案中的品牌和车型。</p>
  <Inputs name="title" label="对客商品名" value={prior?.title}/><Inputs name="description" label="商品说明" long max={2000} value={prior?.description}/>
 <label>分类<select aria-label="分类" name="category" defaultValue={prior?.category||''} required><option value="">请选择分类</option><option value="PERFORMANCE">性能</option><option value="BUSINESS">商务</option></select></label>
 <fieldset><legend>定价允许的车型与年款</legend>{models.map(m=><label key={m.id}><input type="checkbox" disabled={fixed&&models.length===1} checked={modelIds.includes(m.id)} onChange={e=>toggleModel(m,e.target.checked)}/>{modelLabel(m)}</label>)}{source&&!models.length&&<p>请在<a href="#model-definitions">车型资料</a>核对来源范围及登记年款。</p>}</fieldset>
 <label>最低年款<input required readOnly={fixed} type="number" min={1900} max={2100} value={fixed?(chosen.length?Math.min(...chosen.map(m=>m.modelYear!)):''):yearMin} onChange={event=>setYearMin(event.target.value)}/></label><label>最高年款<input required readOnly={fixed} type="number" min={1900} max={2100} value={fixed?(chosen.length?Math.max(...chosen.map(m=>m.modelYear!)):''):yearMax} onChange={event=>setYearMax(event.target.value)}/></label>
 <StockChecks cars={allowedCars} selected={cars} onChange={setCars}/><Inputs name="condition" label="车况承诺" value={prior?.conditionStandard}/>
 {unavailableCars.length>0&&<div role="alert"><p>以下原选车辆已不在本版适用范围。请核对车型，或移除后再保存。</p><ul>{unavailableCars.map(id=>{
  const car=data.cars.find(row=>row.id===id);
  return <li key={id}>{car?carLabel(car):id} <button type="button" className="text-button" onClick={()=>setCars(values=>values.filter(value=>value!==id))}>移除</button></li>;
 })}</ul></div>}
 <fieldset><legend>允许的车况记录</legend>{(Object.keys(limits) as (keyof Limits)[]).map(key=><label key={key}><input type="checkbox" name={key} defaultChecked={prior?.policyDraft.conditionLimits?.[key]}/>{limits[key]}</label>)}</fieldset>
 <Inputs name="restrictions" label="特殊限制说明" value={prior?.policyDraft.specialRestrictions}/>
 {fixed?<p>首次启用时，所选车型在起租日及履约期间有合格档期且可安排交付，可选今天或之后的日期。预约分类随定价 · {source?.scarceVehicle?'稀缺车型，恢复或换用至少提前 7 个自然日':'普通车型，恢复或换用至少提前 3 个工作日'}</p>:null}
 <SceneScopeEditor mode={sceneMode} setMode={setSceneMode} selected={sceneModels} setSelected={setSceneModels} models={data.models} published={data.publishedSceneModels}/>
 {source?.configurationVersion===3?<SegmentedPolicyFields docs={data.docs} prior={prior} upgrade={upgradeDaily}/>:<>
  <PolicySelect kind="quarter" docs={data.docs} initial={prior?.policyDraft.quarterPolicyDocumentId}/>
  <PolicySelect kind="scene" docs={data.docs} initial={prior?.policyDraft.scenePolicyDocumentId}/>
 </>}
 <p>{source?.termMonthlyFees?'已勾选 '+cars.length+' 台。'+(cars.length?'保存后核对车辆授权、车况、保险和档期，确认发布时自动关联定价，无需逐车上架。':'请至少勾选一台履约实车。'):'每辆所选实车都须核对合作协议、车况和与定价版本对应的履约方案。保存草稿后可查看逐车缺项。'}</p>
 <button className="button primary" disabled={!source||!chosen.length||!!source.termMonthlyFees&&!cars.length||unavailableCars.length>0||!readySceneScope}>保存商品草稿</button></fieldset></form>;
}
