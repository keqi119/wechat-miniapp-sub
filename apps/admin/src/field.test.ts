import {test} from 'node:test';
import assert from 'node:assert/strict';
import {toDraft,fromDraft,phase,canEdit,validateFile} from './field/forms.ts';
test('Shanghai local form time round-trips independently of device timezone and blanks remain unset',()=>{
 const d=toDraft({actualAt:'2026-10-17T15:23',readingKm:'118000',batteryPercent:'80',place:'上海现场',accessories:'钥匙',condition:'正常',openItems:'无',resolutionPlan:'无',resolutionNote:''},['f']);
 assert.equal(d.actualAt,'2026-10-17T07:23:00.000Z');assert.equal(fromDraft(d).actualAt,'2026-10-17T15:23');
 assert.equal(toDraft({...fromDraft(d),readingKm:''},[]).readingKm,null);
 assert.throws(()=>toDraft({...fromDraft(d),readingKm:'1.2'},[]));
});
test('交接草稿按北京时间保留非整分的秒，显式整分兼容旧记录，非法日期和秒不能悄悄归整',()=>{
 const original='2026-12-21T02:07:10.000Z';
 const form=fromDraft({actualAt:original});
 assert.equal(form.actualAt,'2026-12-21T10:07:10');
 assert.equal(toDraft(form,[]).actualAt,original);
 assert.equal(toDraft({...form,actualAt:'2026-12-21T10:07:00'},[]).actualAt,'2026-12-21T02:07:00.000Z');
 assert.equal(toDraft({...form,actualAt:'2026-12-21T00:00:01'},[]).actualAt,'2026-12-20T16:00:01.000Z');
 for(const actualAt of ['2026-02-29T07:55:59','2026-12-21T10:07:60','2026-12-21T10:07:7','2026-12-21T10:07:10Z'])
  assert.throws(()=>toDraft({...form,actualAt},[]),/实际交接时间无效/);
});
test('only unsubmitted and objection drafts editable, completed signing is separate',()=>{
 assert.equal(canEdit({status:'ASSIGNED',canEdit:true,handover:null}),true);
 assert.equal(canEdit({status:'ASSIGNED',canEdit:false,handover:{status:'PUBLISHED'}}),false);
 assert.equal(canEdit({status:'CANCELLED',canEdit:true}),false);
 assert.match(phase({status:'ASSIGNED',handover:{status:'CUSTOMER_CONFIRMED',signatureStatus:'DRAFT'}}),/签署/);
 assert.match(phase({status:'ASSIGNED',handover:{status:'COMPLETED'}}),/完成/);
});
test('unsupported camera file formats and oversized files have actionable errors',()=>{
 assert.throws(()=>validateFile({type:'image/heic',size:10}),/JPEG/);
 assert.throws(()=>validateFile({type:'image/jpeg',size:10*1024*1024+1}),/10/);
 assert.doesNotThrow(()=>validateFile({type:'image/png',size:100}));
});

test('online customer confirmation waits only for actual backend completion, legacy paper stays explicit',()=>{assert.equal(phase({status:'ASSIGNED',contractMode:'OFFLINE',handover:{status:'CUSTOMER_CONFIRMED',confirmationMode:'ONLINE_RECORD',executionMode:'OFFLINE'}}),'客户已确认 · 等待后台完成交接');});
