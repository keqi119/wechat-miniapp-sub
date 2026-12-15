import test from 'node:test';
import assert from 'node:assert/strict';
import {GoodsService} from '../src/goods/service';
const actor={id:'operator',role:'OPERATIONS',authVersion:1};
function fixture(){
 const reads:any[]=[];
 const tx:any={adminUser:{findUnique:async()=>({...actor,active:true})},vehicle:{
  findMany:async(args:any)=>{reads.push(args);return[];},count:async(args:any)=>{reads.push(args);return 37;}}};
 return {tx,reads};
}
test('electric shelf scopes counts, rows, product search and sibling plans on the server, including model power precedence',async()=>{
 const {tx,reads}=fixture();
 const page=await new GoodsService().list(tx,actor,{shelf:'ELECTRIC',groupBy:'vehicle',page:'2',pageSize:'12',keyword:'产品',status:'PUBLISHED',productId:'p',modelYear:'2020',months:'12'});
 assert.equal((page as any).shelf,'ELECTRIC');assert.equal(page.total,37);assert.equal(reads.length,2);
 const [q,count]=reads;assert.equal(q.skip,12);assert.equal(q.take,12);assert.deepEqual(q.where,count.where);
 const match=q.where.listings.some;assert.equal(match.productVersion.businessKind,'STANDARD_SUBSCRIPTION');assert.equal(match.productVersion.productId,'p');
 assert.equal(match.status,'PUBLISHED');assert.equal(match.subscriptionPlan.months,12);assert.ok(match.OR.length>0);
 assert.equal(q.where.OR[0].modelDefinitionId,null);assert.deepEqual(q.where.OR[0].powertrainType.in,['PURE_ELECTRIC','RANGE_EXTENDED']);
 assert.deepEqual(q.where.OR[1].modelDefinition.is.powertrainType.in,['PURE_ELECTRIC','RANGE_EXTENDED']);
 assert.deepEqual(q.select.listings.where,{status:{not:'REMOVED'},productVersion:{businessKind:'STANDARD_SUBSCRIPTION'}});
 assert.equal(q.select.modelDefinition.select.powertrainType,true);
});
test('invalid or stale electric scopes never widen to all subscriptions',async()=>{
 for(const q of [{shelf:''},{shelf:['ELECTRIC']},{shelf:'LUXURY'}, {shelf:'ELECTRIC',groupBy:'vehicle',months:'x'}, {shelf:'ELECTRIC',groupBy:'vehicle',monthlyFeeMin:'50',monthlyFeeMax:'45'}]){
  const {tx,reads}=fixture();await assert.rejects(()=>new GoodsService().list(tx,actor,q));assert.equal(reads.length,0);
 }
 const {tx,reads}=fixture();tx.adminUser.findUnique=async()=>({...actor,active:false});
 await assert.rejects(()=>new GoodsService().list(tx,actor,{shelf:'ELECTRIC',groupBy:'vehicle'}));assert.equal(reads.length,0);
});
