import test from 'node:test';
import {existsSync} from 'node:fs';
import {resolve} from 'node:path';
import {layoutPrivatePdf} from '../src/electronic-documents/private-layout';
import assert from 'node:assert/strict';
import {withLuxuryPrint,type PrintAttempt} from '../src/electronic-documents/luxury-print';
import {renderPrivateLayout} from '../src/electronic-documents/private-renderer';
import type {PrivateLayout} from '../src/electronic-documents/private-layout';

const layout:PrivateLayout={title:'合成订阅合同',version:1,number:'TEST-A',body:'合成条款',sections:[],attachments:[],signers:[
 {name:'本地验收人',subjectType:'INDIVIDUAL',role:'CUSTOMER',label:'承租人',details:'只供本机测试'},
]};
const rendered={buffer:Buffer.from('%PDF-1.7\nsynthetic\n%%EOF'),pageCount:2,positions:{CUSTOMER:[{x:1,y:1,pagenum:1}]}};
const conflict=(e:any)=>e?.getStatus?.()===409&&e.getResponse?.().error?.code==='ELECTRONIC_RENDER_SOURCE_CHANGED';

function sample(){
 let active=false,renders=0,writes=0,attempts=0;
 const rollbacks:unknown[]=[];
 const facts={actor:'staff-1',authVersion:3,order:'order',version:1,contract:'terms',parties:[{identityVersion:1}],rent:3899900};
 const execute=async(step:PrintAttempt)=>{
  attempts++;active=true;
  try{
   const out=step.take({archiveId:'a1',facts,layout});
   assert.equal(out,rendered);
   writes++;
   return 'saved';
  }catch(e){rollbacks.push(e);throw e;}
  finally{active=false;}
 };
 const render=async(job:PrivateLayout)=>{
  renders++;assert.equal(active,false);assert.equal(job.body,layout.body);return rendered;
 };
 return {execute,render,facts,rollbacks,counts:()=>[attempts,renders,writes]};
}

test('private rendering occurs after rollback and the exact validated archive is used on replay',async()=>{
 const s=sample();
 const value=await withLuxuryPrint(step=>{
  if(step.archiveId)assert.equal(step.archiveId,'a1');
  return s.execute(step);
 },s.render);
 assert.equal(value,'saved');assert.deepEqual(s.counts(),[2,1,1]);
 assert.equal(s.rollbacks.length,1);
 assert.doesNotMatch(JSON.stringify(s.rollbacks),/验收人|合成条款|staff-1/);
});
test('a changed order, identity, template, actor or printed detail never consumes a stale PDF',async()=>{
 for(const change of ['version','identity','template','role','number','attachment','actor','plate']){
  const s=sample();
  const job={...layout,attachments:[{title:'附件',body:'原附表'}]};
  const run=withLuxuryPrint(async step=>step.take({archiveId:'a1',facts:s.facts,layout:job}),async p=>{
   const value=await s.render(p);
   if(change==='version')s.facts.version++;
   if(change==='identity')s.facts.parties[0].identityVersion++;
   if(change==='template')s.facts.contract='revised';
   if(change==='role')s.facts.authVersion++;
   if(change==='number')job.number='TEST-B';
   if(change==='attachment')job.attachments[0].body='附表已变';
   if(change==='actor')s.facts.actor='staff-2';
   if(change==='plate')job.body='替代车辆';
   return value;
  });
  await assert.rejects(run,conflict);
 }
});
test('failed rendering writes no source, and a retry or an existing idempotent result does not render twice',async()=>{
 const s=sample();
 await assert.rejects(withLuxuryPrint(s.execute,async()=>{throw Error('render failed');}),/render failed/);
 assert.deepEqual(s.counts(),[1,0,0]);
 const idempotent=await withLuxuryPrint(async()=>({task:'existing'}),s.render);
 assert.deepEqual(idempotent,{task:'existing'});
 assert.equal(await withLuxuryPrint(s.execute,s.render),'saved');
 assert.deepEqual(s.counts(),[3,1,1]);
});
test('a serialization replay can reuse the verified result, and a different archive is rejected',async()=>{
 const s=sample();
 const saved=await withLuxuryPrint(async step=>{
  if(step.archiveId){
   assert.throws(()=>step.take({archiveId:'other',facts:s.facts,layout}),conflict);
   assert.equal(step.take({archiveId:'a1',facts:s.facts,layout}),rendered);
  }
  return s.execute(step);
 },s.render);
 assert.equal(saved,'saved');assert.deepEqual(s.counts(),[2,1,1]);
});
test('worker failure cannot leak a file path or a party and cannot fall back to a dummy PDF',async()=>{
 await assert.rejects(renderPrivateLayout(layout,'invalid-private-test-font.ttf'),(e:any)=>{
  assert.equal(e?.getStatus?.(),503);
  assert.doesNotMatch(String(e.stack)+JSON.stringify(e),/invalid-private|本地验收人/);return true;
 });
});

test('standalone renderer returns the same seal positions and count as the inline layout',async t=>{
 const fontPath=[process.env.CONTRACT_CJK_FONT_PATH,resolve(__dirname,'../../../.runtime/delivery-delay-pdf-qa/fonts/NotoSansCJK-Regular.ttc'),'C:/Windows/Fonts/simhei.ttf',
  '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc','/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc'].find(f=>f&&existsSync(f));
 if(!fontPath)return t.skip('local CJK font required');
 const data={...layout,body:'本机隔离文书核对。'.repeat(650),attachments:[{title:'合成附件一',body:'交还记录'},{title:'合成附件二',body:'补充条款'}]};
 const reference=await layoutPrivatePdf(data,fontPath);
 let ticks=0;const interval=setInterval(()=>ticks++,10);
 try{
  const result=await renderPrivateLayout(data,fontPath);
  assert.equal(result.buffer.subarray(0,5).toString(),'%PDF-');
  assert.equal(result.pageCount,reference.pageCount);assert.ok(result.pageCount>=5);
  assert.deepEqual(result.positions,reference.positions);
  assert.ok(ticks>0,'rendering must not monopolize the main thread');
 }finally{clearInterval(interval);}
});
