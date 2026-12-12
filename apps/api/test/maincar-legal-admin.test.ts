import test from 'node:test';
import assert from 'node:assert/strict';
import {AdminController} from '../src/operations/admin';
import {legalContentHash} from '../src/operations/legal-template';
import {parseSchedulingSource,schedulingType} from '../src/luxury-scenarios/scheduling-policy';

const maincar='ELECTRONIC_LUXURY_MAINCAR_V1';
const contract=JSON.stringify({schema:maincar,body:'合成审查正文，三方共同确认主驾订阅事实。',requiredSigners:['CUSTOMER','OWNER','PLATFORM']});
const quarterType='usage-policy-luxury-maincar-quarter-v1';
const quarter={schema:'LUXURY_MAINCAR_QUARTER_V1',earlyReturnAllowance:'FULL_QUARTER',body:'合成季度规则：{{quarterMonths}} 个服务月共 {{quarterAllowanceKm}} 公里，超额每公里 {{excessPriceYuan}} 元。'};
function fixture(){
 const rows:any[]=[],commands=new Map<string,any>(),actor={id:'operator',role:'OPERATIONS',active:true,authVersion:1};
 const tx:any={$queryRaw:async()=>[],$executeRaw:async()=>0,adminUser:{findUnique:async()=>actor},auditLog:{create:async({data}:any)=>data},legalDocument:{create:async({data}:any)=>{const row={id:'document-'+rows.length,status:'DRAFT',...data};rows.push(row);return row;},findUnique:async({where}:any)=>rows.find(row=>row.id===where.id),update:async({where,data}:any)=>Object.assign(rows.find(row=>row.id===where.id),data),updateMany:async({where,data}:any)=>{const selected=rows.filter(row=>row.type===where.type&&row.status===where.status);selected.forEach(row=>Object.assign(row,data));return{count:selected.length};}},archiveCommand:{findUnique:async({where}:any)=>commands.get(JSON.stringify(where.actorId_resourceId_action_key)),create:async({data}:any)=>{commands.set(JSON.stringify({actorId:data.actorId,resourceId:data.resourceId,action:data.action,key:data.key}),data);return data;}}};
 const controller=new AdminController({serial:async(fn:any)=>fn(tx)} as any),request={admin:actor};
 const create=(type:string,content:string)=>controller.create('legal-documents',{type,content,title:'合成审查文案',version:2},request);
 const activate=(document:any)=>controller.activateLegal(document.id,{confirmed:true,expectedVersion:document.version,expectedContentHash:legalContentHash(document),idempotencyKey:'activate-'+document.id},request);
 const patch=(id:string,body:unknown)=>controller.patch('legal-documents',id,body,request);
 const publish=(document:any)=>controller.publishLegal(document.id,{...request,body:{confirmed:true,expectedVersion:document.version,expectedContentHash:legalContentHash(document),idempotencyKey:'publish-'+document.id}});
 return{rows,create,activate,patch,publish,controller,request};
}
test('maincar contract and both policy documents can be drafted and require explicit content-pinned activation',async()=>{
 const f=fixture();
 for(const [type,content]of [[maincar,contract],[quarterType,JSON.stringify(quarter)],['luxury-scene-policy-v1','合成场景规则正文']]){
  const draft=await f.create(type,content);assert.equal(draft.status,'DRAFT');assert.equal(draft.confirmedAt,undefined);
  f.rows.push({id:'old-'+type,type,content:'历史原文',title:'旧版',version:1,status:'PUBLISHED'});
  const enabled=await f.activate(draft);assert.equal(enabled.status,'PUBLISHED');assert.equal(enabled.confirmedBy,'operator');assert.ok(enabled.publishedAt);
  assert.equal(f.rows.find(row=>row.id==='old-'+type).status,'RETIRED');
 }
});
test('maincar draft and activation reject missing three-party structure without retiring approved text',async()=>{
 for(const content of ['纯文字',JSON.stringify({schema:maincar,body:'合成正文',requiredSigners:['CUSTOMER','PLATFORM']}),JSON.stringify({schema:'ELECTRONIC_V31_SUBSCRIPTION',body:'合成正文',requiredSigners:['CUSTOMER','OWNER','PLATFORM']})]){
  const f=fixture();await assert.rejects(()=>f.create(maincar,content));assert.equal(f.rows.length,0);
  const old={id:'old',type:maincar,status:'PUBLISHED',content:contract,version:1,title:'已审定'},draft={id:'bad',type:maincar,status:'DRAFT',content,version:2,title:'错误结构'};
  f.rows.push(old,draft);await assert.rejects(()=>f.activate(draft));assert.equal(old.status,'PUBLISHED');assert.equal(draft.status,'DRAFT');
 }
});
test('maincar approved body cannot retain unknown placeholders',async()=>{
 const f=fixture(),draft=await f.create(maincar,JSON.stringify({...JSON.parse(contract),body:'正文 {{unknownSource}}'}));
 await assert.rejects(()=>f.activate(draft));assert.equal(draft.status,'DRAFT');
});
test('quarter activation requires explicit approved early-return handling and complete renderable amounts',async()=>{
 for(const content of ['普通文本',JSON.stringify({...quarter,earlyReturnAllowance:undefined}),JSON.stringify({...quarter,body:'固定说明'}),JSON.stringify({...quarter,body:quarter.body+' {{baseAllowanceKm}}'}),JSON.stringify({...quarter,body:quarter.body+' {{broken'})]){
  const f=fixture(),draft=await f.create(quarterType,content);
  await assert.rejects(()=>f.activate(draft));assert.equal(draft.status,'DRAFT');
 }
});
test('scene activation validates exactly the plain text printed in the customer contract',async()=>{
 for(const content of [JSON.stringify({body:'合成规则正文',extra:'{{未核对}}'}),JSON.stringify({body:'合成规则正文'}),'场景规则 {{unknown}}']){
  const f=fixture(),draft=await f.create('luxury-scene-policy-v1',content);
  await assert.rejects(()=>f.activate(draft));assert.equal(draft.status,'DRAFT');
 }
 const f=fixture(),draft=await f.create('luxury-scene-policy-v1','合成场景规则正文，费用以逐单冻结约定为准。');
 const enabled=await f.activate(draft);assert.equal(enabled.content,draft.content);assert.equal(enabled.status,'PUBLISHED');
});

