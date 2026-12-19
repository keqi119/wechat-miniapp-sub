import test from 'node:test';
import assert from 'node:assert/strict';
import {Prisma} from '@prisma/client';
import type {Db} from '../src/common/db';
import {canonicalHash} from '../src/customers/types';
import {startDesignationCheckout} from '../src/luxury-blindbox/designation-checkout';

const scope={orderId:'one-order',designationId:'signed-designation',offerId:'one-offer'};
const actor={customerId:'its-owner',appId:'draw-app'};
const cmd={idempotencyKey:'checkout-command',fingerprint:'a'.repeat(64),signingId:'signed-file'};
const source={kind:'R4_DESIGNATION_PREPAY',...scope,...actor,...cmd,expiresAt:'2027-02-01T00:00:00.000Z',amountFen:379700};
const bill={...source,expiresAt:new Date(source.expiresAt),billId:'existing-bill',status:'CONFIRMED',source,sourceHash:canonicalHash(source)};
const collision=(target:string[],modelName='Bill')=>new Prisma.PrismaClientKnownRequestError('collision',{code:'P2002',meta:{modelName,target},clientVersion:'test'});
const sequence=()=>collision(['orderId','type','sequence']);

function fixture(conflict:Error,row:typeof bill|null=bill){
 let runs=0,authenticated=0;
 const db={serial:async(run:any)=>{
  const n=++runs;
  return run({
   luxuryBlindBoxDesignationCheckout:{findUnique:async({where}:any)=>{
    if(n===1)throw conflict;
    return where.offerId?row:null;
   }},
   luxuryBlindBoxDesignationOffer:{findUnique:async()=>({status:'CONFIRMED'})}
  });
 }} as Pick<Db,'serial'>;
 const open=(changes:Partial<typeof cmd>={})=>startDesignationCheckout(db,async()=>{
  authenticated++;
  return {scope,actor,cmd:{...cmd,...changes}};
 });
 return {open,attempts:()=>[runs,authenticated]};
}

test('concurrent checkout reopens only the winning bill after verifying the customer and signed source again',async()=>{
 for(const e of [sequence(),collision(['orderId','idempotencyKey']),collision(['offerId'],'LuxuryBlindBoxDesignationCheckout')]){
  const f=fixture(e);
  const result=await f.open();
  assert.equal(result.billId,bill.billId);assert.equal(result.amountFen,379700);
  assert.equal(result.status,'CONFIRMED');
  assert.deepEqual(f.attempts(),[2,2]);
 }
});

test('a collision cannot start another charge or hide a conflicting source or unrelated write failure',async()=>{
 const noWinner=sequence(),absent=fixture(noWinner,null);
 await assert.rejects(absent.open(),e=>e===noWinner);
 assert.deepEqual(absent.attempts(),[2,2]);
 for(const changes of [{signingId:'other'},{fingerprint:'b'.repeat(64)}]){
  await assert.rejects(fixture(sequence()).open(changes),(e:any)=>e.getResponse?.().error.code==='BLIND_BOX_DESIGNATION_SIGNING_CHANGED');
 }
 for(const e of [new Error('storage'),collision(['id']),collision(['orderId','type','sequence'],'SomethingElse'),collision(['orderId','type','sequence','id'])]){
  const f=fixture(e);
  await assert.rejects(f.open(),err=>err===e);
  assert.deepEqual(f.attempts(),[1,1]);
 }
});
