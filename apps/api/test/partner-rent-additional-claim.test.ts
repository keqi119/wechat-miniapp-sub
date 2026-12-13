import test from 'node:test';
import assert from 'node:assert/strict';
import {canonicalHash} from '../src/customers/types';
import {readSettlementSource} from '../src/partners/settlement-sources';
import {additionalDraftInput,additionalClaimKey} from '../src/partners/rent-additional-claim';
import {baseClaimKey} from '../src/partners/rent-base-claim';

const item={vehicleId:'car',assignmentId:'handover',agreementVersionId:'terms',kind:'RETENTION',sourceHash:canonicalHash('funds')};
const command={items:[item],revision:0,idempotencyKey:'synthetic-request-143',accountVersionId:'approved'};

test('指定与留用只接受对应交接和最新归集摘要，不能提交金额、收款月与内部证据',()=>{
 for(const kind of ['RETENTION','DESIGNATION'])assert.ok(additionalDraftInput.safeParse({...command,items:[{...item,kind}]}).success);
 for(const patch of [{kind:'OVERSTAY'},{kind:'C03_BASE'},{sourceHash:'x'},{paymentId:'p'},{month:1},{billId:'b'},{partnerFen:1},
  {ratio:1},{payments:[]},{extraEvidence:[]},{vehicleId:' '},{assignmentId:''},{agreementVersionId:null}]){
  assert.equal(additionalDraftInput.safeParse({...command,items:[{...item,...patch}]}).success,false);
 }
 for(const patch of [{items:[]},{items:Array(21).fill(item)},{payableAmount:3},{period:'2026-11'},{accountVersionId:' '}]){
  assert.equal(additionalDraftInput.safeParse({...command,...patch}).success,false);
 }
});
test('附加租金按原账单中的租金行唯一，复核变化或换入口不能新增收入',()=>{
 const key=additionalClaimKey('b');
 assert.match(key,/^[a-f0-9]{64}$/);
 assert.equal(key,additionalClaimKey('b'));
 assert.notEqual(key,additionalClaimKey('other'));
 assert.notEqual(key,baseClaimKey({...item,billId:'b'}));
});
test('指定或留用已形成分成单，原付款不可再手工分配，撤回后恢复',async()=>{
 let active=true;
 const db:any={payment:{findUnique:async()=>({id:'p',amount:12345,status:'SUCCEEDED',updatedAt:new Date(),
  bill:{id:'extra',type:'BLIND_BOX_RETENTION_RENT',order:{id:'r',finalPlanSnapshot:{lessorSnapshot:{ownerId:'A'}}}},refunds:[]})},
  archiveFeedback:{count:async()=>0},partnerSettlementLine:{findMany:async()=>[],
   count:async({where}:any)=>where.sourceType==='C03_ADDITIONAL'&&where.rentClaimKey===additionalClaimKey('extra')&&active?1:0}};
 const read=()=>readSettlementSource(db,'A','PAYMENT','p');
 assert.equal((await read()).disputed,true);active=false;
 assert.equal((await read()).disputed,false);
});
