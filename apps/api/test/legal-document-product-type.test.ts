import test from 'node:test';
import assert from 'node:assert/strict';
import {AdminController} from '../src/operations/admin';
import {legalContentHash} from '../src/operations/legal-template';

const actor={admin:{id:'synthetic-operator',role:'OPERATIONS'}};
function row(id:string,type:string,title='合成模板',status='PUBLISHED'){
 return{id,type,title,status,version:1,content:'合成正文',createdAt:new Date('2026-12-03T00:00:00Z')};
}
function matches(record:any,where:any):boolean{
 return Object.entries(where).every(([key,value]:[string,any])=>{
  if(key==='AND')return (Array.isArray(value)?value:[value]).every((clause:any)=>matches(record,clause));
  if(key==='OR')return value.some((clause:any)=>matches(record,clause));
  if(value&&typeof value==='object'){
   if(value.in)return value.in.includes(record[key]);
   if(value.notIn)return !value.notIn.includes(record[key]);
   if(value.contains!==undefined)return String(record[key]).toLowerCase().includes(String(value.contains).toLowerCase());
  }
  return record[key]===value;
 });
}
function fixture(rows:ReturnType<typeof row>[]){
 const calls:{kind:string;args:any}[]=[];
 const legalDocument={
  findMany:async(args:any)=>{calls.push({kind:'items',args});return rows.filter(r=>matches(r,args.where)).slice(args.skip,args.skip+args.take);},
  count:async(args:any)=>{calls.push({kind:'count',args});return rows.filter(r=>matches(r,args.where)).length;},
  findUnique:async({where}:any)=>rows.find(r=>r.id===where.id),
 };
 return{controller:new AdminController({legalDocument} as any),calls,rows};
}

test('legal list and detail derive product labels from exact type without trusting title or stored projection',async()=>{
 const f=fixture([
  row('main','ELECTRONIC_LUXURY_MAINCAR_V1','纯电模板'),row('scene','ELECTRONIC_LUXURY_SCENE_V1'),
  row('ev','ELECTRONIC_V31_SUBSCRIPTION','豪车模板'),row('common','ELECTRONIC_V31_EARLY_TERMINATION'),
  row('unknown','ELECTRONIC_LUXURY_FUTURE_V99','豪车主驾合同'),row('prototype','toString','纯电'),
 ]);
 Object.assign(f.rows[4],{productType:'LUXURY_SUBSCRIPTION',productTypeLabel:'豪车订阅'});
 const before=structuredClone(f.rows);
 const result=await f.controller.list('legal-documents',{page:1,pageSize:100},actor);
 assert.deepEqual(result.items.map((r:any)=>[r.id,r.productType,r.productTypeLabel]),[
  ['main','LUXURY_SUBSCRIPTION','豪车订阅'],['scene','LUXURY_SUBSCRIPTION','豪车订阅'],
  ['ev','EV_SUBSCRIPTION','纯电订阅'],['common','COMMON','共用文书'],
  ['unknown','UNCLASSIFIED','待归类'],['prototype','UNCLASSIFIED','待归类'],
 ]);
 const detail:any=await f.controller.detail('legal-documents','unknown',actor);
 assert.equal(detail.productType,'UNCLASSIFIED');assert.equal(detail.contentHash,legalContentHash(f.rows[4]));
 assert.deepEqual(f.rows,before,'classification is read-only and does not rewrite template type, content or status');
});

test('product filter is applied before pagination and total using the same database predicate',async()=>{
 const rows=Array.from({length:30},(_,i)=>row(String(i),i%2?'ELECTRONIC_LUXURY_MAINCAR_V1':'ELECTRONIC_V31_SUBSCRIPTION'));
 const f=fixture(rows),result=await f.controller.list('legal-documents',{productType:'LUXURY_SUBSCRIPTION',page:2,pageSize:5},actor);
 assert.equal(result.total,15);assert.equal(result.page,2);assert.equal(result.pageSize,5);
 assert.deepEqual(result.items.map((r:any)=>r.id),['11','13','15','17','19']);
 assert.deepEqual(f.calls.find(c=>c.kind==='items')!.args.where,f.calls.find(c=>c.kind==='count')!.args.where);
 assert.equal(f.calls.find(c=>c.kind==='items')!.args.skip,5);
});

