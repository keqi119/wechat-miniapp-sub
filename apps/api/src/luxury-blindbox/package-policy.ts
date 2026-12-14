import {z} from 'zod';
import {poolRowsSchema,resolveManagedPool} from './managed-pool';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {legalContentHash} from '../operations/legal-template';
import {poolScopeSchema,type PoolModel} from './candidates';
import {designatedPricingRule} from './designated-price';
import {buildBlindBoxLaunchReview} from './launch';
import {blindBoxDocumentTypes,blindBoxTemplateTypes} from './package-documents';
import {drawRelease,releaseByType} from './draw-release';
import {flexRule,flexTerms} from './flex-policy';
import {blindBoxR4RuleVersion} from './r4-documents';
export {blindBoxDocumentTypes} from './package-documents';

export const blindBoxPackageKey=z.enum(['PERFORMANCE','BUSINESS']);
export type BlindBoxPackageKey=z.infer<typeof blindBoxPackageKey>;
type DocumentRole=keyof typeof blindBoxDocumentTypes;
export const blindBoxDocumentRoles=Object.keys(blindBoxDocumentTypes) as DocumentRole[];
const documentLabels={
 subscription:'随机抽卡订阅主合同',allocation:'抽取及车辆确认单',crossLessor:'跨出租方用车确认',
 designated:'付费指定换用及原车留用确认',return:'返程用车确认',
 drawRules:'随机配车与积分规则',settlement:'预约取消、退款及整体结算确认单',handoverRules:'分段启用、交还与月度结算规则',
};
const legacyRuleVersion='BLIND_BOX_V1_9';
const id=z.string().trim().min(1).max(128);
const yearSchema=z.number().int().min(1900).max(2100);
const monthlyFen=z.number().int().positive().max(Math.floor(2_147_483_647/3));
const kilometersPerMonth=z.number().int().positive().max(999_999);
const poolMapping=z.object({reference:z.number().int().min(1).max(26),modelId:id}).strict();
export const blindBoxPackageConfiguration=z.object({
 ruleVersionId:z.enum([blindBoxR4RuleVersion,flexRule]).optional(),
 name:z.string().trim().min(1).max(100),
 monthlyFen,kilometersPerMonth,
 poolMappings:z.array(poolMapping).max(26),poolRows:poolRowsSchema.optional(),
 designatedModelIds:z.array(id).max(100),
 documents:z.object({subscription:id,allocation:id,crossLessor:id,designated:id,return:id,drawRules:id,settlement:id,handoverRules:id}).partial().strict(),
}).strict().superRefine((config,context)=>{
 if(config.poolRows&&(config.ruleVersionId!==flexRule||config.poolMappings.length||config.designatedModelIds.length))
  context.addIssue({code:'custom',path:['poolRows'],message:'仅新版草稿支持自选车池，请避免与模板映射混用'});
 const mappings=config.poolMappings;
 if(new Set(mappings.map(row=>row.reference)).size!==mappings.length){
  context.addIssue({code:'custom',path:['poolMappings'],message:'原表行号不可重复'});
 }
 if(new Set(mappings.map(row=>row.modelId)).size!==mappings.length){
  context.addIssue({code:'custom',path:['poolMappings'],message:'车型档案不可重复绑定到原表行'});
 }
 if(new Set(config.designatedModelIds).size!==config.designatedModelIds.length){
  context.addIssue({code:'custom',path:['designatedModelIds'],message:'付费指定车型不可重复'});
 }
});
export type BlindBoxPackageConfiguration=z.infer<typeof blindBoxPackageConfiguration>;

export const blindBoxLaunchPackages=()=>buildBlindBoxLaunchReview([]);
type LaunchModel=ReturnType<typeof blindBoxLaunchPackages>[number]['models'][number];
export const blindBoxLaunchPackage=(key:BlindBoxPackageKey)=>blindBoxLaunchPackages().find(pkg=>pkg.key===key)!;
export function defaultBlindBoxPackageConfiguration(key:BlindBoxPackageKey):BlindBoxPackageConfiguration{
 const launch=blindBoxLaunchPackage(key);
 return {name:launch.name,monthlyFen:launch.monthlyFen,kilometersPerMonth:launch.kilometersPerMonth,poolMappings:[],designatedModelIds:[],documents:{}};
}

export function packageFees(monthlyFen:number){
 return {monthlyFen,depositFen:monthlyFen*2,minimumRentFen:monthlyFen*3};
}

