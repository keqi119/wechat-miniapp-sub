import test from 'node:test';
import assert from 'node:assert/strict';
import {ProductService} from '../src/products/service';

const actor={id:'local-operator',role:'OPERATIONS',authVersion:1};
const standard='STANDARD_SUBSCRIPTION',maincar='LUXURY_MAINCAR',legacy='LUXURY_LEGACY';
const version=(businessKind:string|null,status='PUBLISHED',number=1)=>({businessKind,status,version:number});
const rows=[
 {id:'empty',versions:[]},
 {id:'maincar-a',versions:[version(maincar)]},
 {id:'electric-a',versions:[version(standard,'DRAFT',2),version(standard)]},
 {id:'mixed',versions:[version(standard,'PUBLISHED',2),version(maincar)]},
 {id:'legacy',versions:[version(legacy)]},
 {id:'maincar-b',versions:[version(maincar,'DRAFT')]},
 {id:'unknown',versions:[version('UNKNOWN')]},
 {id:'electric-b',versions:[version(standard)]},
 {id:'unclassified-version',versions:[version(standard,'PUBLISHED',2),version(null)]},
 {id:'mixed-luxury',versions:[version(maincar,'PUBLISHED',2),version(legacy)]},
];

function matchesVersion(row:ReturnType<typeof version>,where:any):boolean{
 if(where.OR)return where.OR.some((part:any)=>matchesVersion(row,part));
 if(where.status&&row.status!==where.status)return false;
 if(!('businessKind' in where))return true;
 const condition=where.businessKind;
 // SQL comparisons with a NULL value do not match an inequality predicate.
 return condition?.not?row.businessKind!==null&&row.businessKind!==condition.not:row.businessKind===condition;
}
function matchesProduct(row:typeof rows[number],where:any):boolean{
 const relation=where.versions;
 return (!where.OR||where.OR.some((part:any)=>matchesProduct(row,part)))&&
  (!where.AND||where.AND.every((part:any)=>matchesProduct(row,part)))&&
  (!where.NOT||!matchesProduct(row,where.NOT))&&
  (!relation?.some||row.versions.some(v=>matchesVersion(v,relation.some)))&&
  (!relation?.none||!row.versions.some(v=>matchesVersion(v,relation.none)));
}
const tx:any={adminUser:{findUnique:async()=>({...actor,active:true})},product:{
 findMany:async({where,skip=0,take}:any)=>rows.filter(row=>matchesProduct(row,where)).slice(skip,take===undefined?undefined:skip+take),
 count:async({where}:any)=>rows.filter(row=>matchesProduct(row,where)).length,
}};
const service=new ProductService();
const ids=(result:{items:{id:string}[]})=>result.items.map(row=>row.id);

test('warehouse business scope is included before paging and counting',async()=>{
 const electric=await service.list(tx,actor,{businessKind:standard,page:'2',pageSize:'1'});
 assert.equal(electric.total,2);
 assert.deepEqual(ids(electric),['electric-b']);
 const luxury=await service.list(tx,actor,{businessKind:'LUXURY',page:'2',pageSize:'2'});
 assert.equal(luxury.total,3);
 assert.deepEqual(ids(luxury),['maincar-b']);
 assert.deepEqual(ids(await service.list(tx,actor,{businessKind:maincar})),['maincar-a','maincar-b']);
});

test('business filter and latest status both apply before paging',async()=>{
 const result=await service.list(tx,actor,{businessKind:standard,latestStatus:'PUBLISHED',page:'1',pageSize:'1'});
 assert.equal(result.total,1);
 assert.deepEqual(ids(result),['electric-b']);
});

test('records without a single known classification are visible only in the review list',async()=>{
 const result=await service.list(tx,actor,{businessKind:'UNCLASSIFIED',page:'2',pageSize:'3'});
 assert.equal(result.total,5);
 assert.deepEqual(ids(result),['unclassified-version','mixed-luxury']);
});

test('unscoped callers retain all records and invalid business filters fail',async()=>{
 assert.equal((await service.list(tx,actor,{})).total,rows.length);
 await assert.rejects(service.list(tx,actor,{businessKind:'UNKNOWN'}));
 await assert.rejects(service.list(tx,actor,{businessKind:[standard,maincar]}));
});