test('product, exact type, status and keyword filters intersect instead of overriding each other',async()=>{
 const f=fixture([row('hit','ELECTRONIC_LUXURY_MAINCAR_V1','主驾甲'),row('draft','ELECTRONIC_LUXURY_MAINCAR_V1','主驾甲','DRAFT'),row('other-type','ELECTRONIC_LUXURY_SCENE_V1','主驾甲'),row('other-title','ELECTRONIC_LUXURY_MAINCAR_V1','乙'),row('ev','ELECTRONIC_V31_SUBSCRIPTION','主驾甲')]);
 const query={productType:'LUXURY_SUBSCRIPTION',type:'ELECTRONIC_LUXURY_MAINCAR_V1',status:'PUBLISHED',keyword:'主驾'};
 const result=await f.controller.list('legal-documents',query,actor);
 assert.deepEqual(result.items.map((r:any)=>r.id),['hit']);assert.equal(result.total,1);
 assert.equal((await f.controller.list('legal-documents',{...query,type:'ELECTRONIC_V31_SUBSCRIPTION'},actor)).total,0);
});

test('shared templates stay visible as common and unrecognized types remain inspectable separately',async()=>{
 const f=fixture([row('terms','terms'),row('termination','ELECTRONIC_V31_EARLY_TERMINATION'),row('old-luxury','ELECTRONIC_LUXURY_SUBSCRIPTION_V1'),row('old-mileage','usage-policy-luxury-quarter-v1'),row('unknown','ELECTRONIC_V31_NEW_KIND'),row('empty','')]);
 const common=await f.controller.list('legal-documents',{productType:'COMMON'},actor);
 assert.deepEqual(common.items.map((r:any)=>r.id),['terms','termination']);
 const unknown=await f.controller.list('legal-documents',{productType:'UNCLASSIFIED'},actor);
 assert.deepEqual(unknown.items.map((r:any)=>r.id),['unknown','empty']);assert.equal(unknown.total,2);
 const luxury=await f.controller.list('legal-documents',{productType:'LUXURY_SUBSCRIPTION'},actor);
 assert.deepEqual(luxury.items.map((r:any)=>r.id),['old-luxury','old-mileage']);
});

test('invalid product filters fail before any data read, while omitted filter preserves the existing list',async()=>{
 const f=fixture([row('a','privacy'),row('b','ELECTRONIC_V31_SUBSCRIPTION')]);
 for(const productType of ['',null,'EV','ALL','LUXURY_SUBSCRIPTION ',['COMMON'],{value:'COMMON'}]){
  await assert.rejects(()=>f.controller.list('legal-documents',{productType},actor));
 }
 assert.equal(f.calls.length,0);
 assert.equal((await f.controller.list('legal-documents',{},actor)).total,2);
 assert.equal((await f.controller.list('legal-documents',{type:'privacy'},actor)).total,1);
});

test('simple cooperation templates use the common catalog with an exact type filter',async()=>{
 const type='ELECTRONIC_SIMPLE_COOPERATION';
 const f=fixture([row('simple',type,'车辆合作协议（统一授权）','DRAFT'),row('old','ELECTRONIC_V31_COOPERATION'),row('ev','ELECTRONIC_V31_SUBSCRIPTION')]);
 const list=await f.controller.list('legal-documents',{type,productType:'COMMON',status:'DRAFT'},actor);
 assert.deepEqual(list.items.map((r:any)=>[r.id,r.productType,r.productTypeLabel]),[['simple','COMMON','共用文书']]);
 assert.equal((await f.controller.list('legal-documents',{type,productType:'LUXURY_SUBSCRIPTION'},actor)).total,0);
});
