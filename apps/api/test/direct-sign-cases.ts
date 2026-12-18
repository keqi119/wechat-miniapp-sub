import assert from 'node:assert/strict';
import {command} from './seven-module-journey-fixtures';
import {submitOne} from './direct-approval-cases';
import {virtualSigningHarness} from './v31-virtual-fixture';
import {activateElectronicSubscription} from '../src/electronic-documents/subscription';

export async function approved(h:any,c:any,input:any){
 const sample=await submitOne(h,c,input);
 const result=await h.post(sample.root+'/review',sample.data,h.reviewer);
 assert.equal(result.id,sample.placed.id);
 return {...sample,id:result.id,expiresAt:result.expiresAt};
}

export async function uploadOne(h:any,c:any,input:any){
 const base=await approved(h,c,input);
 const {id,customer,root}=base;
 const {service,signed}=virtualSigningHarness(h);
 const {runMainCarJobs}=await import('../src/maincar-orders/jobs');
 const where={orderId:id};
 const task=()=>h.db.electronicSigningTask.findFirstOrThrow({where:{...where,kind:'SUBSCRIPTION'}});
 const count=()=>h.db.bill.count({where});
 const job=()=>h.db.mainCarOrderJob.findUniqueOrThrow({where:{checkoutId_action:{checkoutId:id,action:'START_SIGNATURE'}}});
 const invoke=()=>runMainCarJobs(h.db,service,{only:id});
 let failedOnce=false;
 const savedStart=service.start.bind(service);
 service.start=async(...args)=>{
  if(!failedOnce){failedOnce=true;throw new Error('test provider timeout');}
  return savedStart(...args);
 };
 await invoke();
 assert.equal((await job()).phase,'RETRY');
 assert.equal(await count(),0);
 await h.db.mainCarOrderJob.update({where:{id:(await job()).id},data:{runAfter:new Date()}});
 await Promise.all([invoke(),invoke()]);
 const active=await task();
 assert.equal((await job()).phase,'DONE');
 assert.equal(await h.db.electronicSigningTask.count({where}),1);
 assert.equal(active.uploadStatus,'UPLOADED');
 assert.equal(await count(),0);
 await assert.rejects(h.db.serial((tx:any)=>activateElectronicSubscription(tx,active)));
 assert.equal(await count(),0);
 return {base,active,task,signed,service,invoke,count,where};
}

export async function archiveOne(h:any,c:any,input:any){
 const {base,active,task,signed,service,invoke,count,where}=await uploadOne(h,c,input);
 const {id,root,customer}=base;
 const actor=async(ownerId:string)=>{
  const account=await h.db.ownerESignAccount.findUniqueOrThrow({where:{ownerId}});
  return {kind:'OWNER',id:account.managerCustomerId,ownerId} as const;
 };
 for(const party of [{kind:'CUSTOMER' as const,id:c.id},await actor(active.ownerId),await actor(active.platformSubjectId)]){
  const before=await task();
  await service.sign(party,active.id,{...command(before.revision),sourceSha256:active.sourceSha256,accepted:true});
  const row=await h.db.electronicSigningParty.findFirstOrThrow({where:{taskId:active.id,subjectId:party.kind==='CUSTOMER'?c.id:party.ownerId}});
  assert.equal(await count(),0);
  signed.add(row.transactionId);
  await service.advance(active.id); // durable reconciliation, no manual sync
 }
 const done=await task();
 assert.equal(done.status,'ARCHIVED');
 await h.db.serial((tx:any)=>activateElectronicSubscription(tx,done));
 await invoke();
 const bills=await h.db.bill.findMany({where,orderBy:{sequence:'asc'}});
 assert.deepEqual(bills.map((b:any)=>[b.type,b.amount,b.status]),[['DEPOSIT',7799800,'PENDING'],['SUBSCRIPTION',3899900,'PENDING']]);
 assert.equal((await h.get(customer,c)).phase,'PENDING_PAYMENT');
 assert.equal((await h.get(root)).phase,'PENDING_PAYMENT');
 assert.equal(await h.db.usageAccount.count({where}),0);
 assert.equal(h.externalCalls,0);
 for(const who of [h.reviewer,c]){
  const basePath=who===c?'/customer':'/admin';
  const list=await h.get(basePath+'/luxury/maincar-requests',who);
  assert.equal(list.items.some((r:any)=>r.id===id),false,'technical binding must stay out of legacy application lists');
 }
 return {...base,bills,active};
}
