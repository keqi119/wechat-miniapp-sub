import {termPriceText} from './luxury/term-pricing';
import {GuidanceLink} from './guidance-link';
import {useEffect,useState} from 'react';
import {RefreshCw} from 'lucide-react';
import {WorkspaceVersions,DetailActions,DetailSummary,Command,Manager,Facts,latest,write,type Row,textField,reason} from './domain-ui';
import type {BusinessField} from './domain-commands';
import {Status,ErrorNotice,Loading} from './ui';
import {api,money,type Page} from './core';
import {ResourceListLayout} from './resource-list-layout';
import {openRecordLocation,rememberListPosition,restoreListPosition} from './process-navigation';
import {ProcessGuide} from './process-guide';
import {productProcess} from './process-guide-model';
import {productVersionKind,productWarehouseSummary,productBenefitSummary} from './product-model';
import {ProductWorkbench,productEditorHref} from './product-editor';
import {productBusiness,productWarehouseHref,productWarehouseQuery,requireProductBusiness,type ProductWarehouseBusiness} from './product-business';
import {mainCarRights} from './luxury/models';
import './product.css';
import {useListLocation} from './use-list-location';

const benefitFields:BusinessField[]=[{key:'kind',label:'权益方式',kind:'select',required:true,choices:[{value:'DESCRIPTION',label:'服务说明'},{value:'COUNT',label:'整单次数'}]},textField('name','权益名称'),{key:'description',label:'权益内容',kind:'textarea',required:true},textField('provider','履约方'),{key:'conditions',label:'使用条件',kind:'textarea',required:true},{key:'unit',label:'计量单位',required:true,when:{key:'kind',value:'COUNT'}},{key:'totalQuantity',label:'整单可用数量',kind:'number',required:true,when:{key:'kind',value:'COUNT'}}];
function benefitBody(values:Record<string,unknown>){return{benefit:{...values,validity:'ORDER',unit:values.kind==='COUNT'?values.unit:null,totalQuantity:values.kind==='COUNT'?values.totalQuantity:null}};}
const reasonBody=(values:Record<string,unknown>)=>{const value=String(values.reason||'').trim();if(!value||value.length>500)throw new Error('核对说明请填写1至500字');return{reason:value};};
const versionFees=(version:Row)=>version.businessKind==='LUXURY_MAINCAR'&&version.configurationVersion===3?termPriceText(version.termMonthlyFees):'';
function ProductVersionFacts({version}:{version:Row}){
 const kind=productVersionKind(version),facts:[string,unknown,('money'|'date'|'status')?][]=[['名称',version.name],['租期',version.months==null?'—':`${version.months} 个月`],['合计月费',version.monthlyFeeAmount,'money'],['每月包含里程',version.mileagePerMonthKm==null?'—':`${version.mileagePerMonthKm} km`],['超里程单价',version.excessMileagePriceAmount==null?'—':`${money(version.excessMileagePriceAmount)} / km`],['能源说明',version.energyDescription],['适用条件',version.conditions]];
 const rates=versionFees(version);
 if(rates)facts.splice(1,2,['订阅周期','3 / 6 / 12 个月'],['各档月费',rates]);
 const benefits=productBenefitSummary(version);if(benefits)facts.push(['附加服务',benefits]);
 if(kind==='v2')facts.push(['基础使用费',version.baseFeeAmount,'money'],['里程包月费',version.mileageMonthlyFeeAmount,'money'],['合同期赠送换车次数',version.swapPolicy?.includedCount],['额外换车单次服务费',version.swapPolicy?.extraFeeAmount,'money']);
 const maincar=version.businessKind==='LUXURY_MAINCAR',standard=version.businessKind==='STANDARD_SUBSCRIPTION';
 if(maincar)facts.push(['首次启用','首次启用时，所选车型在起租日及履约期间有合格档期且可安排交付，可选今天或之后的日期。'],['预约分类',version.scarceVehicle===true?'稀缺车型 · 恢复或换用至少提前 7 个自然日':version.scarceVehicle===false?'普通车型 · 恢复或换用至少提前 3 个工作日':'待确认']);
 return <div className="product-version-facts"><h4>{maincar?'主驾来源产品配置':kind==='v2'?'模块化 v2 配置':kind==='v1'?'历史 v1 配置':'配置版本待核对'}</h4><Facts items={facts}/>{kind==='v1'&&!maincar?<p className="product-module-note">未配置换车政策</p>:null}{standard&&kind!=='v2'?<p className="product-module-note">原条款按原值保留；调整请新增模块化版本，不推定原基础费拆分或换车价格。</p>:null}</div>;
}
const warehouseTitles:Record<ProductWarehouseBusiness,string>={STANDARD_SUBSCRIPTION:'产品仓库',LUXURY:'豪车产品仓库',UNCLASSIFIED:'待核验产品'};
export function ProductsPage({benefits=false,warehouse=false,businessKind='STANDARD_SUBSCRIPTION'}:{benefits?:boolean;warehouse?:boolean;businessKind?:ProductWarehouseBusiness}){
 const [hash,setHash]=useState(()=>window.location.hash);const params=new URLSearchParams(hash.split('?')[1]),record=params.get('record'),view=params.get('view');
 useEffect(()=>{const read=()=>setHash(window.location.hash);window.addEventListener('hashchange',read);window.addEventListener('process-location',read);return()=>{window.removeEventListener('hashchange',read);window.removeEventListener('process-location',read);};},[]);
 useEffect(()=>{if(!benefits&&!warehouse&&record&&!['edit','new-version'].includes(view||''))window.location.replace('#product-warehouse?'+params);},[benefits,warehouse,record,view,hash]);
 if(!benefits&&!warehouse)return record&&!['edit','new-version'].includes(view||'')?<Loading label="正在打开产品仓库详情"/>:<ProductWorkbench recordId={record||undefined} mode={record?(view==='new-version'?'new-version':'edit'):'new'} versionId={params.get('versionId')||undefined}/>;
 if(warehouse&&!record)return <ProductWarehouse key={businessKind} businessKind={businessKind}/>;
 const path=benefits?'/admin/benefit-definitions':'/admin/products',permission=benefits?'benefit-definitions':'products';
 const standard=businessKind==='STANDARD_SUBSCRIPTION',unclassified=businessKind==='UNCLASSIFIED';
 const validateRecord=benefits?undefined:(row:Row)=>{
  const [route,query]=window.location.hash.split('?');
  if(route!==productWarehouseHref(businessKind)||new URLSearchParams(query).get('record')!==row.id)throw Error('当前页面已切换，请重新打开产品。');
  const actual=productBusiness(row);
  // Old warehouse links used the common route before the business split.
  if(standard&&actual!==businessKind)window.location.replace(productWarehouseHref(actual,row.id));
  requireProductBusiness(row,businessKind);
 };
 return <Manager key={benefits?'benefits':businessKind} title={benefits?'产品服务配置':warehouseTitles[businessKind]} description={benefits?'明确服务内容、履约条件与整单额度。':''} path={path} detailOnly={!benefits} validateRecord={validateRecord} columns={[{key:'versions.0.name',label:'名称'},{key:'versions.0.version',label:'最新记录版'},{key:'versions.0.status',label:'最新记录状态',format:'status'}]} create={benefits&&write(permission)?<Command label="新增权益" path={path} revision={0} fields={benefitFields} initial={{kind:'DESCRIPTION'}} build={benefitBody} permission={`${permission}.write`} note="次数按整份订单计算，不自动按月重置。"/>:null}>{(row,reload)=>{
  const v=latest(row),writable=write(permission)&&!unclassified;
  const canAppendSource=!benefits&&businessKind==='LUXURY'&&writable&&mainCarRights(api.session?.user).source&&v.businessKind==='LUXURY_MAINCAR'&&row.versions.every((version:Row)=>[1,3].includes(version.configurationVersion));
  return <>{benefits||standard?<DetailSummary><ProcessGuide process={productProcess(row,writable,benefits)} title="产品版本进度"/></DetailSummary>:null}
   <Facts items={[["名称",v.name||row.name],["最新记录版",v.version],["租期",versionFees(v)?'3 / 6 / 12 个月':v.months],versionFees(v)?['各档月费',versionFees(v)]:["月费",v.monthlyFeeAmount,'money']]}/>
   {unclassified&&!benefits?<p role="note">该产品的业务来源待核验，历史资料仅供查阅。</p>:null}
   {writable&&(benefits||standard)?<DetailActions>{benefits?<Command label="新增版本" path={`${path}/${row.id}/versions`} revision={Number(v.version||0)} fields={benefitFields} initial={{kind:v.kind||'DESCRIPTION',name:v.name||'',description:v.description||'',provider:v.provider||'',conditions:v.conditions||'',unit:v.unit||'',totalQuantity:v.totalQuantity||''}} build={benefitBody} after={reload}/>:<a className="button primary" data-process-action={`product-new-${row.id}`} href={productEditorHref(row.id,'new-version')}>新增版本</a>}</DetailActions>:null}
   {canAppendSource?<a className="button" href={'#luxury-product-workbench?'+new URLSearchParams({record:row.id,view:'new-version'})}>追加主驾来源产品版本</a>:null}
   <WorkspaceVersions versions={row.versions||[]}>{(version:Row)=><section className="domain-version" key={version.id}>
    <h3>第 {version.version} 版 <Status value={version.status||'ACTIVE'}/></h3>
    {benefits?<Facts items={[["名称",version.name],["服务说明",version.description],["使用条件",version.conditions],["整单数量",version.kind==='COUNT'?`${version.totalQuantity} ${version.unit}`:'按约定提供服务']]}/>:<ProductVersionFacts version={version}/>}
    {!benefits&&writable?<ProductVersionActions row={row} version={version} reload={reload} standard={standard}/>:null}
   </section>}</WorkspaceVersions>
  </>;
 }}</Manager>;
}
function ProductVersionActions({row,version,reload,standard}:{row:Row;version:Row;reload:()=>Promise<void>;standard:boolean}){
 const path='/admin/products/'+encodeURIComponent(row.id),versionPath=path+'/versions/'+encodeURIComponent(version.id);
 const maincar=version.businessKind==='LUXURY_MAINCAR';
 const validPricing=!maincar||typeof version.scarceVehicle==='boolean'&&!!version.modelDefinitionIds?.length&&latest(row).id===version.id;
 return <div className="product-version-actions">
  {version.status==='DRAFT'?<>{standard&&productVersionKind(version)==='v2'?<a className="button" data-process-action={`product-edit-${version.id}`} href={productEditorHref(row.id,'edit',version.id)}>编辑草稿</a>:null}{validPricing?<Command processKey={`product-publish-${version.id}`} successReceipt="产品版本已进入产品仓库。" nextStep={standard?<>前往<GuidanceLink href={'#goods?'+new URLSearchParams({g_productVersionId:version.id})}>商品中心</GuidanceLink>组合车辆与此版本，明确发布商品后才对客开放。</>:maincar?<>前往<GuidanceLink href="#luxury-maincar-offers">主驾商品</GuidanceLink>选用当前定价，核验资料齐全后由有权限的人员发布。</>:undefined} triggerTone="primary" label="发布产品" path={`${path}/publish`} revision={version.revision} build={()=>({versionId:version.id})} after={reload} note="发布进入产品仓库，组合商品后才对客开放；条款不可原位修改。"/>:<p>请发布已核对具体车型和预约分类的最新定价草稿。</p>}</>:null}
  {version.status==='PUBLISHED'?<Command label="停用版本" path={`${versionPath}/suspend`} revision={version.revision} fields={[reason]} build={reasonBody} after={reload} note="暂停新售；历史订单继续使用已确认的约定，商品保留原发布状态。"/>:null}
  {version.status==='SUSPENDED'?<Command processKey={`product-resume-${version.id}`} label="重新启用" path={`${versionPath}/resume`} revision={version.revision} fields={[reason]} build={reasonBody} after={reload} note="只恢复仍已发布且适配的商品；已下架商品不会自动重发。"/>:null}
 </div>;
}
function ProductWarehouse({businessKind}:{businessKind:ProductWarehouseBusiness}){
 const location=useListLocation(),[result,setResult]=useState<Page<Row>>(),[error,setError]=useState<unknown>(),[loading,setLoading]=useState(true),[refresh,setRefresh]=useState(0);
 const statuses=[['','全部'],['DRAFT','草稿'],['PUBLISHED','已发布'],['SUSPENDED','已暂停'],['RETIRED','历史停用']];const status=statuses.some(([key])=>key===location.status)?location.status:'';
 const userId=api.session?.user.id||'',unclassified=businessKind==='UNCLASSIFIED',standard=businessKind==='STANDARD_SUBSCRIPTION';
 const query=productWarehouseQuery(businessKind,{...location,status});
 useEffect(()=>{const controller=new AbortController();setLoading(true);setResult(undefined);setError(undefined);api.request<Page<Row>>(query,{signal:controller.signal,permission:'products.read'}).then(result=>{if(!controller.signal.aborted){for(const row of result.items)requireProductBusiness(row,businessKind);setResult(result);}}).catch(error=>{if(!controller.signal.aborted)setError(error);}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});return()=>controller.abort();},[query,businessKind,refresh]);
 useEffect(()=>{if(!loading&&!error)return restoreListPosition(userId);},[loading,error,userId]);
 const rows=result?.items||[];
 const description=unclassified?'查阅业务来源待核验的历史产品与各版本。':'按最新版本状态筛选。打开产品可查阅各版本及其发布记录。';
 return <ResourceListLayout title={warehouseTitles[businessKind]} description={description} count={result?.total} actions={<>
  {!unclassified&&<a className="button" href={productWarehouseHref(businessKind)}>重置查询</a>}
  {unclassified?<><a className="button" href={productWarehouseHref('STANDARD_SUBSCRIPTION')}>电车产品仓库</a><a className="button" href={productWarehouseHref('LUXURY')}>豪车产品仓库</a></>:<a className="button" href={productWarehouseHref('UNCLASSIFIED')}>待核验产品</a>}
  {standard&&write('products')?<a className="button primary" href={productEditorHref()}>新增产品</a>:!unclassified&&!standard&&mainCarRights(api.session?.user).source?<a className="button primary" href="#luxury-product-workbench">登记来源产品</a>:null}
 </>} toolbar={<div className="product-warehouse-toolbar"><nav role="tablist" aria-label="最新版本状态">{statuses.map(([key,label])=><button type="button" role="tab" key={key} aria-selected={status===key} onClick={()=>{location.setStatus(key);location.setPage(1);}}>{label}</button>)}</nav><label className="domain-search"><input aria-label="搜索产品" value={location.keyword} placeholder="搜索产品名称" onChange={event=>{location.setKeyword(event.target.value);location.setPage(1);}}/></label><button className="button" onClick={()=>setRefresh(value=>value+1)} disabled={loading}><RefreshCw size={16}/>刷新</button></div>} pagination={<><span>共 {result?.total??'—'} 个产品</span><div><button className="button" disabled={location.page===1||loading} onClick={()=>location.setPage(location.page-1)}>上一页</button><span>第 {location.page} 页</span><button className="button" disabled={!result||location.page*20>=result.total||loading} onClick={()=>location.setPage(location.page+1)}>下一页</button></div></>}>
 {loading?<Loading/>:error?<ErrorNotice error={error} retry={()=>setRefresh(value=>value+1)}/>:rows.length?<div className="table-scroll"><table><thead><tr><th>产品</th><th>最新版本状态</th><th>最新版本月费</th><th>操作</th></tr></thead><tbody>{rows.map(row=><tr key={row.id}><td>{latest(row).name||row.name}</td><td><Status value={latest(row).status}/><small className="product-warehouse-history">{productWarehouseSummary(row.versions||[])}</small></td><td>{versionFees(latest(row))||money(latest(row).monthlyFeeAmount)}</td><td><button className="text-button" onClick={()=>{rememberListPosition(userId);openRecordLocation(row.id,'details');}}>查看版本</button></td></tr>)}</tbody></table></div>:<div className="module-empty"><h2>暂无符合条件的产品</h2><p>可调整最新版本状态或产品名称。</p></div>}
 </ResourceListLayout>;
}
