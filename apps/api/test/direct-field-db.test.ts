import {missingDocuments} from './private-documents';
import test from 'node:test';
import assert from 'node:assert/strict';
import {sample} from './direct-order-cases';
import {startDirect} from './direct-field-cases';
const opts={skip:process.env.NODE_ENV!=='test'||missingDocuments('maincar','maincarR7','maincarR8','orderNotice')};
test('直订 • 两笔已核清自动建唯一交车任务，指派、Handover Field、微信确认、按实交时刻一次起租',opts,async t=>sample(t,async(h,c,input)=>{
 const {id,actualAt}=await startDirect(t.mock.timers,h,c,input);
 const view=await h.get('/admin/luxury/subscriptions/'+id+'/confirmation-forms',h.reviewer);
 assert.equal(view.templateVersion,'R8');
 const find=(type:string,key:string)=>view.forms.find((f:any)=>f.type===type).rows.find((r:any)=>r.key===key).value;
 const stamp=(d:Date)=>d.toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false});
 assert.ok(find('TRANSACTION','contract').includes(id));
 assert.ok(find('TRANSACTION','price').includes('首期合计'));
 assert.ok(find('TRANSACTION','identity').includes('保险凭证-M'));
 assert.ok(find('TRANSACTION','explanation').includes('合成说明记录-M'));
 assert.ok(find('SEGMENT','contract').includes(id));
 assert.ok(find('SEGMENT','booking').includes('下单时点'));
 assert.ok(find('SEGMENT','booking').includes('期望起租日'));
 assert.ok(find('SEGMENT','booking').includes('审核通过'));
 const check=await h.db.handover.findFirstOrThrow({where:{orderId:id,type:'DELIVERY',status:'COMPLETED'}});
 assert.ok(+check.confirmedAt>+actualAt&&+check.completedAt>+check.confirmedAt);
 const times=find('SEGMENT','handover');
 for(const [label,when] of [['实际交付',actualAt],['客户微信确认',check.confirmedAt],['运营确认起租',check.completedAt]] as const)
  assert.ok(times.includes(label+'：'+stamp(when)),label);
 assert.doesNotMatch(find('SEGMENT','paused'),/实际扣减月数/);
 assert.ok(!JSON.stringify(view.forms).includes('M06 · R4 条款清单'));
}));
