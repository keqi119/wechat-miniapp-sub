import test from 'node:test';
import assert from 'node:assert/strict';
import {Prisma} from '@prisma/client';
import {checkRecoveredBill,runBillingCommand} from '../src/luxury-blindbox/billing-conflict';

const conflict=(target:string[],modelName='Bill',code='P2002')=>
 new Prisma.PrismaClientKnownRequestError('unique',{code,meta:{modelName,target},clientVersion:'test'});
const rotation='LuxuryBlindBoxRotationSettlement',checkout='LuxuryBlindBoxDesignationCheckout';
function transactions(){
 const seen:Prisma.TransactionClient[]=[];
 const db={serial:async <T>(f:(tx:Prisma.TransactionClient)=>Promise<T>)=>{
  const tx={} as Prisma.TransactionClient;seen.push(tx);return f(tx);
 }};
 return {seen,db};
}
test('a rotation bill or zero-fee settlement collision reopens a fresh transaction in replay-only mode',async()=>{
 for(const race of [conflict(['orderId','type','sequence']),conflict(['orderId','idempotencyKey']),conflict(['custodyId'],rotation)]){
  const {seen,db}=transactions();
  const result=await runBillingCommand(db,'rotation',async(tx,prior)=>{
   if(!prior)throw race;
   assert.equal(prior,race);assert.notEqual(seen[0],tx);
   return 'verified';
  });
  assert.equal(result,'verified');assert.equal(seen.length,2);
 }
});
test('rotation cannot recover an unrelated checkout, wrong key or non-unique error and vice versa',async()=>{
 for(const [kind,err] of [['rotation',conflict(['offerId'],checkout)],['rotation',conflict(['billId'],rotation)],
  ['checkout',conflict(['custodyId'],rotation)],['rotation',conflict(['orderId','type'])],
  ['rotation',conflict(['orderId','type','sequence'],'Bill','P2028')],['rotation',new Error('offline')]] as const){
  const {seen,db}=transactions();
  await assert.rejects(runBillingCommand(db,kind,async()=>{throw err;}),e=>e===err);
  assert.equal(seen.length,1);
 }
});
test('a fresh authorization failure is final and a second conflict does not loop',async()=>{
 for(const denied of [new Error('authorization changed'),conflict(['custodyId'],rotation)]){
  const {seen,db}=transactions();
  await assert.rejects(runBillingCommand(db,'rotation',async(tx,prior)=>{
   if(!prior)throw conflict(['custodyId'],rotation);
   throw denied;
  }),e=>e===denied);
  assert.equal(seen.length,2);
 }
});
test('recovery must match the original bill, customer, order, month, cents and idempotency key together',async()=>{
 const original={id:'invoice',orderId:'draw',customerId:'owner',type:'SUBSCRIPTION',sequence:2,
  amount:3300000,idempotencyKey:'draw-month:2'};
 const race=conflict(['orderId','type','sequence']);
 const tx={bill:{findFirst:async({where,select}:{where:Partial<typeof original>;select:{id:boolean}})=>{
  assert.deepEqual(select,{id:true});
  return Object.entries(where).every(([k,v])=>original[k as keyof typeof original]===v)?{id:original.id}:null;
 }}} as unknown as Prisma.TransactionClient;
 await checkRecoveredBill(tx,race,original);
 for(const change of [{id:'different'},{id:null},{customerId:'other'},{orderId:'different'},{type:'DEPOSIT'},
  {sequence:3},{amount:3299999},{idempotencyKey:'draw-month:3'}]){
  await assert.rejects(checkRecoveredBill(tx,race,{...original,...change}),e=>e===race);
 }
});
test('a settlement without a linked charge may not fall back to another bill from the same order',async()=>{
 const race=conflict(['orderId','idempotencyKey']);
 let reads=0;
 const tx={bill:{findFirst:async()=>{reads++;return {id:'unrelated'};}}} as unknown as Prisma.TransactionClient;
 await assert.rejects(checkRecoveredBill(tx,race,{id:null,customerId:'owner',orderId:'draw',type:'EXTRA_FEE',
  amount:6250,idempotencyKey:'b08:designated-late:handover'}),e=>e===race);
 assert.equal(reads,0);
});

test('late, retention and prepaid renewal can only recover their own settlement key',async()=>{
 for(const [kind,model,fields] of [
  ['late','LuxuryBlindBoxDesignationLate',['checkoutId']],['late','LuxuryBlindBoxDesignationLate',['returnId']],
  ['retention','LuxuryBlindBoxRetentionSettlement',['custodyId']],
  ['advance','LuxuryDrawAdvance',['customerId','appId','idempotencyKey']],['advance','LuxuryDrawAdvance',['orderId','sequence']]
 ] as const){
  const collision=conflict([...fields],model);
  const ok=transactions(),other=transactions();
  assert.equal(await runBillingCommand(ok.db,kind,async(tx,race)=>{
   if(!race)throw collision;
   assert.equal(race,collision);return 'matched';
  }),'matched');
  assert.equal(ok.seen.length,2);
  await assert.rejects(runBillingCommand(other.db,kind==='advance'?'late':'advance',async()=>{throw collision;}),e=>e===collision);
  assert.equal(other.seen.length,1);
 }
});