const contentHash=z.string().regex(/^[a-f0-9]{64}$/);
const documentRef=z.object({
 id,type:z.enum(blindBoxTemplateTypes),version:z.number().int().positive(),contentHash,
}).strict();
const resolvedMapping=poolMapping.extend({
 reference:z.number().int().min(1).max(126),
 sourceYear:yearSchema,year:yearSchema,groupKey:id,brand:id,label:id,scarce:z.boolean(),
});
const snapshotSchema=z.object({
 packageKey:blindBoxPackageKey,version:z.number().int().positive(),name:z.string().min(1).max(100),
 monthlyFen,depositFen:z.number().int().positive(),minimumRentFen:z.number().int().positive(),
 validityMonths:z.literal(12),minimumMonths:z.literal(3),minimumSegmentMonths:z.literal(1),
 kilometersPerMonth,excessMileageFen:z.literal(1500),
 ruleVersionId:z.enum([legacyRuleVersion,blindBoxR4RuleVersion,flexRule]),
 tiers:z.array(z.object({subscriptionMonths:z.number(),entitlementDays:z.number(),validityMonths:z.number(),
  minimumMonths:z.literal(3),daysPerMonth:z.literal(30),payment:z.literal('MONTHLY_ADVANCE'),pauseNoticeHours:z.literal(72),minimumPauseDays:z.literal(7)}).strict()).length(3).optional(),designatedPricingRule:z.literal(designatedPricingRule),
 poolFormat:z.literal('MANAGED_V1').optional(),scope:poolScopeSchema,poolMappings:z.array(resolvedMapping).min(1).max(100),
 designatedScope:z.array(z.object({modelId:id,year:yearSchema,label:z.string().min(1).max(1001)}).strict()).max(100),
 documents:z.object({subscription:documentRef,allocation:documentRef,crossLessor:documentRef,designated:documentRef,return:documentRef,
  drawRules:documentRef.optional(),settlement:documentRef.optional(),handoverRules:documentRef.optional()}).strict(),
 snapshotHash:contentHash,
}).strict();
export type BlindBoxPackageSnapshot=z.infer<typeof snapshotSchema>;

export function parseBlindBoxPackageSnapshot(raw:unknown):BlindBoxPackageSnapshot{
 const parsed=snapshotSchema.safeParse(raw);
 ensure(parsed.success,409,'BLIND_BOX_PACKAGE_SOURCE_INVALID','盲盒包冻结来源不完整，请联系运营核对');
 const {snapshotHash,...snapshot}=parsed.data;
 const {scope,poolMappings,designatedScope}=snapshot;
 const slots=scope.flatMap(group=>group.years.map(y=>({...y,key:group.key})));
 const byId=new Map(poolMappings.map(row=>[row.modelId,row]));
 ensure(snapshot.poolFormat?(
  snapshot.ruleVersionId===flexRule&&slots.length===poolMappings.length&&byId.size===poolMappings.length&&
  new Set(poolMappings.map(x=>x.reference)).size===poolMappings.length&&
  slots.every(x=>{
   const m=byId.get(x.modelId);
   return m&&m.groupKey===x.key&&m.year===x.year&&m.sourceYear===x.year;
  })&&new Set(designatedScope.map(x=>x.modelId)).size===designatedScope.length&&
  designatedScope.every(x=>!byId.has(x.modelId)||byId.get(x.modelId)?.year===x.year)
 ):(poolMappings.length<=26&&poolMappings.every(x=>x.reference<=26)),
  409,'BLIND_BOX_PACKAGE_SOURCE_INVALID','车池版本、抽取范围和适用年款不一致');
 const fees=packageFees(snapshot.monthlyFen);
 const release=snapshot.ruleVersionId===legacyRuleVersion?null:drawRelease(snapshot.ruleVersionId);
 ensure(canonicalHash(snapshot)===snapshotHash&&snapshot.depositFen===fees.depositFen&&snapshot.minimumRentFen===fees.minimumRentFen&&
  Object.entries(snapshot.documents).every(([role,ref])=>ref.type===(release?.types??blindBoxDocumentTypes)[role as DocumentRole])&&
  (snapshot.ruleVersionId===flexRule?!!snapshot.tiers&&canonicalHash(snapshot.tiers)===canonicalHash([3,6,12].map(flexTerms)):!snapshot.tiers)&&
  (!release||blindBoxDocumentRoles.every(role=>release.matchesRef(role,snapshot.documents[role]))),
  409,'BLIND_BOX_PACKAGE_SOURCE_INVALID','盲盒包冻结来源不一致，请联系运营核对');
 return parsed.data;
}

