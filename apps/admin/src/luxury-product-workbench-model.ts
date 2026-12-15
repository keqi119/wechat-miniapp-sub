type Row=Record<string,any>;
export type WorkbenchDocument={id:string;type:string;title:string;version:number;status:string;confirmedBy?:string|null;confirmedAt?:string|null;content?:string;bodyReadFailed?:boolean};
export const workbenchRules=[
 {key:'mileage',type:'usage-policy-luxury-maincar-monthly-v2',title:'月度里程',configure:'包含里程、超公里单价在主驾定价中逐产品核定。',instruction:'维护本版里程正文并独立核对启用；再在商品草稿中关联该版本。'},
 {key:'scene',type:'luxury-scene-policy-v2',title:'场景服务',configure:'车型、特殊限制及适用政策在主驾商品中关联。',instruction:'核对换用费用、运输及恢复责任正文，启用后在商品草稿中选择。'},
 {key:'calendar',type:'luxury-scene-scheduling-v1',title:'预约与恢复日历',configure:'统一维护覆盖区间、法定放假、补班和工作日休息日期。',instruction:'在本页配置日历并保存草稿，再由其他人员核对启用。各车型的预约提前量取自定价。'},
 {key:'main-template',type:'ELECTRONIC_LUXURY_MAINCAR_SEGMENTED_V2',title:'主驾合同',configure:'签署正文及签署角色。',instruction:'核对并启用正式模板；不改写已签合同。'},
 {key:'scene-template',type:'ELECTRONIC_LUXURY_SEGMENTED_SCENE_V2',title:'场景确认书',configure:'本次换用车辆、费用及恢复安排的签署正文。',instruction:'核对与当前主驾规则配套的模板，再独立启用。'},
] as const;
export const mainCarR4Documents=[
 {code:'M01',type:'ELECTRONIC_LUXURY_MAINCAR_SEGMENTED_V3',title:'主驾合同'},
 {code:'M02',type:'ELECTRONIC_LUXURY_SEGMENTED_SCENE_V3',title:'场景确认书'},
 {code:'M03',type:'usage-policy-luxury-maincar-monthly-v3',title:'月度里程'},
 {code:'M04',type:'luxury-scene-policy-v3',title:'场景政策'},
 {code:'M05',type:'luxury-maincar-segment-r4',title:'分段用车'},
 {code:'M06',type:'luxury-maincar-confirmation-r4',title:'交易与交还'},
] as const;
export const dailyRentDescription='目标车按 3 个月档月费 × 1.5 ÷ 30，向上取整至百元。减去主驾实际签约月费 ÷ 30（四舍五入至分），日补差最低 0 元。单价版本沿用原价。换用 3–14 天，另收 800 元／次，含换出与换回。';
const approved=(row:WorkbenchDocument)=>row.status==='PUBLISHED'&&!!row.confirmedBy&&!!row.confirmedAt&&Number.isInteger(row.version)&&row.version>0;
export function workbenchRuleHref(type:string,id?:string){const params=new URLSearchParams({productType:'LUXURY_SUBSCRIPTION'});if(id)params.set('record',id);else params.set('keyword',type);return '#legal-documents?'+params;}
function facts(row?:WorkbenchDocument):string[]{
 if(!row||row.content==null)return [];
 let content:any=row.content;
 if(typeof content==='string'){try{content=JSON.parse(content);}catch{content={body:content};}}
 if(content&&typeof content==='object'&&['LUXURY_SCENE_SCHEDULING_V2','LUXURY_SCENE_SCHEDULING_V3'].includes(content.schema)){
  const c=content.calendar||{};
  return [...(typeof c.fromDate==='string'&&typeof c.throughDate==='string'?[`覆盖 ${c.fromDate} 至 ${c.throughDate}`]:[]),...(Array.isArray(c.holidayDates)&&Array.isArray(c.workingDates)&&Array.isArray(c.closedDates)?[`放假 ${c.holidayDates.length} 天 · 补班 ${c.workingDates.length} 天 · 工作日休息 ${c.closedDates.length} 天`]:[])];
 }
 const body:string=typeof content?.body==='string'?content.body:'';
 const lines=body.split(/\n+/).map(value=>value.trim()).filter(value=>value&&value!==row.title&&!value.includes('{{'));
 const paragraphs=lines.filter(value=>/[。；;]/.test(value)||value.length>50),candidates=paragraphs.length?paragraphs:lines;
 const priorities=row.type==='luxury-scene-policy-v2'?[/升级.*(?:费|价)|日差|月差/,/服务费/,/外环|运输|板车/]:row.type==='usage-policy-luxury-maincar-monthly-v2'?[/每服务月.*包含|每.*包含里程|每月.*里程/,/超里程|超公里/,/不结转|不滚存/]:[];
 const selected=priorities.map(pattern=>candidates.find(value=>pattern.test(value))).filter((value):value is string=>!!value);
 return [...new Set([...selected,...candidates])].slice(0,3).map(value=>value.length>160?value.slice(0,160)+'…':value);
}
export function workbenchRuleState(type:string,documents:WorkbenchDocument[]|undefined){
 const rows=(documents||[]).filter(row=>row.type===type),latest=[...rows].sort((a,b)=>b.version-a.version)[0],activeRows=rows.filter(approved),active=activeRows.length===1?activeRows[0]:undefined;
 const state=!documents?'UNKNOWN':!rows.length?'MISSING':activeRows.length>1?'CONFLICT':active?'READY':'UNCONFIRMED';
 return {state,latest,active,facts:facts(active),href:workbenchRuleHref(type,active?.id||latest?.id)};
}
export function workbenchSourceState(versions:Row[]|undefined){
 if(!versions)return {known:false,total:null,published:null,currentPublished:null,legacyPublished:null,drafts:null,latest:[] as Row[]};
 const grouped=new Map<string,Row[]>();
 for(const version of versions){if(version.businessKind!=='LUXURY_MAINCAR'||!version.productId)continue;grouped.set(version.productId,[...(grouped.get(version.productId)||[]),version]);}
 const groups=[...grouped.values()],latest=groups.map(rows=>[...rows].sort((a,b)=>b.version-a.version)[0]);
 const published=(row:Row)=>row.status==='PUBLISHED'&&row.publishedBy&&row.publishedAt;
 const current=(row:Row)=>published(row)&&row.configurationVersion===3;
 return {known:true,total:groups.length,published:groups.filter(rows=>rows.some(published)).length,currentPublished:groups.filter(rows=>rows.some(current)).length,legacyPublished:groups.filter(rows=>rows.some(row=>published(row)&&row.configurationVersion===1)&&!rows.some(current)).length,drafts:latest.filter(row=>row.status==='DRAFT').length,latest};
}

