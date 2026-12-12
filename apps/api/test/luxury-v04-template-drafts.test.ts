import {missingDocuments} from './private-documents';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {segmentedTemplateDrafts,currentSegmentedTemplateDrafts} from '../src/luxury-maincar/template-drafts';
import {legalDocumentProductType} from '../src/operations/legal-document-product-type';

const read=(name:string)=>JSON.parse(readFileSync(resolve(process.cwd(),'../../docs/legal/drafts',name,'review-documents.json'),'utf8'));
test('current reviewed clauses produce an isolated contract and policy family with complete financial formulas',{skip:missingDocuments('v04')},()=>{
 const result=currentSegmentedTemplateDrafts(read('luxury-maincar-v04-20261203'));
 assert.deepEqual(result.documents.map(d=>d.type),['ELECTRONIC_LUXURY_MAINCAR_SEGMENTED_V2','usage-policy-luxury-maincar-monthly-v2','luxury-scene-policy-v2','ELECTRONIC_LUXURY_SEGMENTED_SCENE_V2']);
 for(const d of result.documents)assert.equal(legalDocumentProductType(d.type),'LUXURY_SUBSCRIPTION');
 const main=JSON.parse(result.documents[0].content);assert.equal(main.schema,'ELECTRONIC_LUXURY_MAINCAR_SEGMENTED_V2');
 assert.match(main.body,/30%/);assert.match(main.body,/七|7/);assert.match(main.body,/两个|两个月|2个|2个月/);
 assert.doesNotMatch(result.documents.map(d=>d.content).join('\n'),/旧模板|旧版|500元\/日补偿|1000元\/日补偿|连续72小时仍未恢复/);
 assert.match(result.documents[2].content,/1000元/,'customer late surcharge remains');
 assert.match(result.documents[2].content,/放假/);
});
test('the V0.3 builder retains its exact template types for reproducible historical bodies',{skip:missingDocuments('v03')},()=>{
 const result=segmentedTemplateDrafts(read('luxury-maincar-segmented-20261203'));
 assert.equal(result.documents[0].type,'ELECTRONIC_LUXURY_MAINCAR_SEGMENTED_V1');
 assert.equal(result.documents[3].type,'ELECTRONIC_LUXURY_SEGMENTED_SCENE_V1');
 assert.equal(result.sourceHash,'b14b61fa4ca9343e2d6a9f84f2736278c83b5a182dfbea4e230b9c4a3683e509');
});