type ArchiveModel={id:string;brand:string;name:string;modelYear:number|null;luxuryPricingApproved?:boolean};
type ArchiveVehicle={id:string;modelDefinitionId:string|null;status:string;catalogPublished:boolean};
type PackageDocument={
 id:string;type:string;version:number;title:string;content:string;status:string;
 confirmedBy:string|null;confirmedAt:Date|null;publishedAt:Date|null;
};
export type BlindBoxPackageSources={models:readonly ArchiveModel[];vehicles:readonly ArchiveVehicle[];documents:readonly PackageDocument[]};
export type BlindBoxPackageBlocker={code:string;message:string;reference?:number;documentRole?:DocumentRole;modelId?:string};

const disputedSpider=()=>blindBoxLaunchPackage('PERFORMANCE').models.find(row=>row.groupKey==='488_SPIDER')!;

function spiderArchiveMatches(models:readonly ArchiveModel[]){
 // Identify the 488 Spider family independently of year for the designated-scope check.
 const review=buildBlindBoxLaunchReview(models.map(model=>({...model,modelYear:disputedSpider().year})));
 return new Set(review.flatMap(pkg=>pkg.models).find(row=>row.reference===disputedSpider().reference)?.candidateModelIds);
}

export function blindBoxPoolOptions(key:BlindBoxPackageKey,sources:BlindBoxPackageSources){
 const review=buildBlindBoxLaunchReview(sources.models).find(pkg=>pkg.key===key)!;
 return review.models.map(row=>({
  reference:row.reference,
  options:sources.models.filter(model=>row.candidateModelIds.includes(model.id)).map(model=>({
   modelId:model.id,brand:model.brand,name:model.name,year:row.year,
  })),
 }));
}

export function blindBoxDesignatedOptions(sources:BlindBoxPackageSources){
 const knownLuxury=new Set(buildBlindBoxLaunchReview(sources.models).flatMap(pkg=>pkg.models.flatMap(row=>row.candidateModelIds)));
 const spiders=spiderArchiveMatches(sources.models);
 return sources.models.flatMap(model=>{
  const {id:modelId,brand,name}=model;
  const year=yearSchema.safeParse(model.modelYear);
  if(!year.success)return [];
  const eligible=knownLuxury.has(modelId)||(!spiders.has(modelId)&&model.luxuryPricingApproved);
  return eligible?[{modelId,year:year.data,label:`${brand} ${name}`}]:[];
 });
}

export function approvedBlindBoxDocument(document:PackageDocument|undefined,role:DocumentRole,at:Date){
 const release=releaseByType(role,document?.type);
 if(!release||!document||document.status!=='PUBLISHED'||
  !document.confirmedBy?.trim()||!document.confirmedAt||!document.publishedAt||
  !(document.confirmedAt<=document.publishedAt&&document.publishedAt<=at)||
  !document.content.trim()||/待补齐|待填写|\{\{|\}\}/.test(document.content)||!document.title.trim()||document.version<1)return undefined;
 return {id:document.id,type:release.types[role],version:document.version,contentHash:legalContentHash(document)};
}

function mappingBlocker(code:string,row:LaunchModel,text:string):BlindBoxPackageBlocker{
 return {code,reference:row.reference,message:`${row.brand} ${row.label}：${text}`};
}
function resolveMapping(row:LaunchModel,mapping:z.infer<typeof poolMapping>|undefined,sources:BlindBoxPackageSources){
 if(!mapping)return {blocker:mappingBlocker('POOL_MAPPING_REQUIRED',row,row.reference===disputedSpider().reference?
  '原表年款存在待核事项，请按实车资料核对并绑定对应车型档案':'请核对并绑定车型档案')};
 const model=sources.models.find(item=>item.id===mapping.modelId);
 if(!model||model.modelYear!==row.year||!row.candidateModelIds.includes(model.id)){
  return {blocker:mappingBlocker('POOL_MAPPING_INVALID',row,'车型档案须与原表品牌、车型和年款对应')};
 }
 return {mapping:{
  ...mapping,sourceYear:row.year,year:model.modelYear,groupKey:row.groupKey,brand:row.brand,label:row.label,scarce:row.scarce,
 }};
}

