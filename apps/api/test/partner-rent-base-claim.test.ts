import test from 'node:test';
import assert from 'node:assert/strict';
import {canonicalHash} from '../src/customers/types';
import {baseClaimKey,postingMonth,baseDraftInput} from '../src/partners/rent-base-claim';

const day=86400000;
const month={grossFen:3699900,cashFen:3600000,depositFen:99900};
const payment=(id:string,at:string,deposit=false)=>({
 kind:deposit?'APPLIED_DEPOSIT' as const:'CASH' as const,id,paymentId:'payment-'+id,
 amountFen:deposit?99900:3600000,occurredAt:at,sourceHash:canonicalHash(id)});
const entries=[payment('cash','2026-10-31T16:00:00.000Z'),payment('applied','2026-11-20T03:03:01.000Z',true)];
const close=Date.parse('2026-12-01T00:00:00+08:00');
const line={vehicleId:'car',agreementVersionId:'version',assignmentId:'drive',month:1,sourceHash:'1'.repeat(64)};
const form={revision:0,idempotencyKey:'same-action',accountVersionId:'reviewed',items:[line]};
test('同一服务月可从两次交接进入，不得用换入口、改费率或改摘要重复制单',()=>{
 const a={...line,billId:'bill',partnerRateBps:6000};
 const b={...a,assignmentId:'second',sourceHash:'2'.repeat(64),partnerRateBps:8000};
 assert.equal(baseClaimKey(a),baseClaimKey(b));
 assert.notEqual(baseClaimKey({...a,billId:'another'}),baseClaimKey(a));
 assert.notEqual(baseClaimKey({...a,vehicleId:'another'}),baseClaimKey(a));
 assert.notEqual(baseClaimKey({...a,agreementVersionId:'other'}),baseClaimKey(a));
});
test('收款和真实核销同属北京时间 11 月，月末最后 1 毫秒仍不能编制',()=>{
 assert.deepEqual(postingMonth(month,entries,close-1),{state:'OPEN',month:'2026-11'});
 assert.deepEqual(postingMonth(month,entries,close),{state:'ELIGIBLE',month:'2026-11'});
 assert.deepEqual(postingMonth(month,[...entries].reverse(),close+90*day),{state:'ELIGIBLE',month:'2026-11'});
});
test('跨月分次清偿、部分收款、重复回款和核销类别错误不能编成整月分成',()=>{
 const check=(list:typeof entries,input=month)=>assert.deepEqual(postingMonth(input,list,close),{state:'CHECK'});
 check([payment('cash','2026-10-31T15:59:59.999Z'),entries[1]]);
 check([entries[0]],{...month,depositFen:0});
 check([{...entries[0],amountFen:1800000},{...entries[0],amountFen:1800000},entries[1]]);
 check([entries[0],{...entries[1],kind:'CASH'}]);
 check([entries[0],{...entries[1],occurredAt:'tomorrow'}]);
 check([entries[0],{...entries[1],sourceHash:'invalid'}]);
});
test('制单只接受归属标识、服务月及原试算摘要，不能直接填金额、账期、凭证、角色或比例',()=>{
 assert.deepEqual(baseDraftInput.parse(form),form);
 for(const value of [{...form,payableAmount:1},{...form,items:[]},{...form,items:[{...line,month:0}]},
  {...form,items:[{...line,month:13}]},{...form,items:[{...line,sourceHash:'bad'}]},
  ...['basisFen','partnerRateBps','cashFen','billId','ownerId','accountNumber','periodStart','role','payments'].map(k=>
   ({...form,items:[{...line,[k]:1}]}))])assert.equal(baseDraftInput.safeParse(value).success,false);
});

test('旧收款入口不能再分配按车编制的同一笔基础月租，撤回后释放',async()=>{
 const {readSettlementSource}=await import('../src/partners/settlement-sources');
 const db:any={payment:{findUnique:async()=>({id:'p',billId:'rent-1',amount:12345,status:'SUCCEEDED',updatedAt:new Date(),
   bill:{id:'rent-1',type:'SUBSCRIPTION',order:{id:'r',finalPlanSnapshot:{lessorSnapshot:{ownerId:'A'}}}},refunds:[]})},
  partnerSettlementLine:{findMany:async()=>[],count:async({where}:any)=>{
   assert.deepEqual(where,{orderId:'r',sourceType:'C03_BASE',rentClaimKey:{not:null},
    sourceSnapshot:{path:['preview','month','billId'],equals:'rent-1'}});
   return claimed;
  }},archiveFeedback:{count:async()=>0}};
 let claimed=1;
 const read=()=>readSettlementSource(db,'A','PAYMENT','p');
 assert.equal((await read()).disputed,true);
 claimed=0;
 assert.equal((await read()).disputed,false);
});
