import test from 'node:test';
import {requiresMainCarDisclosure} from './r4-disclosure.ts';
import assert from 'node:assert/strict';
import {readConfirmationForms,confirmationPdfPath,confirmationPath} from './confirmation-forms-model.ts';
const row={key:'fee',label:'签约月费',value:'30,000元',state:'AVAILABLE',source:'已冻结签约条款'};
function view(){return {schema:'LUXURY_CONFIRMATION_FORMS_V1',templateVersion:'V0.4',orderId:'o1',sourceHash:'a'.repeat(64),generatedAt:'2026-12-03T08:00:00.000Z',notice:'生成不代表签署',forms:[{id:'transaction',type:'TRANSACTION',title:'主驾订阅交易确认单',instanceLabel:'本单',status:'READY',missingCount:0,rows:[row]}]};}
test('reads only this order and exact supported template schema',()=>{
 assert.equal(readConfirmationForms(view(),'o1').forms[0].rows[0].value,'30,000元');
 assert.equal(readConfirmationForms({...view(),templateVersion:'R4'},'o1').templateVersion,'R4');
 assert.equal(readConfirmationForms({...view(),templateVersion:'R7'},'o1').templateVersion,'R7');
 assert.equal(readConfirmationForms({...view(),templateVersion:'R8'},'o1').templateVersion,'R8');
 assert.equal(requiresMainCarDisclosure('R8'),true);
 assert.equal(requiresMainCarDisclosure('R9'),false);
 for(const change of [{templateVersion:'R9'},{orderId:'other'},{schema:'UNKNOWN'},{templateVersion:'V0.3'},{sourceHash:'not-hash'},{generatedAt:'invalid'}])assert.throws(()=>readConfirmationForms({...view(),...change},'o1'));
});
test('rejects malformed instance identities, statuses, duplicate records and invented completeness',()=>{
 const form=view().forms[0];
 for(const change of [{id:'../secret'},{id:'scene:1'},{type:'UNKNOWN'},{status:'SIGNED'},{missingCount:1},{rows:[{...row,state:'MISSING',missingHint:'请在原页面补录'}]}])assert.throws(()=>readConfirmationForms({...view(),forms:[{...form,...change}]},'o1'));
 assert.throws(()=>readConfirmationForms({...view(),forms:[form,form]},'o1'));
});
test('empty records and explicit missing facts are preserved without false zeroes',()=>{
 const v={...view(),forms:[{...view().forms[0],id:'segment:missing',type:'SEGMENT',status:'DRAFT',missingCount:1,rows:[{...row,value:'待补录',state:'MISSING',missingHint:'在分段用车中建立预约'}]}]};
 assert.equal(readConfirmationForms(v,'o1').forms[0].rows[0].value,'待补录');assert.deepEqual(readConfirmationForms({...view(),forms:[]},'o1').forms,[]);
});
test('PDF path binds current returned form and digest, never an arbitrary URL',()=>{
 const v=readConfirmationForms(view(),'o1');assert.equal(confirmationPath('o1'),'/admin/luxury/subscriptions/o1/confirmation-forms');
 assert.equal(confirmationPdfPath(v,'transaction'),'/admin/luxury/subscriptions/o1/confirmation-forms/transaction/pdf?expectedSourceHash='+v.sourceHash);
 assert.throws(()=>confirmationPdfPath(v,'scene:foreign'));assert.throws(()=>confirmationPath('../foreign'));
});
