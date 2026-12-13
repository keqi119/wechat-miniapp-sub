import {test} from 'node:test';
import assert from 'node:assert/strict';
import {beijingTime,exactTime,localMonth,deployment,eventRow,previewBody,matchPreview,restoreInputs,yuan,type Result,type Inputs} from './partner-fixed-rent-model.ts';

const key={ownerId:'o',agreementVersionId:'signed',vehicleId:'v',vin:'VIN'};
const draft:Inputs={month:'2026-11',deployments:[{...deployment(),id:'投放一',startsAt:'2026-11-01T00:00'}],
 events:[{...eventRow(),id:'记录一',reason:'例行保养',kind:'REVIEW',startsAt:'2026-11-15T09:00:01.123',noticeRef:'通知',evidenceRef:'工单'}]};
test('从已归档原单预填更正记录，保留精确时间、空字段和交接凭证，隔离原始快照',()=>{
 const snapshot=previewBody(key,{...draft,deployments:[{...draft.deployments[0],endsAt:'2026-12-03T12:39:09',exitRef:'退回'}]});
 const restored=restoreInputs(snapshot);
 assert.equal(restored.events[0].decisionRef,'');assert.equal(restored.events[0].endsAt,'');
 assert.equal(restored.events[0].startsAt,'2026-11-15T09:00:01.123');
 assert.deepEqual(previewBody(key,restored),snapshot);
 restored.events[0].reason='重新认定';assert.equal(snapshot.events[0].reason,'例行保养');
});
test('按北京时间显示自然月与秒级边界，保留签署归档毫秒差及整数分',()=>{
 assert.equal(localMonth(Date.parse('2028-02-29T15:59:59.999Z')),'2028-02');
 assert.equal(beijingTime('2028-02-29T16:00:00Z'),'2028-03-01 00:00:00');
 assert.equal(exactTime(90061001),'1 天 1 小时 1 分 1 秒 1 毫秒');
 assert.equal(yuan(2147483647),'¥21,474,836.47');
});
test('仅提交本车的实际记录，未恢复无需编造截止时间，切换类型不发送隐藏凭证',()=>{
 const typed={...draft.events[0],decisionRef:'旧依据',restoredRef:'旧恢复记录'};
 const request=previewBody(key,{...draft,events:[typed]});
 assert.equal(request.events[0].startsAt,'2026-11-15T09:00:01.123+08:00');
 assert.deepEqual(request.deployments,[{id:'投放一',startsAt:'2026-11-01T00:00:00+08:00',endsAt:null}]);
 assert.equal(request.events[0].decisionRef,undefined);assert.equal(request.events[0].restoredRef,undefined);
 const vacant=previewBody(key,{...draft,events:[{...typed,kind:'VACANT'}]});
 assert.equal(vacant.events[0].noticeRef,undefined);assert.equal(vacant.events[0].decisionRef,undefined);
 assert.equal('monthlyAmountFen' in request,false);
});
test('已退出和已恢复须核对相应凭证，重复编号和倒置时间不能提交',()=>{
 const run=(changes:Partial<Inputs>)=>previewBody(key,{...draft,...changes});
 assert.throws(()=>run({deployments:[{...draft.deployments[0],endsAt:'2026-11-30T12:00'}]}),/退出/);
 assert.throws(()=>run({events:[{...draft.events[0],endsAt:'2026-11-30T12:00'}]}),/恢复/);
 assert.throws(()=>run({events:[{...draft.events[0],endsAt:'2026-11-14T12:00'}]}),/晚于/);
 assert.throws(()=>run({events:[{...draft.events[0],id:'投放一'}]}),/重复/);
});
test('试算结果不能属于其他合作商、协议、实车或月份',()=>{
 const result={mode:'PREVIEW',digest:'e'.repeat(64),agreement:key,calculation:{month:'2026-11',ruleVersion:'C02_BEIJING_TIME_V1',
  monthlyAmountFen:3000,payableFen:100,slices:[],payableMs:5,reviewMs:1,suspendedMs:1,coveredMs:7}} as unknown as Result;
 assert.equal(matchPreview(result,key,'2026-11',3000),result);
 for(const k in key)assert.throws(()=>matchPreview(result,{...key,[k]:'other'},'2026-11',3000),/归属/);
 assert.throws(()=>matchPreview(result,key,'2026-12',3000));assert.throws(()=>matchPreview(result,key,'2026-11',3100));
});
