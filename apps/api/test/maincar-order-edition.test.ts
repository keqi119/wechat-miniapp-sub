import {test} from 'node:test';
import assert from 'node:assert/strict';
import {hash} from '../src/common/data';
import {checkoutReadiness,orderDocuments} from '../src/maincar-orders/settings';
import {hasMainCarBundle} from '../src/luxury-maincar/document-edition';

test('new direct checkout requires the explicit order edition, not a legacy policy pair',()=>{
 const snapshot={documentRelease:'R7',scenePolicy:{pricingRule:'daily'}};
 assert.deepEqual(checkoutReadiness(snapshot,true,true).blockers.map(b=>b.code),['MAINCAR_ORDER_PRODUCT']);
 assert.ok(hasMainCarBundle('R8'));assert.ok(hasMainCarBundle('R7'));
 assert.equal(hasMainCarBundle('R9'),false);
 assert.equal(checkoutReadiness({...snapshot,documentRelease:'R8'},true,true).ready,true);
 assert.equal(checkoutReadiness({...snapshot,documentRelease:'R8'},false,true).ready,false);
 assert.equal(checkoutReadiness({...snapshot,documentRelease:'R8'},true,false).ready,false);
});

test('two matching keywords and even a matching settings hash cannot approve a substitute notice',async()=>{
 const bad={title:'宁达汽车豪车订阅下单须知',type:'luxury-application',id:'local',version:2,
   status:'PUBLISHED',confirmedBy:'ops',confirmedAt:new Date(),publishedAt:new Date(),content:'提交订单不预留车辆。'};
 const fake:any={legalDocument:{findMany:async({where}:any)=>[where.type===bad.type?bad:{id:'credit'}]},
  mainCarOrderSettings:{findUnique:async()=>({noticeId:bad.id,noticeHash:hash(bad.content),revision:1})}};
 const r=await orderDocuments(fake);
 assert.equal(r.compatible,false);assert.equal(r.ready,false);
});

test('repeated or unconfirmed credit notice cannot satisfy the independent credit gate',async()=>{
 const bad={id:'invalid',version:2,status:'PUBLISHED',confirmedBy:'ops',confirmedAt:new Date(),publishedAt:new Date()};
 const fake:any={legalDocument:{findMany:async()=>[bad,{...bad,id:'duplicate'}],findFirst:async()=>bad},
  mainCarOrderSettings:{findUnique:async()=>null}};
 const r=await orderDocuments(fake);
 assert.equal(r.credit,null);assert.equal(r.notice,null);assert.equal(r.ready,false);
 fake.legalDocument.findMany=async()=>[{...bad,confirmedAt:null}];
 assert.equal((await orderDocuments(fake)).credit,null);
});
