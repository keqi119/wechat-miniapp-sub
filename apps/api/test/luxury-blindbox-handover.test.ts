import test from 'node:test';
import assert from 'node:assert/strict';
import {deliveryPartyScope,proofCommand} from '../src/luxury-blindbox/handover-input';

test('requires completed scoped B02, and a distinct completed B03 for another actual lessor',()=>{
 const doc={allocation:{archiveVersionId:'b02-v',signedFileId:'f2',contractId:'c2'},crossLessor:null};
 assert.throws(()=>deliveryPartyScope('another','original',doc));
 assert.doesNotThrow(()=>deliveryPartyScope('another','another',doc));
 const signed={...doc,crossLessor:{archiveVersionId:'b03-v',signedFileId:'f3',contractId:'c3'}};
 assert.doesNotThrow(()=>deliveryPartyScope('another','original',signed));
 assert.throws(()=>deliveryPartyScope('another','original',{...signed,crossLessor:doc.allocation}));
});
test('never accepts operator-provided contract status, missing physical proof, or returns without a receiving location',()=>{
 const raw={direction:'DELIVERY',allocationId:'a',actualAt:'2026-12-20T11:08:12+08:00',readingKm:135,
  fileIds:['file'],inspection:'已查验车身与仪表',location:'登记交接点',idempotencyKey:'example-123'};
 assert.equal(proofCommand.parse(raw).readingKm,135);
 for(const patch of [{contractSigned:true},{fileIds:[]},{direction:'SEGMENT_RETURN',location:''},{readingKm:-1},{fileIds:['f','f']}]){
  assert.equal(proofCommand.safeParse({...raw,...patch}).success,false);
 }
});
