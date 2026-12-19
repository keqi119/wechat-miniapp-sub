import {missingDocuments} from './private-documents';
import {registerMainCarOrderNotice} from '../src/luxury-maincar/application-notices';
import {approvedOrderNotice} from '../src/luxury-maincar/order-notice';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {registerMainCarR4Drafts,registerMainCarR7Drafts,registerMainCarR8Drafts} from '../src/luxury-maincar/r4-registration';
import {mainCarR4Documents,mainCarR7Documents,mainCarR8Documents,readR4Bundle,readMainCarBundle,renderR4Terms,reviewedPolicyRelease} from '../src/luxury-maincar/r4-documents';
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
   findMany:async({where}:any)=>records.filter(r=>(where.id?where.id.in.includes(r.id):where.type.in?.includes(r.type)||r.type===where.type)&&(!where.status||where.status===r.status)).reverse(),
   create:async({data}:any)=>{const row={...data,id:'doc-'+records.length};records.push(row);return row;},
   updateMany:async({where,data}:any)=>records.filter(r=>r.type===where.type&&r.status===where.status).forEach(r=>Object.assign(r,data)),
   update:async({where,data}:any)=>Object.assign(records.find(r=>r.id===where.id),data)
  }};
 const register=(key:string)=>registerMainCarR4Drafts(tx,actor,{idempotencyKey:key});
 const publish=(d:any)=>activateLegalTemplate(tx,d.id,{expectedVersion:d.version,expectedContentHash:legalContentHash(d),confirmed:true,idempotencyKey:'publish-'+d.id},actor);
 return {tx,records,register,publish,actor};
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

test('R7 登记独立草稿，六份同版核定才可引用，旧单仍能按 R4 原始摘要履行',{skip:missingDocuments('maincar','maincarR7')},async()=>{
 const {records,actor,register,tx,publish}=harness();
 await register('old-contract-01');
 for(const row of records)await publish(row);
 const frozen=await readR4Bundle(tx);
 const seed=(idempotencyKey:string)=>registerMainCarR7Drafts(tx,actor,{idempotencyKey});
 await assert.rejects(readMainCarBundle(tx,'R7'));
 const {items}=await seed('monthly-main-01');
 assert.equal(items.length,6);
 assert.ok(items.every(i=>i.status==='DRAFT'&&i.version===2));
 await seed('monthly-main-02');
 assert.equal(records.length,12);
 assert.deepEqual(await readR4Bundle(tx),frozen);
 const current=records.slice(6);
 const [main,scene,mileage,rules]=current;
 assert.equal(reviewedPolicyRelease(mileage,rules),'R7');
 assert.equal(reviewedPolicyRelease(records[2],records[3]),'R4');
 assert.throws(()=>reviewedPolicyRelease(mileage,records[3]));
 assert.throws(()=>reviewedPolicyRelease(records[2],rules));
 for(const row of current.slice(0,5))await publish(row);
 await assert.rejects(readMainCarBundle(tx,'R7'));
 await publish(current[5]);
 const latest=await readMainCarBundle(tx,'R7');
 assert.equal(latest.M06.id,items[5].id);
 assert.deepEqual(await readR4Bundle(tx,frozen),frozen);
 await assert.rejects(readMainCarBundle(tx,'R7',frozen));
 await assert.rejects(readR4Bundle(tx,latest));
 assert.match(mainCarBody(main),/首次启用主驾/);
 assert.match(mainCarMonthlyBody(mileage.content),/\{\{baseAllowanceKm\}\}/);
 const body=renderR4Terms(main,mainCarBody(main),'N-702',7799800);
 assert.match(body,/77998\.00元/);
 assert.match(body,/申请当日/);
 assert.match(body,/3个工作日/);
 assert.match(body,/7个自然日/);
 assert.match(body,/逐月预付/);
 assert.match(body,/首次实际交付/);
 assert.doesNotMatch(body,/【金额】/);
 assert.notEqual(scene.content,mainCarR4Documents.M02.content);
 assert.equal(scene.content,mainCarR7Documents.M02.content);
 const d={...current[5],id:'tampered',status:'DRAFT',version:3,content:current[5].content+'改动'};
 records.push(d);
 await assert.rejects(publish(d));
});