test('scene scheduling requires an explicit offer scarcity map and consistent approved calendar',async()=>{
 const type='luxury-scene-scheduling-v1',valid={schema:'LUXURY_SCENE_SCHEDULING_V1',scarcityByOfferVersion:{'synthetic-offer':false},calendar:{fromDate:'2026-01-01',throughDate:'2026-12-31',workingDates:['2026-02-14'],closedDates:['2026-02-16']}};
 const f=fixture(),draft=await f.create(type,JSON.stringify(valid));
 assert.equal(draft.status,'DRAFT');assert.equal((await f.activate(draft)).status,'PUBLISHED');
 for(const content of [{...valid,scarcityByOfferVersion:{}},{...valid,calendar:{...valid.calendar,closedDates:['2026-02-14']}},{...valid,calendar:{...valid.calendar,throughDate:'2025-12-31'}}]){
  const bad=fixture();await assert.rejects(()=>bad.create(type,JSON.stringify(content)));
  const old={id:'old',type,status:'PUBLISHED',version:1,title:'合成原版',content:JSON.stringify(valid)},broken={id:'broken',type,status:'DRAFT',version:2,title:'合成无效稿',content:JSON.stringify(content)};
  bad.rows.push(old,broken);await assert.rejects(()=>bad.activate(broken));assert.equal(old.status,'PUBLISHED');
 }
});

const schedulingV2={schema:'LUXURY_SCENE_SCHEDULING_V2',scarcityByOfferVersion:{},calendar:{fromDate:'2026-01-01',throughDate:'2026-12-31',workingDates:['2026-02-14'],closedDates:['2026-02-16'],holidayDates:['2026-02-16'],holidaySource:{title:'合成国务院放假通知',url:'https://www.gov.cn/zhengce/content/synthetic.htm'}}};
const errorCode=(code:string)=>(error:any)=>error.getResponse?.().error?.code===code;
test('V2 calendar without offer scope saves as draft but cannot activate or be consumed until scope is added',async()=>{
 const f=fixture(),draft=await f.create(schedulingType,JSON.stringify(schedulingV2));
 assert.equal(draft.status,'DRAFT');assert.equal(draft.confirmedBy,undefined);assert.equal(draft.confirmedAt,undefined);assert.equal(draft.publishedAt,undefined);
 const old={id:'old-calendar',type:schedulingType,status:'PUBLISHED',version:1,title:'合成原版',content:JSON.stringify({...schedulingV2,scarcityByOfferVersion:{'old-offer':false}})};
 f.rows.push(old);
 await assert.rejects(()=>f.activate(draft),errorCode('SCENE_SCHEDULING_SOURCE'));
 await assert.rejects(()=>f.publish(draft),errorCode('SCENE_SCHEDULING_SOURCE'));
 assert.equal(old.status,'PUBLISHED');assert.equal(f.rows[0].status,'DRAFT');
 assert.throws(()=>parseSchedulingSource(draft,'draft-offer'),errorCode('SCENE_SCHEDULING_SOURCE'));
 const forged={...draft,status:'PUBLISHED',confirmedBy:'reviewer',confirmedAt:new Date(1),publishedAt:new Date(2)};
 assert.throws(()=>parseSchedulingSource(forged,'draft-offer'),errorCode('SCENE_SCHEDULING_SOURCE'));
 assert.throws(()=>parseSchedulingSource({...forged,status:'RETIRED'},'draft-offer',undefined,true),errorCode('SCENE_SCHEDULING_SOURCE'));
 const scoped=await f.patch(draft.id,{content:JSON.stringify({...schedulingV2,scarcityByOfferVersion:{'draft-offer':false,'scarce-offer':true}})});
 const enabled=await f.activate(scoped);
 assert.equal(enabled.status,'PUBLISHED');assert.equal(old.status,'RETIRED');
 assert.equal(parseSchedulingSource(enabled,'draft-offer').scarce,false);
 assert.equal(parseSchedulingSource(enabled,'scarce-offer').scarce,true);
 assert.deepEqual(parseSchedulingSource(enabled,'draft-offer').holidayCalendar?.holidayDates,schedulingV2.calendar.holidayDates);
 assert.throws(()=>parseSchedulingSource(enabled,'unscoped-offer'),errorCode('SCENE_SCHEDULING_SOURCE'));
 await assert.rejects(()=>f.patch(enabled.id,{content:JSON.stringify(schedulingV2)}));
 assert.equal(f.rows[0].content,enabled.content);assert.equal(f.rows[0].status,'PUBLISHED');
});

