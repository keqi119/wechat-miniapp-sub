import test from 'node:test';
import assert from 'node:assert/strict';
import {readElectricShelf,electricChoices,electricPower} from './electric-shelf.ts';

const car=(id:string,powertrainType:string|null='PURE_ELECTRIC')=>({id,title:id,powertrainType});
function slot(id:string,vehicleId:string,businessKind='STANDARD_SUBSCRIPTION',status='PUBLISHED'):any{
 return {id,vehicleId,status,vehicle:{id:vehicleId},productVersionId:id,productVersion:{id,productId:id,version:1,businessKind},plan:{months:id==='more'?6:3,monthlyFeeAmount:100000}};
}
const query=(page=1,filters={})=>new URLSearchParams({groupBy:'vehicle',keyword:'',page:String(page),pageSize:'12',...filters});
test('electric shelf removes combustion and luxury rows before counting, grouping and paging across legacy pages',async()=>{
 const vehicles=Array.from({length:37},(_,i)=>car('ev'+i));
 const all=[...Array.from({length:4},(_,i)=>slot('lux'+i,'fuel'+i,'LUXURY_MAINCAR')),
  ...vehicles.map(v=>slot('s'+v.id,v.id)),slot('other','ev1','LUXURY_MAINCAR'),slot('more','ev1'),slot('bad','fuel1'),slot('none','u'),slot('legacy','ev0','LUXURY_LEGACY')];
 const powers=[...vehicles,car('u',null),...Array.from({length:4},(_,i)=>car('fuel'+i,'FUEL'))];
 const reader=async(p:URLSearchParams)=>{
  const page=Number(p.get('page')),rows=p.get('keyword')?[all.find(r=>r.id==='other')]:all;
  const size=Math.min(Number(p.get('pageSize')),14);
  return {items:rows.slice((page-1)*size,page*size),page,pageSize:size,total:rows.length};
 };
 const data=await readElectricShelf(query(),reader,async()=>powers);
 assert.equal(data.total,37);assert.equal(data.items.length,12);assert.equal(data.items[0].vehicleId,'ev0');
 assert.deepEqual(data.items[1].slots.map(r=>r.id),['sev1','more']);
 const last=await readElectricShelf(query(4),reader,async()=>powers);
 assert.equal(last.items.length,1);assert.equal(last.items[0].vehicleId,'ev36');
 assert.equal((await readElectricShelf(query(1,{keyword:'只匹配豪车'}),reader,async()=>powers)).total,0);
});
test('electric server projection requires only goods.read; no inactive, duplicate or out of scope slots',async()=>{
 const row=slot('s','ev1'),page={shelf:'ELECTRIC',groupBy:'vehicle',items:[{vehicle:car('ev1'),vehicleId:'ev1',slots:[row]}],total:37,page:1,pageSize:12};
 const read=(x:any)=>readElectricShelf(query(),async p=>{assert.equal(p.get('shelf'),'ELECTRIC');return x;},async()=>{throw Error('unnecessary vehicle read');});
 assert.equal((await read(page)).total,37);
 for(const bad of [slot('s','ev1'),slot('x','ev1','LUXURY_MAINCAR'),slot('x','ev1','STANDARD_SUBSCRIPTION','REMOVED'),slot('x','ev2')]){
  await assert.rejects(read({...page,items:[{...page.items[0],slots:[row,bad]}]}));
 }
 await assert.rejects(read({...page,items:[{...page.items[0],vehicle:car('ev1','FUEL')}]}));
 await assert.rejects(read({...page,page:2}));
});
test('electric creation and batch candidates follow confirmed vehicle power and exact business kind',()=>{
 const cars=[car('p'),car('r','RANGE_EXTENDED'),car('f','FUEL'),car('u',null)];
 assert.equal(electricPower(cars[2]),false);
 const version=(id:string,businessKind='STANDARD_SUBSCRIPTION')=>({id,businessKind,name:id,version:1,status:'PUBLISHED',modelDefinitionIds:[],vehicleIds:['p','f']});
 const v=[version('e'),version('l','LUXURY_MAINCAR'),version('h','LUXURY_LEGACY'),version('u','')];
 const choices=electricChoices(cars,v);
 assert.deepEqual(choices.vehicles.map(row=>row.id),['p','r']);
 assert.deepEqual(choices.versions.map(row=>row.id),['e']);
});
test('legacy retries reject inconsistent pages and non-empty list without approved power source',async()=>{
 const row=slot('s','ev');
 await assert.rejects(readElectricShelf(query(),async p=>({items:[row],total:2,pageSize:1,page:Number(p.get('page'))}),async()=>[car('ev')]));
 await assert.rejects(readElectricShelf(query(),async()=>({items:[row],total:1,pageSize:12,page:1}),async()=>{throw Error('forbidden');}));
});