test('直订须知只登记一条，保留 R7 须知和信用声明，正文和单独授权分别核对',{skip:missingDocuments('orderNotice')},async()=>{
 const {tx,records,actor}=harness();
 const old={id:'application',type:'luxury-application',version:1,status:'PUBLISHED',confirmedAt:new Date(),title:'旧版',content:'旧须知'};
 const credit={id:'credit',type:'luxury-credit',version:1,status:'PUBLISHED',content:'独立授权'};
 records.push(old,credit);
 const first=await registerMainCarOrderNotice(tx,actor,{idempotencyKey:'notice-register-8'});
 assert.equal(first.items.length,1);
 const notice=records[2];
 assert.equal(notice.status,'DRAFT');assert.equal(notice.type,old.type);
 assert.equal(notice.version,2);assert.equal(notice.title,'宁达汽车豪车订阅下单须知');
 assert.equal(approvedOrderNotice(notice),true);assert.equal(approvedOrderNotice(old),false);
 assert.equal(approvedOrderNotice({...notice,title:old.title}),false);
 assert.equal(approvedOrderNotice({...notice,content:notice.content+'变动'}),false);
 assert.equal(approvedOrderNotice({...notice,type:credit.type}),false);
 assert.equal((await registerMainCarOrderNotice(tx,actor,{idempotencyKey:'notice-register-again'})).items[0].id,notice.id);
 assert.equal(records.length,3);assert.equal(old.status,'PUBLISHED');assert.equal(credit.status,'PUBLISHED');
});

test('直订依据主合同确定 R8，共用的三份原文不重复登记，混版不能签，R7 冻结引用保持原状',{skip:missingDocuments('maincar','maincarR7','maincarR8')},async()=>{
 const {tx,records,actor,publish}=harness();
 const unpack=(r:any)=>r.items.map((i:any)=>records.find(d=>d.id===i.id));
 const before=unpack(await registerMainCarR7Drafts(tx,actor,{idempotencyKey:'legacy-set-v7'}));
 for(const doc of before)await publish(doc);
 const frozen=await readMainCarBundle(tx,'R7');
 const candidate=unpack(await registerMainCarR8Drafts(tx,actor,{idempotencyKey:'direct-set-v8'}));
 assert.deepEqual(candidate.map((d:any,i:number)=>d.id===before[i].id),[false,true,true,true,false,false]);
 const [main,scene,mileage,swap,segment,confirmation]=candidate;
 assert.equal(reviewedPolicyRelease(mileage,swap,main),'R8');
 assert.equal(reviewedPolicyRelease(mileage,swap,before[0]),'R7');
 assert.equal(reviewedPolicyRelease(mileage,swap,'R7'),'R7');
 assert.equal(reviewedPolicyRelease(mileage,swap,'R8'),'R8');
 assert.throws(()=>reviewedPolicyRelease(mileage,swap,{...main,content:main.content+'变动'}));
 assert.throws(()=>reviewedPolicyRelease(mileage,mainCarR4Documents.M04,main));
 assert.throws(()=>reviewedPolicyRelease(mainCarR4Documents.M03,swap,'R8'));
 assert.equal(records.length,9);
 await assert.rejects(readMainCarBundle(tx,'R8'));
 await publish(main);
 await assert.rejects(readMainCarBundle(tx,'R8'));
 await assert.rejects(readMainCarBundle(tx,'R7'));
 assert.deepEqual(await readMainCarBundle(tx,'R7',frozen),frozen);
 await publish(segment);await publish(confirmation);
 const direct=await readMainCarBundle(tx,'R8');
 assert.equal(direct.M01.id,main.id);assert.equal(direct.M02.id,scene.id);
 assert.equal(direct.M06.id,confirmation.id);
 await assert.rejects(readMainCarBundle(tx,'R8',frozen));
 await assert.rejects(readMainCarBundle(tx,'R7',direct));
 assert.deepEqual(await readMainCarBundle(tx,'R7',frozen),frozen);
 assert.equal(mainCarR8Documents.M03.content,mainCarR7Documents.M03.content);
 const rendered=renderR4Terms(main,mainCarBody(main),'TEST-800',7799800);
 assert.match(rendered,/预留/);assert.match(rendered,/77998\.00/);assert.doesNotMatch(rendered,/【金额】/);
 const altered={...main,id:'tampered-new',status:'DRAFT',version:3,content:main.content+' '};records.push(altered);
 await assert.rejects(publish(altered));
});