test('V2 draft scope can be cleared and edited while direct publication status writes remain rejected',async()=>{
 const f=fixture(),draft=await f.create(schedulingType,JSON.stringify({...schedulingV2,scarcityByOfferVersion:{'draft-offer':false}}));
 const cleared=await f.patch(draft.id,{content:JSON.stringify(schedulingV2)});
 assert.equal(cleared.status,'DRAFT');assert.deepEqual(JSON.parse(cleared.content).scarcityByOfferVersion,{});
 const renamed=await f.patch(draft.id,{title:'合成待关联日历'});assert.equal(renamed.title,'合成待关联日历');
 const body={type:schedulingType,version:3,title:'合成日历',content:JSON.stringify(schedulingV2),status:'PUBLISHED'};
 await assert.rejects(()=>f.controller.create('legal-documents',body,f.request));
 await assert.rejects(()=>f.patch(draft.id,{status:'PUBLISHED'}));
 assert.equal(f.rows.length,1);assert.equal(f.rows[0].status,'DRAFT');
});

test('empty V2 drafts still reject invalid dates, source and scope; existing valid draft stays unchanged',async()=>{
 const invalid=[
  {...schedulingV2,calendar:{...schedulingV2.calendar,fromDate:'2026-02-30'}},
  {...schedulingV2,calendar:{...schedulingV2.calendar,throughDate:'2025-12-31'}},
  {...schedulingV2,calendar:{...schedulingV2.calendar,workingDates:['2026-02-14','2026-02-14']}},
  {...schedulingV2,calendar:{...schedulingV2.calendar,closedDates:['2026-02-14']}},
  {...schedulingV2,calendar:{...schedulingV2.calendar,holidayDates:['2027-01-01']}},
  {...schedulingV2,calendar:{...schedulingV2.calendar,holidaySource:{...schedulingV2.calendar.holidaySource,url:'https://example.com/holiday'}}},
  {...schedulingV2,scarcityByOfferVersion:{'':false}},
  {...schedulingV2,scarcityByOfferVersion:{'draft-offer':'false'}}
 ];
 for(const content of invalid){
  const f=fixture();await assert.rejects(()=>f.create(schedulingType,JSON.stringify(content)));assert.equal(f.rows.length,0);
  const draft=await f.create(schedulingType,JSON.stringify({...schedulingV2,scarcityByOfferVersion:{'draft-offer':false}})),previous=draft.content;
  await assert.rejects(()=>f.patch(draft.id,{content:JSON.stringify(content)}));assert.equal(f.rows[0].content,previous);
 }
});

test('EV usage policy draft and activation validation remain unchanged',async()=>{
 const f=fixture(),invalid=await f.create('usage-policy-v2','合成待核对用车规则');
 await assert.rejects(()=>f.activate(invalid),errorCode('LEGAL_PLACEHOLDERS'));assert.equal(f.rows[0].status,'DRAFT');
 const draft=await f.patch(invalid.id,{content:'每月 {{baseAllowanceKm}} 公里，超额每公里 {{excessPriceYuan}} 元。'});
 assert.equal((await f.activate(draft)).status,'PUBLISHED');
});

test('scene agreement drafting preserves both vehicle owner roles and rejects incomplete parties',async()=>{
 const type='ELECTRONIC_LUXURY_SCENE_V1',valid={schema:'ELECTRONIC_LUXURY_SCENE_V1',body:'合成场景往返约定，角色以实际出租方身份核对。',requiredSigners:['CUSTOMER','MAIN_OWNER','SCENE_OWNER','PLATFORM']};
 const f=fixture(),draft=await f.create(type,JSON.stringify(valid));assert.equal(draft.status,'DRAFT');
 assert.equal((await f.activate(draft)).status,'PUBLISHED');
 const bad=fixture();await assert.rejects(()=>bad.create(type,JSON.stringify({...valid,requiredSigners:['CUSTOMER','OWNER','PLATFORM']})));
 const broken={id:'broken',type,version:1,title:'合成缺项',status:'DRAFT',content:JSON.stringify({...valid,requiredSigners:['CUSTOMER','PLATFORM']})};
 bad.rows.push(broken);await assert.rejects(()=>bad.activate(broken));assert.equal(broken.status,'DRAFT');
});
