import test from 'node:test';
import assert from 'node:assert/strict';
import {hash} from '../src/common/data';
import {readSceneTemplate,sceneTemplateType,segmentedSceneTemplateType,validateSceneTemplateContent} from '../src/luxury-scenarios/scene-template';
import {sceneBody} from '../src/luxury-scenarios/fulfillment-template';

const doc=(type:string,body:string)=>({id:type,type,version:1,status:'PUBLISHED',confirmedBy:'reviewer',confirmedAt:new Date(0),publishedAt:new Date(1),content:JSON.stringify({schema:type,body,requiredSigners:['CUSTOMER','MAIN_OWNER','SCENE_OWNER','PLATFORM']})});
test('continuous and annual-segment scenes select different published contract families',async()=>{
 const old=doc(sceneTemplateType,'连续季度正文'),seg=doc('ELECTRONIC_LUXURY_SEGMENTED_SCENE_V1','年度分段正文'),tx={legalDocument:{findMany:async({where}:any)=>[old,seg].filter(d=>d.type===where.type)}};
 assert.equal((await readSceneTemplate(tx)).body,'连续季度正文');
 assert.equal((await readSceneTemplate(tx,{schema:'LUXURY_MAINCAR_SEGMENTED_V1'})).body,'年度分段正文');
 assert.equal(segmentedSceneTemplateType,seg.type);
 await assert.rejects(readSceneTemplate({legalDocument:{findMany:async()=>[old]}},{schema:'LUXURY_MAINCAR_SEGMENTED_V1'}));
 assert.throws(()=>validateSceneTemplateContent(old.content,seg.type));
});
test('frozen historical scene contracts keep old rendering while segmented references reject crossed bodies',()=>{
 const old=doc(sceneTemplateType,'连续季度正文'),seg=doc('ELECTRONIC_LUXURY_SEGMENTED_SCENE_V1','年度分段正文');
 const ref=(d:any)=>({documentId:d.id,version:d.version,contentHash:hash(d.content),mainOwnerId:'same',sceneOwnerId:'same'});
 assert.equal(sceneBody(old,'VEHICLE_SWAP',ref(old)),'连续季度正文');
 assert.equal(sceneBody(seg,'VEHICLE_SWAP',{...ref(seg),schema:seg.type}),'年度分段正文');
 assert.throws(()=>sceneBody(seg,'VEHICLE_SWAP',ref(seg)));
 assert.throws(()=>sceneBody(old,'VEHICLE_SWAP',{...ref(old),schema:seg.type}));
});
test('the approved daily rental policy uses a separate signing family from existing V2 orders',async()=>{
 const previous=doc('ELECTRONIC_LUXURY_SEGMENTED_SCENE_V2','旧场景升级费'),next=doc('ELECTRONIC_LUXURY_SEGMENTED_SCENE_V3','新日价抵扣');
 const tx={legalDocument:{findMany:async({where}:any)=>[previous,next].filter(d=>d.type===where.type)}};
 const order={schema:'LUXURY_MAINCAR_SEGMENTED_V1',segmentedPolicy:{commercialRevision:'LUXURY_MAINCAR_COMMERCIAL_V2'}};
 assert.equal((await readSceneTemplate(tx,order)).body,'旧场景升级费');
 assert.equal((await readSceneTemplate(tx,{...order,scenePolicy:{pricingRule:'SCENE_DAILY_RENT_V1'}})).body,'新日价抵扣');
});
