const test=require('node:test');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const assert=require('node:assert/strict');
const file=path.resolve(__dirname,'../../miniprogram/src/utils/offline-order.js');
const source=fs.readFileSync(file,'utf8');
const {patchDrawBills}=require('../scripts/draw-bill-labels.cjs');

test('抽卡账单分别标明退订补偿、承诺补差、原车留用、轮换及指定换车费用',()=>{
 const code=patchDrawBills(source);
 const mod={exports:{}};
 vm.runInNewContext(code,{module:mod,require(key){assert.equal(key,'./format');return require(path.join(path.dirname(file),key));}});
 const view=mod.exports.billDetails;
 const labels={BLIND_BOX_TERMINATION:'提前解除补偿',BLIND_BOX_MINIMUM:'最低承诺补差',BLIND_BOX_RETENTION_RENT:'原车留用租金',BLIND_BOX_ROTATION_OVERDUE:'轮换超期费',BLIND_BOX_DESIGNATION_PREPAY:'指定换车预付',BLIND_BOX_DESIGNATION_LATE:'指定车迟还附加费',EXTRA_FEE:'附加费用'};
 for(const [type,want] of Object.entries(labels)){
  assert.equal(view({type}).reasonText,want);
  assert.equal(view({billType:type}).reasonText,want);
 }
 assert.equal(view({type:'SUBSCRIPTION',period:{sequence:2}}).reasonText,'第2期租金');
 assert.equal(view({type:'UNEXPECTED'}).reasonText,'其他费用');
 assert.equal(fs.readFileSync(file,'utf8'),source);
 assert.throws(()=>patchDrawBills(code));
 assert.throws(()=>patchDrawBills(''));
});
