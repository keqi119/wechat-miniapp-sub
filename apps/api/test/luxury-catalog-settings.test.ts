import test from 'node:test';
import assert from 'node:assert/strict';
import {catalogHeads,arrangeCatalog,requireListedPackage} from '../src/luxury-maincar/catalog-settings';

test('按稳定产品去重，先选每个商品最新发布版本，再应用人工设置，下架不回退',()=>{
 const rows=[
  {id:'new',offerId:'base',version:3,productVersion:{productId:'gt'}},
  {id:'earlier',offerId:'other',version:1,productVersion:{productId:'gt'}},
  {id:'prior',offerId:'base',version:2,productVersion:{productId:'gt'}},
  {id:'a',offerId:'a',version:1,productVersion:{productId:'a'}},
  {id:'b',offerId:'b',version:2,productVersion:{productId:'b'}},
  {id:'c',offerId:'c',version:2,productVersion:{productId:'c'}},
  {id:'d',offerId:'d',version:1,productVersion:{productId:'d'}},
 ];
 const heads=catalogHeads(rows);
 assert.deepEqual(heads.map(row=>row.id),['new','a','b','c','d']);
 const values=[{subjectId:'gt',visible:false,recommended:true,sortOrder:1},{subjectId:'c',visible:true,recommended:true,sortOrder:8},
  {subjectId:'b',visible:true,recommended:true,sortOrder:9}];
 const sorted=arrangeCatalog(heads,r=>r.productVersion.productId,values);
 assert.deepEqual(sorted.map(row=>row.id),['c','b','a','d']);
 assert.deepEqual(heads.map(row=>row.id),['new','a','b','c','d']);
 assert.deepEqual(arrangeCatalog(rows,r=>r.productVersion.productId,[]),rows);
});

test('抽卡套餐下架拦截新申请，恢复后按原套餐受理',async()=>{
 const tx={luxuryCatalogSetting:{findUnique:async({where}:any)=>where.line_subjectId.line==='DRAW'&&where.line_subjectId.subjectId==='PERFORMANCE'?{visible:false}:null}};
 await assert.rejects(()=>requireListedPackage(tx,'PERFORMANCE'),(e:any)=>e.getStatus()===409);
 await requireListedPackage(tx,'BUSINESS');
});
