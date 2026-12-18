import assert from 'node:assert/strict';
import test from 'node:test';
import {readApplicationContext} from '../src/luxury-maincar/application-check';

const clock=new Date('2026-12-17T16:30:00.000Z');
const valid={title:'合成主驾申请须知',content:'仅供隔离测试',version:7};
test('application diagnostics read the same latest confirmed main-car notice as the public endpoint, once per page',async()=>{
 let calls=0;
 const tx={legalDocument:{findFirst:async(args:any)=>{
  calls++;
  assert.deepEqual(args.where,{type:'luxury-application',status:'PUBLISHED',confirmedAt:{not:null}});
  assert.deepEqual(args.orderBy,{version:'desc'});
  return valid;
 }}};
 const value=await readApplicationContext(tx,clock,false);
 assert.deepEqual(value,{asOfDate:'2026-12-18',noticeVersion:7,transactionsEnabled:false});
 assert.equal(calls,1);
});
test('missing or unreadable notice is independent of the new-order switch',async()=>{
 for(const doc of [null,{...valid,version:0},{...valid,title:' '},{...valid,content:''}]){
  const context=await readApplicationContext({legalDocument:{findFirst:async()=>doc}},clock,true);
  assert.equal(context.noticeVersion,null);
  assert.equal(context.transactionsEnabled,true);
 }
 const error=new Error('connection interrupted');
 await assert.rejects(readApplicationContext({legalDocument:{findFirst:async()=>{throw error}}},clock,true),e=>e===error);
});
