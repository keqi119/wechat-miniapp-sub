import test from 'node:test';
import assert from 'node:assert/strict';
import * as model from './luxury-product-workbench-model.ts';

test('rule readiness uses reviewed publication facts and preserves a pending draft beside the active version',()=>{
 const active={id:'active',type:'luxury-scene-policy-v2',title:'已启用场景规则',version:2,status:'PUBLISHED',confirmedBy:'reviewer',confirmedAt:'2026-12-01',content:'换用服务费按本版确认单核定。'};
 const draft={...active,id:'draft',version:3,status:'DRAFT',confirmedBy:null,confirmedAt:null,content:'未批准草稿条款'};
 const state=model.workbenchRuleState(active.type,[active,draft]);
 assert.equal(state.state,'READY');assert.equal(state.active?.id,'active');assert.equal(state.latest?.id,'draft');assert.deepEqual(state.facts,['换用服务费按本版确认单核定。']);assert.match(state.href!,/record=active/);
 assert.equal(model.workbenchRuleState(active.type,[{...active,confirmedBy:null}]).state,'UNCONFIRMED');
 assert.equal(model.workbenchRuleState(active.type,[]).state,'MISSING');assert.equal(model.workbenchRuleState(active.type,undefined).state,'UNKNOWN');
 assert.equal(model.workbenchRuleState(active.type,[active,{...active,id:'conflict',version:4}]).state,'CONFLICT');
});

test('calendar summaries show saved coverage and dates for both calendar formats',()=>{
 const calendar={id:'calendar',type:'luxury-scene-scheduling-v1',title:'日历',version:1,status:'PUBLISHED',confirmedBy:'reviewer',confirmedAt:'2026-12-01',content:JSON.stringify({schema:'LUXURY_SCENE_SCHEDULING_V2',calendar:{fromDate:'2027-01-01',throughDate:'2027-12-31',holidayDates:['2027-01-01'],workingDates:[],closedDates:[]},scarcityByOfferVersion:{a:false,b:true}})};
 const state=model.workbenchRuleState(calendar.type,[calendar]);
 assert.deepEqual(state.facts,['覆盖 2027-01-01 至 2027-12-31','放假 1 天 · 补班 0 天 · 工作日休息 0 天']);
 const global={...calendar,content:JSON.stringify({schema:'LUXURY_SCENE_SCHEDULING_V3',calendar:JSON.parse(calendar.content).calendar})};
 assert.deepEqual(model.workbenchRuleState(calendar.type,[global]).facts,state.facts);
 assert.deepEqual(model.workbenchRuleState(calendar.type,[{...calendar,content:undefined}]).facts,[]);
});

test('plain rule summaries select saved pricing and mileage clauses instead of headings or unresolved template placeholders',()=>{
 const base={id:'rule',title:'现行规则',version:1,status:'PUBLISHED',confirmedBy:'reviewer',confirmedAt:'2026-12-01'};
 const scene=model.workbenchRuleState('luxury-scene-policy-v2',[{...base,type:'luxury-scene-policy-v2',content:'场景协议\n一、合同关系\n三方按已确认资料签署。\n二、收费\n升级日费按当前确认差价核定。\n一次换用服务费680元。外环外运输按核定距离计费。'}]);
 assert.ok(scene.facts.some(line=>line.includes('680元')));assert.ok(scene.facts.every(line=>!['场景协议','一、合同关系','二、收费'].includes(line)));
 const monthly=model.workbenchRuleState('usage-policy-luxury-maincar-monthly-v2',[{...base,type:'usage-policy-luxury-maincar-monthly-v2',content:JSON.stringify({body:'本单包含 {{baseAllowanceKm}} 公里。\n月度里程规则\n一、额度\n每服务月包含里程由所选产品核定。\n普通车型超公里单价18元/公里。\n当月未用里程不结转。'})}]);
 assert.equal(monthly.facts.length,3);assert.ok(monthly.facts.some(line=>line.includes('18元')));assert.ok(monthly.facts.every(line=>!line.includes('{{')));
});

test('source overview counts actual luxury products once and never imports electric or unknown business kinds',()=>{
 const source={productId:'luxury',id:'v1',version:1,name:'豪车来源',businessKind:'LUXURY_MAINCAR',status:'PUBLISHED',publishedBy:'reviewer',publishedAt:'2026-12-01'};
 assert.deepEqual(model.workbenchSourceState(undefined),{known:false,total:null,published:null,currentPublished:null,legacyPublished:null,drafts:null,latest:[]});
 const state=model.workbenchSourceState([source,{...source,id:'v2',version:2,status:'DRAFT'},{...source,productId:'ev',businessKind:'STANDARD_SUBSCRIPTION'},{...source,productId:'unknown',businessKind:null}]);
 assert.equal(state.total,1);assert.equal(state.published,1);assert.equal(state.drafts,1);assert.equal(state.latest[0].id,'v2');
 assert.equal(model.workbenchSourceState([{...source,publishedBy:null}]).published,0);
});

test('published continuous sources remain a next step until a reviewed segmented version exists',()=>{
 const continuous={productId:'luxury',id:'v1',version:1,businessKind:'LUXURY_MAINCAR',configurationVersion:1,status:'PUBLISHED',publishedBy:'reviewer',publishedAt:'2026-12-01'};
 const segmented={...continuous,id:'v2',version:2,configurationVersion:3,status:'DRAFT'};
 const pending=model.workbenchSourceState([continuous,segmented]);
 assert.equal(pending.published,1);assert.equal(pending.currentPublished,0);assert.equal(pending.legacyPublished,1);
 const ready=model.workbenchSourceState([continuous,{...segmented,status:'PUBLISHED'}]);
 assert.equal(ready.currentPublished,1);assert.equal(ready.legacyPublished,0);
 assert.equal(model.workbenchSourceState([{...segmented,status:'PUBLISHED',publishedBy:null}]).currentPublished,0);
});

test('product progress keeps live and draft versions separate and uses only the matching scene admission',()=>{
 const live={productId:'p',id:'source1',version:1,businessKind:'LUXURY_MAINCAR',configurationVersion:3,status:'PUBLISHED',publishedBy:'reviewer',publishedAt:'2026-12-01'};
 const draft={...live,id:'source2',version:2,status:'DRAFT'};
 const old={id:'old',offerId:'family',version:1,productVersionId:live.id,status:'PUBLISHED',canApply:true};
 const current={...old,id:'current',version:2,canApply:false};
 const pending={...current,id:'pending',version:3,productVersionId:draft.id,status:'DRAFT'};
 const foreign={...pending,id:'foreign',offerId:'different-family',productVersionId:'different-product'};
 const scenes=[{id:'old',availableActions:['REQUEST_SCENE']},{id:'current',availableActions:[]}];
 const progress=model.workbenchProductProgress([live,draft],[foreign,old,current,pending],scenes);
 assert.equal(progress[0].latest.id,draft.id);
 assert.deepEqual(progress[0].drafts.map(row=>row.id),['pending']);
 assert.deepEqual(progress[0].published.map(row=>row.id),['current']);
 assert.equal(progress[0].mainCar,'UNAVAILABLE');
 assert.equal(progress[0].scene,'UNAVAILABLE');
 assert.equal(model.workbenchProductProgress([live],undefined,undefined)[0].mainCar,'UNKNOWN');
 assert.equal(model.workbenchProductProgress([live],[old],undefined)[0].scene,'UNKNOWN');
});
