import {missingDocuments} from './private-documents';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {registerBlindBoxR4Drafts} from '../src/luxury-blindbox/r4-registration';

test('imports exact approved sources as independent drafts and reuses them on retry',{skip:missingDocuments('blindbox')},async()=>{
 const records:any[]=[];
 const tx:any={adminUser:{findUnique:async()=>({id:'staff',role:'ADMIN',active:true})},$executeRaw:async()=>1,
  archiveCommand:{findUnique:async()=>null,create:async()=>({})},auditLog:{create:async()=>({})},
  legalDocument:{findMany:async({where}:any)=>records.filter(row=>row.type===where.type).reverse(),create:async({data}:any)=>{
   const row={...data,id:'source-'+records.length};records.push(row);return row;
  }}};
 records.push({id:'existing',type:'ELECTRONIC_LUXURY_BLIND_BOX_SUBSCRIPTION_V1',status:'PUBLISHED',version:5,title:'历史合同',content:'历史已签正文'});
 const register=(key:string)=>registerBlindBoxR4Drafts(tx,{id:'staff',role:'ADMIN'},{idempotencyKey:key});
 const first=await register('register-r4-1');
 await register('register-r4-2');
 assert.equal(records.length,9);
 assert.equal(records[0].status,'PUBLISHED');
 assert.equal(first.items.length,8);
 assert.equal(records[1].version,6);
 assert.ok(records.slice(1).every(row=>row.status==='DRAFT'));
 assert.equal(records[1].title,'宁达豪车随机抽卡订阅合同（三方）');
});
