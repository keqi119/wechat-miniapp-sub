import {useEffect,useRef,useState} from 'react';
import {api} from './core';
import {Command,FormFields,rows,write,type CommandFieldsProps,type Row} from './domain-ui';
import {ErrorNotice} from './ui';
import {choices,luxuryBody,luxuryInitial,luxuryInputs,modeLabel,rateHint,setMode,vehicleSummary} from './partner-luxury-terms-model';
import './partner-luxury-terms.css';
import {FixedRentPreview} from './partner-fixed-rent';
import {RentPerformance} from './rent-performance';

type Props={owner:Row;agreement?:Row;source?:Row;after:()=>Promise<void>;initiallyOpen?:boolean;onResult?:(value:unknown)=>void;disabled?:boolean};
const vehicleTitle=(v:Row)=>[v.plateNumber,[v.year&&v.year+' 款',v.brand,v.model||v.title].filter(Boolean).join(' ')].filter(Boolean).join(' · ')||'车辆待核对';
const instant=(s:string)=>s.slice(0,19).replace('T',' ');
const schema='LUXURY_COOPERATION_R4';
export function perVehicle(source?:Row){return source?.electronicTerms?.luxury?.schema===schema;}
export function LuxuryTermsSummary({source}:{source:Row}){
 if(!perVehicle(source))return null;
 const terms=source.electronicTerms.luxury;
 const file=(id:string)=>source.electronicTerms.sourceFiles?.find((x:Row)=>x.fileId===id)?.name||'原件待核对';
 return <section className="lux-terms-read" aria-label="逐车合作约定">
  <div className="lux-terms-heading"><h4>{modeLabel(terms.vehicles)}</h4><small>C01　{terms.frameworkNumber} · {terms.frameworkVersion}　{file(terms.frameworkFileId)}</small></div>
  {terms.vehicles.map((t:Row)=><details key={t.vehicleId}>
   <summary><strong>{t.plateNumber}</strong><span>{t.year} 款 {t.brand} {t.model}</span><b>{vehicleSummary(t)}</b></summary>
   <div className="lux-terms-read-body">
    <span>VIN　{t.vin}</span><span>{t.mode==='FIXED_RENT'?'C02':'C03'}　{t.number} · {t.version}　{file(t.fileId)}</span>
    <span className="lux-wide">约定期间　{instant(t.startsAt)} 至 {instant(t.endsAt)} 前（北京时间）</span>
    <span>价税　{t.taxBasis}</span><span>开票　{t.invoiceTerms}</span><span>对账　每月 {t.statementDay} 日</span><span>付款　{t.paymentTerms}</span>
    {t.mode==='FIXED_RENT'?<><span>不足整日　{lookup(choices.partialDay,t.partialDay)}</span><span>停供　{t.suspensionTerms}</span></>:
     <><span>部分到账　{lookup(choices.partialReceipt,t.partialReceipt)}</span><span>分配尾差　{lookup(choices.rounding,t.rounding)}</span>
      <span>主驾场景补差　{lookup(choices.participation,t.sceneDifference)}</span><span>超里程费　{lookup(choices.participation,t.excessMileage)}</span></>}
   </div>
   {t.mode==='REVENUE_SHARE'&&source.id&&source.ownerId&&source.status==='ACTIVE'&&write('partners')&&
    <RentPerformance rate={t.partnerRateBps} key={[source.ownerId,source.id,t.vehicleId,t.vin].join('/')}
     identity={{ownerId:source.ownerId,agreementVersionId:source.id,vehicleId:t.vehicleId,vin:t.vin}}/>}
   {t.mode==='FIXED_RENT'&&source.id&&source.ownerId&&source.status==='ACTIVE'&&write('partners')&&
    <FixedRentPreview key={[source.ownerId,source.id,t.vehicleId,t.vin].join('/')} monthlyAmountFen={t.monthlyAmountFen}
     identity={{ownerId:source.ownerId,agreementVersionId:source.id,vehicleId:t.vehicleId,vin:t.vin}}/>}
  </details>)}
 </section>;
}
const lookup=(list:Row,key:string)=>Object.hasOwn(list,key)?list[key]:'待核对';
const selection=(a:Row,b:Row)=>a.vehicleId===b.vehicleId&&a.agreementId===b.agreementId&&a.revision===b.revision;
function formControls(record:Row,change:(update:Row)=>void){
 const field=(key:string,title:string,type='text',hint?:string,max=128)=><label className="lux-field">
  <span>{title}</span><input type={type==='decimal'?'text':type} step={type==='datetime-local'?1:undefined} inputMode={type==='decimal'?'decimal':undefined}
   min={type==='number'?1:undefined} max={type==='number'?31:undefined} maxLength={max}
   value={String(record[key]??'')} onChange={e=>change({[key]:e.target.value})}/>{hint&&<small>{hint}</small>}
 </label>;
 const select=(key:string,title:string,opts:Record<string,string>)=><label className="lux-field">
  <span>{title}</span><select value={String(record[key]||'')} onChange={e=>change({[key]:e.target.value})}>
   <option value="">请选择</option>{Object.entries(opts).map(([value,label])=><option key={value} value={value}>{label}</option>)}
  </select></label>;
 return {field,select};
}

