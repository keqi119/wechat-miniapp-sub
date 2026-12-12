import {missingDocuments} from './private-documents';
import {mainCarR4Documents} from '../src/luxury-maincar/r4-documents';
import {blindBoxR4Texts} from '../src/luxury-blindbox/r4-documents';
import test from 'node:test';
import assert from 'node:assert/strict';
import {hash} from '../src/common/data';
import {privateRelease} from '../src/common/private-release';

test('按需读取核定文书，公开构建缺少文件或摘要不匹配时拒绝使用，不泄露正文',()=>{
 const value={M01:{code:'M01',title:'合成',content:'private document test',docxSha256:'a'.repeat(64)}};
 const items=privateRelease(['M01'] as const,hash(value),()=>JSON.stringify(value));
 assert.deepEqual(items.M01,value.M01);
 for(const read of [()=>'{',()=>{throw Error('private document test');},()=>JSON.stringify({...value,X:'private document test'})]){
  const broken=privateRelease(['M01'] as const,hash(value),read);
  assert.deepEqual(Object.keys(broken),['M01']);
  assert.throws(()=>broken.M01,(error:any)=>error.getResponse().error.code==='LUXURY_R4_UNAVAILABLE'&&!String(error).includes('private document test'));
 }
});

for(const group of ['maincar','blindbox'] as const){
 test(group+' real release loader must verify the private bundle or refuse access',()=>{
  const read=()=>group==='maincar'?mainCarR4Documents.M01.content:blindBoxR4Texts.subscription.content;
  if(missingDocuments(group)){
   assert.throws(read,(error:any)=>error.getResponse().error.code==='LUXURY_R4_UNAVAILABLE');
  }else{
   assert.ok(read().trim());
  }
 });
}
