import type {Prisma} from '@prisma/client';
import {z} from 'zod';
import type {StaffActor} from '../auth/staff.types';
import {requireCurrentStaff} from '../auth/staff-session';
import {ensure} from '../common/errors';
import {audit} from '../common/data';
import {archiveCommand} from '../offline-documents/command';
import {commandInput} from './types';

type Tx=Prisma.TransactionClient;
const lineSchema=z.enum(['MAINCAR','DRAW']);
type Line=z.infer<typeof lineSchema>;
const id=z.string().trim().min(1).max(200).refine(value=>!value.includes('\0'));
export const catalogQuery=z.object({line:lineSchema}).strict();
const edit=commandInput.extend({
 line:lineSchema,subjectId:id,versionId:id,visible:z.boolean(),recommended:z.boolean(),sortOrder:z.number().int().min(0).max(9999),
}).strict();
type Control=Pick<z.infer<typeof edit>,'subjectId'|'visible'|'recommended'|'sortOrder'>;
type Head={id:string;offerId:string;version:number;productVersion:{productId:string}};
const inherited={visible:true,recommended:false,sortOrder:0,revision:0};

// Callers pass only published records, newest release first. Pick the family's newest
// version before grouping legacy offer families by product. A hidden head never falls back.
export function catalogHeads<T extends Head>(rows:readonly T[]):T[]{
 const versions=new Map<string,number>(),subjects=new Set<string>();
 for(const row of rows)versions.set(row.offerId,Math.max(row.version,versions.get(row.offerId)??0));
 return rows.filter(row=>{
  if(versions.get(row.offerId)!==row.version||subjects.has(row.productVersion.productId))return false;
  subjects.add(row.productVersion.productId);
  return true;
 });
}

export function arrangeCatalog<T>(items:readonly T[],key:(item:T)=>string,settings:readonly Control[]):T[]{
 const bySubject=new Map(settings.map(value=>[value.subjectId,value]));
 const control=(item:T)=>bySubject.get(key(item))??inherited;
 return items.filter(item=>control(item).visible).sort((a,b)=>{
  const left=control(a),right=control(b);
  return Number(right.recommended)-Number(left.recommended)||left.sortOrder-right.sortOrder;
 });
}

async function currentSubjects(tx:Tx,line:Line){
 if(line==='DRAW'){
  const rows=await tx.luxuryBlindBoxPackageVersion.findMany({
   where:{status:'PUBLISHED'},orderBy:{version:'desc'},distinct:['packageKey'],select:{id:true,packageKey:true},
  });
  return rows.map(row=>({subjectId:row.packageKey,versionId:row.id}));
 }
 const rows=await tx.mainCarOfferVersion.findMany({
  where:{status:'PUBLISHED',productVersion:{businessKind:'LUXURY_MAINCAR'}},
  select:{id:true,version:true,offerId:true,productVersion:{select:{productId:true}}},
  orderBy:[{publishedAt:'desc'},{createdAt:'desc'},{id:'desc'}],
 });
 return catalogHeads(rows).map(row=>({subjectId:row.productVersion.productId,versionId:row.id}));
}

export async function settingsFor(tx:Tx,line:Line){
 return tx.luxuryCatalogSetting.findMany({where:{line},select:{subjectId:true,revision:true,visible:true,recommended:true,sortOrder:true}});
}

export async function mainCarCatalogState(tx:Tx){
 const [subjects,settings]=await Promise.all([currentSubjects(tx,'MAINCAR'),settingsFor(tx,'MAINCAR')]);
 const hidden=new Set(settings.filter(row=>!row.visible).map(row=>row.subjectId));
 const byVersion=new Map(subjects.map(row=>[row.versionId,hidden.has(row.subjectId)?'HIDDEN':'VISIBLE']));
 return (id:string)=>byVersion.get(id)??'HISTORY';
}

export async function visibleMainCarVersions(tx:Tx){
 const [subjects,settings]=await Promise.all([currentSubjects(tx,'MAINCAR'),settingsFor(tx,'MAINCAR')]);
 return arrangeCatalog(subjects,row=>row.subjectId,settings).map(row=>row.versionId);
}

export async function requireListedPackage(tx:Pick<Tx,'luxuryCatalogSetting'>,subjectId:string){
 const setting=await tx.luxuryCatalogSetting.findUnique({where:{line_subjectId:{line:'DRAW',subjectId}},select:{visible:true}});
 ensure(setting?.visible!==false,409,'BLIND_BOX_PACKAGE_UNAVAILABLE','该套餐已下架，请重新选择');
}

export async function readCatalogSettings(tx:Tx,actor:StaffActor,raw:unknown){
 const {line}=catalogQuery.parse(raw);
 await requireCurrentStaff(tx,actor,'luxury',false);
 const [subjects,settings]=await Promise.all([currentSubjects(tx,line),settingsFor(tx,line)]);
 const controls=new Map(settings.map(value=>[value.subjectId,value]));
 return {items:subjects.map(row=>({line,...row,...(controls.get(row.subjectId)??inherited)}))};
}

export async function saveCatalogSetting(tx:Tx,actor:StaffActor,raw:unknown){
 const input=edit.parse(raw);
 const {line,subjectId,versionId,revision,visible,recommended,sortOrder}=input;
 await requireCurrentStaff(tx,actor,'luxury',true);
 await requireCurrentStaff(tx,actor,'goods',true);
 const resourceId=line+':'+subjectId;
 // Serialize first edits as well as later writes. Do not create records on reads.
 if(line==='MAINCAR')await tx.$queryRaw`SELECT id FROM "Product" WHERE id=${subjectId} FOR UPDATE`;
 else await tx.$queryRaw`SELECT id FROM "LuxuryBlindBoxPackageVersion" WHERE id=${versionId} FOR UPDATE`;
 return archiveCommand(tx,actor,'luxury-catalog:'+resourceId,'CHANGE',input,async()=>{
  const current=(await currentSubjects(tx,line)).find(row=>row.subjectId===subjectId);
  ensure(current?.versionId===versionId,409,'CATALOG_SOURCE_CHANGED','发布版本已变化，请刷新商品列表后重新核对');
  const fields={visible,recommended,sortOrder,revision:revision+1,updatedBy:actor.id};
  const result=revision===0
   ?await tx.luxuryCatalogSetting.createMany({data:[{line,subjectId,...fields}],skipDuplicates:true})
   :await tx.luxuryCatalogSetting.updateMany({where:{line,subjectId,revision},data:fields});
  ensure(result.count===1,409,'REVISION_CONFLICT','商品展示设置已更新，请刷新后重试');
  const response={line,subjectId,versionId,visible,recommended,sortOrder,revision:revision+1};
  await audit(tx,actor.id,'UPDATE','luxury-catalog',resourceId,response);
  return response;
 });
}
