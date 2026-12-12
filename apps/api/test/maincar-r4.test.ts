import {missingDocuments} from './private-documents';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {registerMainCarR4Drafts} from '../src/luxury-maincar/r4-registration';
import {mainCarR4Documents,readR4Bundle,renderR4Terms} from '../src/luxury-maincar/r4-documents';
import {activateLegalTemplate,legalContentHash} from '../src/operations/legal-template';
import {mainCarBody} from '../src/luxury-maincar/contracts';
import {mainCarMonthlyBody} from '../src/usage/policy';
import {legalDocumentProductType} from '../src/operations/legal-document-product-type';

import {readSceneTemplate} from '../src/luxury-scenarios/scene-template';
import {fillR4Form} from '../src/luxury-maincar/r4-form';
test('R4 交易确认表严格按核定栏位逐项填入，缺项、重复或保留占位符均拒绝',()=>{
 const line='核验 ｜ 车型：【】；保险：【无/列明】';
 const fields={'核验':['Urus','附件 $1']};
 assert.equal(fillR4Form(line,fields),'核验 ｜ 车型：Urus；保险：附件 $1');
 for(const invalid of [{},{'核验':['1']},{'核验':['1','【】']},{'核验':['1',' ']},{...fields,extra:['1']}]){
  assert.throws(()=>fillR4Form(line,invalid as any));
 }
 assert.throws(()=>fillR4Form(line+'\n'+line,fields));
});
import {hash} from '../src/common/data';
test('R4 场景按原签约快照取回同版已停用正文，篡改哈希拒绝',{skip:missingDocuments('maincar')},async()=>{
 const doc={...mainCarR4Documents.M02,id:'M-02',version:2,status:'RETIRED',confirmedBy:'staff',confirmedAt:new Date(),publishedAt:new Date()};
 const tx={legalDocument:{findMany:async({where}:any)=>where.id===doc.id?[doc]:[]}};
 const source={commercialRevision:'LUXURY_MAINCAR_COMMERCIAL_V2',scenePolicy:{pricingRule:'SCENE_DAILY_RENT_V1'},schema:'LUXURY_MAINCAR_SEGMENTED_V1',documentRelease:'R4'};
 const ref={id:doc.id,version:2,contentHash:hash(doc.content)};
 assert.equal((await readSceneTemplate(tx,source,ref)).documentId,ref.id);
 await assert.rejects(readSceneTemplate(tx,source,{...ref,contentHash:'X'}));
});
function harness(){
 const records:any[]=[];
 const actor={id:'staff',role:'ADMIN' as const};
 const tx:any={adminUser:{findUnique:async()=>({...actor,active:true})},$executeRaw:async()=>1,$queryRaw:async()=>[],
  archiveCommand:{findUnique:async()=>null,create:async()=>({})},auditLog:{create:async()=>({})},
  legalDocument:{
   findUnique:async({where}:any)=>records.find(r=>r.id===where.id),
   findMany:async({where}:any)=>records.filter(r=>(where.type.in?.includes(r.type)||r.type===where.type)&&(!where.status||where.status===r.status)).reverse(),
   create:async({data}:any)=>{const row={...data,id:'doc-'+records.length};records.push(row);return row;},
   updateMany:async({where,data}:any)=>records.filter(r=>r.type===where.type&&r.status===where.status).forEach(r=>Object.assign(r,data)),
   update:async({where,data}:any)=>Object.assign(records.find(r=>r.id===where.id),data)
  }};
 const register=(key:string)=>registerMainCarR4Drafts(tx,actor,{idempotencyKey:key});
 const publish=(d:any)=>activateLegalTemplate(tx,d.id,{expectedVersion:d.version,expectedContentHash:legalContentHash(d),confirmed:true,idempotencyKey:'publish-'+d.id},actor);
 return {tx,records,register,publish};
}
test('R4 主驾：只登记六份受控草稿，重试复用，不停用旧商品文书',{skip:missingDocuments('maincar')},async()=>{
 const {records,register,tx,publish}=harness();
 const old={id:'old',type:'usage-policy-luxury-maincar-monthly-v2',version:1,status:'PUBLISHED'};
 records.push(old);
 await assert.rejects(register('bad'));
 const result=await register('register-m-1');
 await register('register-m-2');
 assert.equal(records.length,7);
 assert.deepEqual(result.items.map(d=>d.code),['M01','M02','M03','M04','M05','M06']);
 assert.ok(records.slice(1).every(d=>d.status==='DRAFT'&&legalDocumentProductType(d.type)==='LUXURY_SUBSCRIPTION'));
 await assert.rejects(readR4Bundle(tx),(e:any)=>e.getResponse().error.code==='MAINCAR_R4_REQUIRED');
 for(const d of records.slice(1))await publish(d);
 assert.equal(old.status,'PUBLISHED');
 const bundle=await readR4Bundle(tx);
 assert.equal(bundle.M06.id,records[6].id);
 assert.match(mainCarMonthlyBody(records[3].content),/\{\{baseAllowanceKm\}\}/);
 assert.match(mainCarBody(records[1]),/180/);
 records[6].content+='篡改';
 await assert.rejects(readR4Bundle(tx),(e:any)=>e.getResponse().error.code==='MAINCAR_R4_CHANGED');
});
test('R4 主驾：草稿被改动后拒绝按原文启用，重新登记追加版本',{skip:missingDocuments('maincar')},async()=>{
 const {records,register,publish}=harness();
 await register('register-new-1');
 records[4].content+='改动';
 await assert.rejects(publish(records[4]),(e:any)=>e.getResponse().error.code==='MAINCAR_R4_CHANGED');
 const revised=await register('register-new-2');
 assert.equal(revised.items[4].version,2);
 assert.equal(records.length,7);
});
test('R4 主驾合同用锁定金额和真实编号，拒绝未填金额；旧文本保持原样',{skip:missingDocuments('maincar')},()=>{
 const main=mainCarR4Documents.M01;
 const body=JSON.parse(main.content).body;
 const result=renderR4Terms(main,body,'M-123',8199800);
 assert.match(result,/81998\.00元/);
 assert.match(result,/M-123/);
 assert.doesNotMatch(result,/【金额】/);
 assert.throws(()=>renderR4Terms(main,body,'M-123',0));
 assert.equal(renderR4Terms({...main,content:'旧版'},'历史【金额】','M-123',0),'历史【金额】');
});