const drawLabels:Readonly<Record<string,string>>={
 GHOST:'古斯特',CONTINENTAL_GT:'欧陆 GT',FLYING_SPUR:'飞驰',BENTAYGA:'添越',URUS:'Urus',F8:'F8',
};
export function buildBlindBoxPackagePublication(
 packageKey:BlindBoxPackageKey,version:number,config:BlindBoxPackageConfiguration,sources:BlindBoxPackageSources,at:Date,
):{snapshot:BlindBoxPackageSnapshot|null;blockers:BlindBoxPackageBlocker[]}{
 const launch=buildBlindBoxLaunchReview(sources.models).find(pkg=>pkg.key===packageKey)!;
 const references=new Set<number>(launch.models.map(row=>row.reference));
 const blockers:BlindBoxPackageBlocker[]=[];
 const rule=config.ruleVersionId??blindBoxR4RuleVersion;
 const release=drawRelease(rule);
 if(rule===flexRule&&config.kilometersPerMonth!==launch.kilometersPerMonth){
  blockers.push({code:'DRAW_MILEAGE',message:'每累计计费月里程须与本版订阅合同一致'});
 }
 if(config.monthlyFen!==launch.monthlyFen){
  blockers.push({code:'LAUNCH_PRICE_MISMATCH',message:'本版合同载明固定月费和保证金，请核对套餐金额或选用已审定的新合同版本'});
 }
 for(const {reference} of config.poolMappings){
  if(!references.has(reference))blockers.push({code:'POOL_REFERENCE_INVALID',reference,message:'该原表行不属于当前盲盒包'});
 }
 const managed=config.poolRows?resolveManagedPool(config.poolRows,sources.models):null;
 if(managed)blockers.push(...managed.blockers);
 const poolMappings:z.infer<typeof resolvedMapping>[]=managed?.poolMappings??[];
 const grouped=new Map<string,PoolModel>();
 if(!managed)for(const row of launch.models){
  const result=resolveMapping(row,config.poolMappings.find(item=>item.reference===row.reference),sources);
  if(result.blocker){blockers.push(result.blocker);continue;}
  poolMappings.push(result.mapping!);
 }
 for(const mapping of poolMappings){
  const group=grouped.get(mapping.groupKey)??{
   key:mapping.groupKey,label:`${mapping.brand} ${drawLabels[mapping.groupKey]??mapping.label}`,years:[],
  };
  group.years.push({modelId:mapping.modelId,year:mapping.year});
  grouped.set(group.key,group);
 }
 const designatedAllowed=new Map(blindBoxDesignatedOptions(sources).map(option=>[option.modelId,option]));
 const designatedScope:BlindBoxPackageSnapshot['designatedScope']=managed?.designatedScope??[];
 for(const modelId of [...config.designatedModelIds].sort()){
  const model=designatedAllowed.get(modelId);
  if(model)designatedScope.push(model);
  else blockers.push({code:'DESIGNATED_MODEL_INVALID',modelId,message:'付费指定范围须引用已核对年款的豪车车型档案'});
 }
 const documents:Partial<BlindBoxPackageSnapshot['documents']>={};
 for(const role of blindBoxDocumentRoles){
  const record=sources.documents.find(item=>item.id===config.documents[role]);
  const doc=approvedBlindBoxDocument(record,role,at);
  if(record&&doc&&doc.type===release.types[role]&&release.matches(role,record))documents[role]=doc;
  else blockers.push({code:'DOCUMENT_APPROVAL_REQUIRED',documentRole:role,message:`请关联已核定发布的 ${rule===flexRule?'R5':'R4'} ${documentLabels[role]}`});
 }
 if(blockers.length)return {snapshot:null,blockers};
 const source={
  packageKey,version,name:config.name,...packageFees(config.monthlyFen),validityMonths:12,minimumMonths:3,minimumSegmentMonths:1,
  kilometersPerMonth:config.kilometersPerMonth,excessMileageFen:1500,ruleVersionId:rule,designatedPricingRule,
  ...(rule===flexRule?{tiers:[3,6,12].map(flexTerms)}:{}),
  ...(managed?{poolFormat:'MANAGED_V1'}:{}),scope:[...grouped.values()],poolMappings,designatedScope,documents,
 };
 return {snapshot:parseBlindBoxPackageSnapshot({...source,snapshotHash:canonicalHash(source)}),blockers};
}

export function assertBlindBoxDraftReferences(key:BlindBoxPackageKey,config:BlindBoxPackageConfiguration){
 const valid=new Set<number>(blindBoxLaunchPackage(key).models.map(row=>row.reference));
 ensure(config.poolMappings.every(row=>valid.has(row.reference)),400,'POOL_REFERENCE_INVALID','原表行不属于当前盲盒包');
}
