import assert from 'node:assert/strict';
import test from 'node:test';
import {canonicalHash} from '../src/customers/types';
import {confirmRetentionOffer,createRetentionOffer} from '../src/luxury-blindbox/retention';
import {guardRetentionBill,settleRetention} from '../src/luxury-blindbox/retention-billing';
import {BlindBoxRetentionController} from '../src/luxury-blindbox/retention-controller';
import {electronicAccess} from '../src/electronic-documents/access';
const code=(value:string)=>(err:any)=>err?.getResponse?.()?.error?.code===value;
const now=new Date('2027-05-01T00:00:00Z'),sourceHash='a'.repeat(64);
test('a legacy subscribed order may not create a B04 offer or an invoice',async()=>{
 const tx:any={$queryRaw:async()=>[],archiveCommand:{findUnique:async()=>null},order:{findUnique:async()=>({businessKind:'LUXURY_BLIND_BOX',finalPlanSnapshot:{}})}};
 await assert.rejects(createRetentionOffer(tx,'ord',{custodyId:'custody',startsAt:'2027-05-02T00:00:00Z',endsAt:'2027-05-03T00:00:00Z',handoverLocation:'上海',idempotencyKey:'unique-key'},{id:'ops',role:'ADMIN'},now),code('BLIND_BOX_R4_CONTRACT_REQUIRED'));
 const q:any[]=[];tx.luxuryBlindBoxRetention={findFirst:async(input:any)=>{q.push(input);return null;}};
 await assert.rejects(settleRetention(tx,'ord','offered','reviewer',now),code('BLIND_BOX_RETENTION_ARCHIVE'));
 assert.equal(q[0].where.status,'EFFECTIVE');
});
test('another customer and changed quote hash cannot acknowledge a quote',async()=>{
 let filter:any;const tx:any={$queryRaw:async()=>[],archiveCommand:{findUnique:async()=>null},luxuryBlindBoxRetention:{findFirst:async(arg:any)=>{filter=arg;return null;}}};
 const input={revision:0,idempotencyKey:'confirm-once',sourceHash};
 await assert.rejects(confirmRetentionOffer(tx,'o','r','other',input,now),code('NOT_FOUND'));
 assert.deepEqual(filter.where,{id:'r',orderId:'o',customerId:'other'});
 tx.luxuryBlindBoxRetention.findFirst=async()=>({status:'OFFERED',revision:0,sourceHash:'b'.repeat(64)});
 await assert.rejects(confirmRetentionOffer(tx,'o','r','self',input,now),code('BLIND_BOX_RETENTION_CHANGED'));
});
test('payment refuses label-only bill, another customer’s receivable and cash before issue',async()=>{
 const source={x:1};const bill={id:'b',type:'BLIND_BOX_RETENTION_RENT',orderId:'o',customerId:'c',amount:99900};
 const order={id:'o',customerId:'c',businessKind:'LUXURY_BLIND_BOX'};
 for(const settled of [null,{orderId:'o',customerId:'other',source,sourceHash:canonicalHash(source),createdAt:now},
  {orderId:'o',customerId:'c',source,sourceHash:canonicalHash(source),createdAt:new Date(+now+1)}])
  await assert.rejects(guardRetentionBill({luxuryBlindBoxRetentionSettlement:{findUnique:async()=>settled}},bill,order,now),code('BLIND_BOX_RETENTION_BILL_REVIEW'));
});
test('customer scope is applied before listing, guessing a B04 signature task from another app fails',async()=>{
 const api=new BlindBoxRetentionController({serial:(op:Function)=>op({})} as any);
 await assert.rejects(api.customerRead('order',{}),code('SESSION_EXPIRED'));
 await assert.rejects(electronicAccess({} as any,{kind:'CUSTOMER',id:'self',appId:'wrong'},{customerId:'self',kind:'VEHICLE_SWAP',parties:[{role:'CUSTOMER',subjectId:'self'}],snapshot:{context:{blindBoxRetention:true}}} as any),code('NOT_FOUND'));
});
