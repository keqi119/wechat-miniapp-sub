import test from 'node:test';
import assert from 'node:assert/strict';
import {statSync} from 'node:fs';
import {missingDocuments} from './private-documents';
import {mainCarR7Documents,mainCarR4Documents} from '../src/luxury-maincar/r4-documents';

test('主驾 R7 的文书包单独核验，缺失时不能代入 R4',()=>{
 const missing=missingDocuments('maincarR7');
 const path=new URL('../src/luxury-maincar/r7-texts.json',import.meta.url);
 assert.equal(!!missing,!statSync(path,{throwIfNoEntry:false}));
 const read=()=>mainCarR7Documents.M01.content;
 if(missing){
  assert.throws(read,(error:any)=>error.getResponse().error.code==='LUXURY_R7_UNAVAILABLE');
  return;
 }
 assert.ok(read().trim());
 if(!missingDocuments('maincar'))assert.notEqual(read(),mainCarR4Documents.M01.content);
});