function Editor({owner,agreement,source,values,setValues,disabled,fields}:CommandFieldsProps&Pick<Props,'owner'|'agreement'|'source'>){
 const [stock,setStock]=useState<Row[]>([]),[error,setError]=useState<unknown>(),[loading,setLoading]=useState(true);
 const [attempt,retry]=useState(0),[search,setSearch]=useState(''),[focus,pick]=useState('');
 const entries=values.entries as Row[],replacements=values.replacements as Row[],fileIds=values.fileIds as string[];
 const active=entries.find(x=>x.vehicleId===focus)||entries[0];
 const latest=useRef(values);latest.current=values;
 const set=(update:Row)=>setValues({...latest.current,...update});
 const {field,select}=formControls(values,set);
 const pendingName=useRef('');
 const [names,nameFiles]=useState<Record<string,string>>(()=>Object.fromEntries((agreement?.files||[]).map((f:Row)=>[f.id,f.name])));
 const files=Object.fromEntries(fileIds.map((id,index)=>[id,'附件 '+(index+1)+(names[id]?' · '+names[id]:'')]));
 useEffect(()=>{
  const controller=new AbortController();setLoading(true);setError(undefined);
  void(async()=>{
   const found=new Map<string,Row>();
   for(let page=1;!controller.signal.aborted;page++){
    const response=await api.request<Row>('/admin/vehicles?page='+page+'&pageSize=100',{signal:controller.signal});
    const batch=rows(response),size=found.size;
    for(const v of batch)found.set(v.id,v);
    if(Array.isArray(response)||found.size>=Number(response.total??found.size))break;
    if(found.size===size)throw Error('车辆清单有变化，请重新读取。');
   }
   if(!controller.signal.aborted)setStock([...found.values()]);
  })().catch(reason=>{if(!controller.signal.aborted)setError(reason);}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});
  return()=>controller.abort();
 },[owner.id,attempt]);
 const pool=new Map<string,Row>((source?.electronicTerms?.luxury?.vehicles||[]).map((t:Row)=>[t.vehicleId,{...t,id:t.vehicleId}]));
 for(const vehicle of stock)pool.set(vehicle.id,vehicle);
 const matches=Array.from(pool.values()).filter(v=>!v.virtualAcceptanceScopeId&&
  (vehicleTitle(v)+' '+(v.vin||'')).toLowerCase().includes(search.trim().toLowerCase()));
 const selected=new Set(entries.map(x=>x.vehicleId));
 const replace=(next:Row)=>set({entries:entries.map(row=>row===active?next:row)});
 const item=formControls(active||{},patch=>replace({...active,...patch}));
 const competing=(owner.vehicleAssignments||[]).filter((b:Row)=>b.active&&selected.has(b.vehicleId)&&b.agreementId!==agreement?.id);
 const uploadField={...fields.find(f=>f.key==='fileIds')!,...(agreement?{filePath:'/admin/partners/'+owner.id+'/agreements/'+agreement.id+'/files'}:{}),
  onUploaded:(f:{id:string})=>{const name=pendingName.current;nameFiles(previous=>({...previous,[f.id]:name}));}};
 return <fieldset className="lux-terms" disabled={disabled}>
  <div className="lux-terms-heading"><strong>合作合同 · C01</strong><small>可上传合并原件，也可分别上传合同与逐车附件。</small></div>
  <div className="lux-grid">
   {field('title','合同名称','text',undefined,100)}{field('referenceNumber','C01 编号','text',undefined,100)}{field('frameworkVersion','合同版本')}
   {field('validFrom','合作起日','date')}{field('validUntil','合作止日（含当日）','date')}{field('notes','备注（选填）','text',undefined,2000)}
  </div>
  <div className="lux-files" onChangeCapture={e=>{if(e.target instanceof HTMLInputElement&&e.target.type==='file')pendingName.current=e.target.files?.[0]?.name||'';}}>
   <FormFields fields={[uploadField]} values={values} disabled={disabled} setValues={next=>{
    const ids=next.fileIds as string[],current=latest.current;
    set({fileIds:ids,frameworkFileId:ids.includes(String(current.frameworkFileId))?current.frameworkFileId:'',
     entries:(current.entries as Row[]).map(row=>ids.includes(row.fileId)?row:{...row,fileId:''})});
   }}/>
   {select('frameworkFileId','C01 对应原件',files)}
  </div>
  <div className="lux-terms-heading"><strong>逐车约定 · 已选 {entries.length} 辆</strong><small>按实际车辆核对年款和 VIN。每辆车在同一时段仅适用一种合作方式。</small></div>
  <div className="lux-picker">
   <input type="search" aria-label="查找合作车辆" placeholder="查找车牌、VIN 或车型" value={search} onChange={e=>setSearch(e.target.value)}/>
   {error?<ErrorNotice error={error} retry={()=>retry(n=>n+1)}/>:loading?<p role="status">正在读取车辆…</p>:null}
   <div className="lux-stock">{matches.map(v=><label key={v.id}>
    <input type="checkbox" checked={selected.has(v.id)} onChange={e=>{
     const add=e.target.checked;
     set({entries:add?[...entries,{vehicleId:v.id}]:entries.filter(x=>x.vehicleId!==v.id),replacements:replacements.filter(x=>x.vehicleId!==v.id)});
     if(add)pick(v.id);
    }}/><span>{vehicleTitle(v)}<small>{v.vin||'VIN 待登记'}</small></span></label>)}
    {!matches.length&&!loading&&!error?<span>没有匹配车辆</span>:null}</div>
  </div>
  {active&&<div className="lux-rows">
   <div className="lux-rail" role="group" aria-label="已选车辆">{entries.map((r,i)=><button type="button" key={r.vehicleId} aria-pressed={r===active} onClick={()=>pick(r.vehicleId)}>
    {i+1}. {pool.get(r.vehicleId)?.plateNumber||'待核对'}<small>{r.mode?lookup(choices.mode,r.mode):'待选择方式'}</small></button>)}</div>
   <div className="lux-vehicle" key={active.vehicleId}>
    <strong>{vehicleTitle(pool.get(active.vehicleId)||{})}</strong> <small>{pool.get(active.vehicleId)?.vin}</small>
    <div role="group" className="lux-modes" aria-label="本车合作方式">{Object.entries(choices.mode).map(([key,value])=>
     <button type="button" key={key} aria-pressed={active.mode===key} onClick={()=>replace(setMode(active,key))}>
      {key==='FIXED_RENT'?'C02':'C03'}　{value}</button>)}</div>
    {active.mode&&<>
     <div className="lux-grid">
      {item.field('number','约定编号')}{item.field('version','约定版本')}{item.select('fileId','对应原件',files)}
      {active.mode==='FIXED_RENT'?item.field('monthlyAmount','保底月额（元）','decimal','按自然月核对'):
       item.field('partnerPercentage','合作商分成比例（%）','decimal',rateHint(active.partnerPercentage))}
      {item.field('startsAt','起始时刻','datetime-local','北京时间')}{item.field('endsAt','截止时刻','datetime-local','不含截止时刻')}
      {active.mode==='FIXED_RENT'?<>
       {item.select('partialDay','不足整日',choices.partialDay)}{item.field('suspensionTerms','维修与停供处理','text',undefined,500)}
      </>:<>
       {item.select('partialReceipt','部分到账',choices.partialReceipt)}{item.select('rounding','分配尾差',choices.rounding)}
       {item.select('sceneDifference','主驾场景补差',choices.participation)}{item.select('excessMileage','超里程费',choices.participation)}
      </>}
      {item.field('taxBasis','价税口径','text',undefined,500)}{item.field('statementDay','对账日（每月）','number')}
      {item.field('invoiceTerms','开票条件','text',undefined,500)}{item.field('paymentTerms','付款期限','text',undefined,500)}
     </div>
    </>}
   </div>
  </div>}
  {competing.length>0&&<section className="lux-replace"><strong>以下车辆已有合作协议</strong>
   <p>准备签署前请逐车核对。确认替换不会提前结束原约定，时段重叠时须先办理实际退出。</p>
   {competing.map((b:Row)=><label key={b.vehicleId}><input type="checkbox" checked={replacements.some(x=>selection(x,b))} onChange={e=>{
    const other=replacements.filter(x=>x.vehicleId!==b.vehicleId);
    set({replacements:e.target.checked?[...other,{vehicleId:b.vehicleId,agreementId:b.agreementId,revision:b.revision}]:other});
   }}/> 确认替换 {pool.get(b.vehicleId)?.plateNumber} · {b.ownerName} · {b.agreementTitle}</label>)}
  </section>}
 </fieldset>;
}
export function LuxuryCooperationEditor({owner,agreement,source,after,initiallyOpen=false,onResult,disabled}:Props){
 if(owner.subjectType!=='ENTERPRISE'||!owner.allowedActions?.electronicCooperation||agreement&&(
   !perVehicle(source)||source?.status!=='DRAFT'||source?.id!==(agreement.latestVersion||agreement.currentVersion)?.id||agreement.status==='ACTIVE'))return null;
 return <Command key={source?.id||owner.id} label={agreement?'编辑逐车约定':'登记逐车约定'} submitLabel="保存逐车协议草稿"
  disabled={disabled||!write('partners')||owner.status==='SUSPENDED'||owner.allowedActions?.saveAgreement===false}
  path={'/admin/partners/'+owner.id+'/agreements'} revision={agreement?.revision||0} initiallyOpen={initiallyOpen}
  initial={luxuryInitial(source)} fields={luxuryInputs} renderFields={props=><Editor {...props} owner={owner} agreement={agreement} source={source}/>}
  build={values=>luxuryBody(values,agreement?.id)} onResult={onResult} after={after}/>;
}
