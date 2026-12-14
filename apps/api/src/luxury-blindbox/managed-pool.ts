import {z} from 'zod';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {buildBlindBoxLaunchReview} from './launch';
import type {BlindBoxPackageConfiguration as Config,BlindBoxPackageKey as Key,BlindBoxPackageSources,
 BlindBoxPackageBlocker as Blocker,BlindBoxPackageSnapshot as Snapshot} from './package-policy';

type Archive=BlindBoxPackageSources['models'][number];
type Model=Archive&{modelYear:number};
const year=z.number().int().min(1900).max(2100);
const selection=z.object({
 reference:z.number().int().min(1).max(26).optional(),
 modelId:z.string().trim().min(1).max(128).nullable(),year,
 random:z.boolean(),designated:z.boolean(),
}).strict();
export type PoolSelection=z.infer<typeof selection>;
export const poolRowsSchema=z.array(selection).max(100).superRefine((rows,ctx)=>{
 const ids=new Set<string>(),refs=new Set<number>();
 rows.forEach(({modelId,reference},index)=>{
  if(!modelId&&!reference||modelId&&ids.has(modelId)||reference&&refs.has(reference))
   ctx.addIssue({code:'custom',path:[index],message:'请关联车型档案或模板，勿重复选择同一车型年款'});
  if(modelId)ids.add(modelId);
  if(reference)refs.add(reference);
 });
});

export const allTemplates=(models:readonly Archive[])=>buildBlindBoxLaunchReview(models).flatMap(p=>p.models);
export function managedPool(key:Key,c:Config,models:readonly Archive[]):PoolSelection[]{
 if(c.poolRows)return c.poolRows;
 const map=new Map(c.poolMappings.map(x=>[x.reference,x.modelId]));
 const designated=new Set(c.designatedModelIds);
 const rows:PoolSelection[]=buildBlindBoxLaunchReview([]).find(x=>x.key===key)!.models.map(({reference,year})=>{
  const modelId=map.get(reference)??null;
  return {reference,modelId,year,random:true,designated:!!modelId&&designated.delete(modelId)};
 });
 for(const modelId of designated){
  const archive=models.find(x=>x.id===modelId);
  ensure(archive?.modelYear,409,'POOL_MAPPING_INVALID','请先核对原付费指定范围的车型档案及年款');
  rows.push({modelId,year:archive.modelYear,random:false,designated:true});
 }
 return rows;
}

export function managedConfig(config:Config,poolRows:PoolSelection[]):Config{
 return {...config,poolMappings:[],designatedModelIds:[],poolRows:poolRowsSchema.parse(poolRows)};
}

const same=(a:PoolSelection,b:PoolSelection)=>a.modelId?b.modelId===a.modelId:b.reference===a.reference;
export function transferPoolEntry(from:PoolSelection[],to:PoolSelection[],item:PoolSelection,keepDesignated:boolean){
 const match=from.find(x=>same(item,x));
 ensure(match?.random&&match.modelId&&canonicalHash(match)===canonicalHash(item),409,'DRAW_POOL_MOVED','请刷新并选择已关联的随机车型');
 const target=to.find(x=>same(item,x)||item.reference&&x.reference===item.reference);
 ensure(!target?.random&&(!target||target.modelId===match.modelId&&target.year===match.year),
  409,'DRAW_POOL_DUPLICATE','目标套餐已包含此年款或存在未核对模板，请先核对目标草稿');
 const source=from.flatMap(x=>x!==match?[x]:keepDesignated&&x.designated?[{...x,random:false}]:[]);
 const next=target?to.map(x=>x===target?{...x,random:true}:x):[...to,{...match,designated:false}];
 return {source:poolRowsSchema.parse(source),target:poolRowsSchema.parse(next)};
}

// Classify by an exact model/family alias, never by a partial name or a VIN.
// Project other years for classification only. The chosen archive year stays authoritative.
const norm=(s:string)=>s.normalize('NFKD').replace(/\p{Mark}/gu,'').replace(/[\s_-]/g,'').toLowerCase();
export function archiveChoices(archives:readonly Archive[]){
 const models=archives.filter((m):m is Model=>year.safeParse(m.modelYear).success&&
  !!m.brand.trim()&&!!m.name.trim()&&(m.brand.trim()+' '+m.name.trim()).length<=100);
 const family=new Map<string,ReturnType<typeof allTemplates>[number]>();
 const rows=buildBlindBoxLaunchReview(models,true).flatMap(p=>p.models);
 for(const spec of rows)for(const id of spec.candidateModelIds)family.set(id,spec);
 return models.map(m=>{
  const match=family.get(m.id);
  const brand=m.brand.trim(),name=m.name.trim();
  const groupKey=match?.groupKey??'MODEL_'+canonicalHash([norm(brand),norm(name)]).slice(0,32);
  return {modelId:m.id,brand,name,year:m.modelYear,groupKey,scarce:match?.scarce??false,
   designatedEligible:!!match||m.luxuryPricingApproved===true};
 });
}

export function resolveManagedPool(rows:PoolSelection[],archives:readonly Archive[]){
 const choices=new Map(archiveChoices(archives).map(x=>[x.modelId,x]));
 const specs=allTemplates(archives);
 const blockers:Blocker[]=[];
 const poolMappings:Snapshot['poolMappings']=[];
 const designatedScope:Snapshot['designatedScope']=[];
 const seen=new Set<string>();
 for(const [index,row] of rows.entries()){
  const {reference,modelId}=row,spec=reference?specs.find(x=>x.reference===reference):undefined;
  if(reference&&(!spec||spec.year!==row.year||modelId&&!spec.candidateModelIds.includes(modelId))){
   blockers.push({code:'POOL_MAPPING_INVALID',reference,message:'模板车型和档案年款不一致。修改年款请重新选择对应档案。'});continue;
  }
  if(!modelId){
   if(row.random||row.designated)blockers.push({code:'POOL_MAPPING_REQUIRED',reference,message:spec!.brand+' '+spec!.label+' '+row.year+' 款待关联档案'});
   continue;
  }
  const model=choices.get(modelId);
  if(!model||model.year!==row.year){
   blockers.push({code:'POOL_MAPPING_INVALID',modelId,reference,message:'请重新核对所选档案的车型及年款'});continue;
  }
  const {brand,name:label,year,groupKey,scarce}=model;
  const identity=canonicalHash([norm(brand),norm(label),year]);
  if(seen.has(identity))blockers.push({code:'POOL_MAPPING_INVALID',modelId,message:brand+' '+label+' '+year+' 款重复，请保留一份档案'});
  seen.add(identity);
  if(row.random)poolMappings.push({reference:reference??27+index,modelId,year,sourceYear:year,groupKey,brand,label,scarce});
  if(row.designated){
   if(model.designatedEligible)designatedScope.push({modelId,year,label:brand+' '+label});
   else blockers.push({code:'DESIGNATED_MODEL_INVALID',modelId,message:brand+' '+label+' '+year+' 款需先核定豪车定价，或仅用于随机抽取'});
  }
 }
 if(!poolMappings.length)blockers.push({code:'POOL_RANDOM_REQUIRED',message:'发布前请至少关联一个允许随机抽取的车型年款'});
 designatedScope.sort((a,b)=>a.modelId.localeCompare(b.modelId));
 return {poolMappings,designatedScope,blockers};
}