type SourceVersion = {id:string;productId:string;businessKind:string;version:number};
type OfferVersion = {catalogState?:'HIDDEN'|'VISIBLE'|'HISTORY';id:string;offerId?:string;version:number;productVersionId:string;status:string;canApply:boolean};
type Availability = 'UNKNOWN'|'UNPUBLISHED'|'AVAILABLE'|'UNAVAILABLE';

export function workbenchProductProgress<S extends SourceVersion,O extends OfferVersion>(sources:S[],offers:O[]|undefined,scenes:{id:string;availableActions:string[]}[]|undefined){
 const groups=new Map<string,S[]>();
 for(const source of sources){
  if(source.businessKind!=='LUXURY_MAINCAR')continue;
  const versions=groups.get(source.productId)||[];
  versions.push(source);
  groups.set(source.productId,versions);
 }
 const latest=new Map<string,O>(),published=new Map<string,O>();
 for(const offer of offers||[]){
  const family=offer.offerId||offer.id;
  if((latest.get(family)?.version??0)<offer.version)latest.set(family,offer);
  if(offer.status==='PUBLISHED'&&(published.get(family)?.version??0)<offer.version)published.set(family,offer);
 }
 const openScenes=new Set(scenes?.filter(scene=>scene.availableActions.includes('REQUEST_SCENE')).map(scene=>scene.id));
 return [...groups].map(([id,versions])=>{
  versions.sort((a,b)=>b.version-a.version);
  const sourceIds=new Set(versions.map(source=>source.id));
  const released=[...published.values()].filter(offer=>sourceIds.has(offer.productVersionId));
  const hidden=released.filter(offer=>offer.catalogState==='HIDDEN');
  const live=released.filter(offer=>!offer.catalogState||offer.catalogState==='VISIBLE');
  const drafts=[...latest.values()].filter(offer=>offer.status==='DRAFT'&&sourceIds.has(offer.productVersionId));
  const mainCar:Availability=!offers?'UNKNOWN':!live.length?'UNPUBLISHED':live.some(offer=>offer.canApply)?'AVAILABLE':'UNAVAILABLE';
  const scene:Availability=!offers?'UNKNOWN':!released.length?'UNPUBLISHED':!scenes?'UNKNOWN':released.some(offer=>openScenes.has(offer.id))?'AVAILABLE':'UNAVAILABLE';
  return {id,versions,latest:versions[0],published:live,drafts,mainCar,scene,...(hidden.length?{hidden}:{})};
 });
}
