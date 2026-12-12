import test from 'node:test';
import assert from 'node:assert/strict';
import {buildSceneQuote,settlementRight,holdLabel,deferralOptions,iso,inputDate} from './luxury/scene-models.ts';

const startAt='2031-01-01T00:00:00Z', endAt='2031-01-05T00:00:00Z', later='2031-01-10T00:00:00Z';
const input={startAt,endAt,expiresAt:'2030-12-31T00:00:00Z',sceneVehicleId:'scene',returnVehicleId:'',region:'INSIDE_OUTER_RING',distanceMeters:'0',distanceEvidenceId:'proof'};
test('有效结束日决定是否需要返程实车和完整依据',()=>{
 assert.throws(()=>buildSceneQuote(input,3,later,'CUSTOMER_SCENE',0));
 assert.throws(()=>buildSceneQuote({...input,returnVehicleId:'scene'},3,later,'CUSTOMER_SCENE',0));
 assert.equal(buildSceneQuote({...input,returnVehicleId:'return'},3,later,'CUSTOMER_SCENE',0).returnVehicleId,'return');
 const end=buildSceneQuote({...input,returnVehicleId:'previous'},3,endAt,'CUSTOMER_SCENE',0);
 assert.ok(!('returnVehicleId' in end));assert.equal(end.distanceMeters,0);
 for(const bad of [{endAt:''},{distanceEvidenceId:''},{distanceMeters:''},{distanceMeters:'0.5'},{expiresAt:'1970-01-01T00:00:00Z'}]) assert.throws(()=>buildSceneQuote({...input,...bad},3,endAt,'CUSTOMER_SCENE',0));
});
test('only R4 customer scene quotes require the actual disclosure and explanation references',()=>{
 const r4Disclosure={insuranceDetails:'保险披露',insuranceReference:'资料编号',explanationReference:'说明接收记录'};
 const data={...input,...r4Disclosure};
 assert.deepEqual(buildSceneQuote(data,3,endAt,'CUSTOMER_SCENE',0,'R4').r4Disclosure,r4Disclosure);
 for(const insuranceDetails of ['','  ','字'.repeat(501),'【保单】','{引用}','___'])assert.throws(()=>buildSceneQuote({...data,insuranceDetails},3,endAt,'CUSTOMER_SCENE',0,'R4'),/保险/);
 assert.equal('r4Disclosure' in buildSceneQuote(data,3,endAt,'CUSTOMER_SCENE',0),false);
 assert.equal('r4Disclosure' in buildSceneQuote(data,3,endAt,'PROVIDER_REPLACEMENT',0,'R4'),false);
});
test('客户预约限定上海时刻之间3至14个完整24小时，工单替换独立办理',()=>{
 const make=(end:string,reason:string)=>buildSceneQuote({...input,startAt:'2031-01-01T08:00',endAt:end},3,iso(end),reason,0);
 for(const end of ['2031-01-04T08:00','2031-01-15T08:00'])assert.ok(!('returnVehicleId' in make(end,'CUSTOMER_SCENE')));
 for(const end of ['2031-01-03T08:00','2031-01-04T08:00:00.001','2031-01-16T08:00']){
  assert.throws(()=>make(end,'CUSTOMER_SCENE'),/24/);assert.ok(make(end,'PROVIDER_REPLACEMENT'));
 }
});
test('后台日期按上海时间解释并保留服务器的精确时刻',()=>{
 assert.equal(iso('2031-01-02T00:17'),'2031-01-01T16:17:00.000Z');
 const instant='2031-01-01T00:05:01.123Z';
 assert.equal(inputDate(instant),'2031-01-01T08:05:01.123');assert.equal(iso(inputDate(instant)),instant);
});
test('财务动作与当前岗位、授权和服务端动作一致',()=>{
 assert.equal(settlementRight({role:'OPERATIONS',permissions:['*']},true),false);
 assert.equal(settlementRight({role:'OPERATIONS',permissions:['luxury-settlements.read']},false),true);
 assert.equal(settlementRight({role:'FINANCE',permissions:['luxury-settlements.read']},true),false);
 assert.equal(settlementRight({role:'FINANCE',permissions:['*']},true),true);
});
test('责任区间只能关联确实回复了本通知的客户回应',()=>{
 const facts=[{kind:'READY_NOTICE',id:'notice',sourceHash:'n',source:{}},{kind:'CUSTOMER_DEFERRED',id:'ok',sourceHash:'h',source:{notice:{id:'notice',hash:'n'}}},{kind:'CUSTOMER_DEFERRED',id:'stale',sourceHash:'x',source:{notice:{id:'notice',hash:'previous'}}}];
 assert.deepEqual(deferralOptions(facts).map(v=>v.id),['ok']);
});
test('截止后仍独占，已释放仅展示历史',()=>{
 assert.equal(holdLabel({exclusive:true,awaitingRelease:true}),'已过报价截止，仍独占');
 assert.equal(holdLabel({exclusive:false,awaitingRelease:false}),'已释放记录');
});
