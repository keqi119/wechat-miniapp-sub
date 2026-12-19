import test from 'node:test';
import assert from 'node:assert/strict';
import {offersAtDecision} from '../src/luxury-blindbox/designation-decision-offer';

const stamp=new Date('2027-03-20T03:00Z');
const closed=(id:string,status='CANCELLED',actor='customer')=>({
 id,orderId:'order',customerId:'customer',status,closedAt:stamp,closedBy:actor,closeReason:'本次关闭',
 offers:[{id:'older-'+id,status:'EXPIRED',releasedAt:new Date(+stamp+10),releasedBy:'SYSTEM',releaseReason:'预留时间已到'}],
});
const actual=(id:string,releasedBy='customer')=>({
 id:'won-'+id,designationId:id,orderId:'order',customerId:'customer',releasedAt:stamp,status:'RELEASED',releasedBy,releaseReason:'本次关闭'
});
test('closed requests prefer their own cancellation or staff decline over an expired offer with a later worker clock',async()=>{
 const rows=[closed('a'),closed('b','DECLINED','operator'),closed('c')];
 let calls=0;
 const tx={luxuryBlindBoxDesignationOffer:{findMany:async({where}:any)=>{
  calls++;
  assert.deepEqual(where.OR.map((w:any)=>[w.designationId,w.orderId,w.customerId,w.releasedBy,w.releasedAt]),
   rows.map(r=>[r.id,r.orderId,r.customerId,r.closedBy,stamp]));
  return [actual('a'),actual('b','operator')];
 }}};
 const map=await offersAtDecision(tx as any,rows as any);
 assert.equal(calls,1);
 assert.equal(map.get('a')?.id,'won-a');assert.equal(map.get('b')?.id,'won-b');
 assert.equal(map.has('c'),false);
});
test('active holds and already matching releases are never replaced, no offer stays empty',async()=>{
 const rows=[closed('a','REQUESTED'),{...closed('b'),offers:[actual('b')]},
  {...closed('c'),offers:[]},{...closed('d'),offers:[{status:'CONFIRMED',releasedAt:null}]}];
 assert.equal((await offersAtDecision({} as any,rows as any)).size,0);
});
