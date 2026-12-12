import test from 'node:test';
import assert from 'node:assert/strict';
import {AdminController} from '../src/operations/admin';

test('admin bill detail displays verified cash and credits instead of the paid cache; invalid sources stay unknown',async()=>{
 const scope={billId:'bill',orderId:'order',customerId:'customer'};
 const base={id:'bill',orderId:'order',customerId:'customer',type:'LUXURY_SETTLEMENT',status:'PENDING',amount:10000,paidAmount:9000};
 const payment={id:'pay',billId:'bill',customerId:'customer',amount:2000,status:'SUCCEEDED',providerTransactionId:'receipt',refunds:[],allocations:[]};
 const full={...base,payments:[payment],adjustments:[],credits:[{...scope,id:'credit',amount:3000,releases:[]}]};
 const db:any={bill:{findUnique:async()=>({...base}),findMany:async()=>[full]}};
 const controller=new AdminController(db),req={admin:{role:'FINANCE'}};
 let dto:any=await controller.detail('bills','bill',req);
 assert.equal(dto.netCashAppliedAmount,2000);assert.equal(dto.creditAmount,3000);assert.equal(dto.payableAmount,5000);
 assert.equal(dto.balanceCanPay,false);assert.equal(dto.balanceReview,false);
 assert.equal('payments' in dto,false,'read projection must not expose provider rows');
 full.payments=[{...payment,customerId:'other'}];
 dto=await controller.detail('bills','bill',req);
 assert.equal(dto.balanceReview,true);assert.equal(dto.payableAmount,null);assert.equal(dto.netCashAppliedAmount,undefined);
});

test('handover order filtering happens before pagination and total count',async()=>{
 const rows=[{id:'own',orderId:'order'},{id:'other',orderId:'elsewhere'}],calls:any[]=[];
 const db:any={handover:{findMany:async({where}:any)=>{calls.push(where);return rows.filter(r=>!where.orderId||r.orderId===where.orderId);},count:async({where}:any)=>{calls.push(where);return rows.filter(r=>!where.orderId||r.orderId===where.orderId).length;}}};
 const out=await new AdminController(db).list('handovers',{orderId:'order',page:1,pageSize:20},{admin:{role:'OPERATIONS'}});
 assert.equal(out.total,1);assert.deepEqual(out.items.map((r:any)=>r.id),['own']);
 assert.ok(calls.every(w=>w.orderId==='order'));
});
