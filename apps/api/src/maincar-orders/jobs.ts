import {Injectable,Inject,OnModuleInit,OnModuleDestroy} from '@nestjs/common';
import {CustomerESignOnboardingService} from '../esign/customer-esign-onboarding.service';
import type {Accounts} from './identity';
import {retryAssignments} from './delivery';
import {randomUUID} from 'node:crypto';
import {Db} from '../common/db';
import {audit,hash} from '../common/data';
import {ensure} from '../common/errors';
import {ElectronicDocumentService} from '../electronic-documents/service';
import {lockCheckout,expireOne,pending} from './reservations';
import {MainCarJobBatch,type JobCursors} from './job-batch';
import {withdrawDirect} from './signing-expiry';
import {requireCurrentStaff} from '../auth/staff-session';
import {requireOrderSigning,reviewGrant,signingReviewScope} from './signing-review';

type Signing=Pick<ElectronicDocumentService,'start'|'prepare'>;
const runStates=['PENDING','RETRY','RUNNING'];
const leaseMs=180000;
async function startSignature(db:Db,signing:Signing,reference:{id:string;checkoutId:string}){
 const {id,checkoutId}=reference;
 const leaseKey=randomUUID();
 const claim=await db.serial(async tx=>{
  const row=await lockCheckout(tx,checkoutId);
  const now=new Date();
  if(row.phase!=='APPROVED'||row.orderId!==checkoutId||!row.reviewedBy||row.expiresAt<=now){
   await tx.mainCarOrderJob.updateMany({where:{id,phase:{in:runStates},runAfter:{lte:now}},
    data:{phase:'BLOCKED',leaseKey:null,lastError:'MAINCAR_SIGNING_EXPIRED'}});
   return;
  }
  if(process.env.LUXURY_MAINCAR_TRANSACTIONS_ENABLED!=='true'&&!reviewGrant(row,row.reviewedBy,now))return;
  const claimed=await tx.mainCarOrderJob.updateMany({where:{id,phase:{in:runStates},runAfter:{lte:now}},
   data:{leaseKey,attempts:{increment:1},phase:'RUNNING',runAfter:new Date(+now+leaseMs)}});
  if(!claimed.count)return;
  return {reviewer:row.reviewedBy,orderId:row.id};
 });
 if(!claim)return;
 let error:string|null=null;
 try{
  const checkLease=()=>db.serial(async tx=>{
   const row=await lockCheckout(tx,checkoutId);
   ensure(row.phase==='APPROVED'&&row.orderId===checkoutId&&row.reviewedBy===claim.reviewer&&row.expiresAt>new Date(),409,'MAINCAR_SIGNING_EXPIRED','签约预留或审核人已变化');
   requireOrderSigning(row,claim.reviewer);
   const actor=await tx.adminUser.findUniqueOrThrow({where:{id:claim.reviewer}});
   await requireCurrentStaff(tx,actor,'orders',true);
   await requireCurrentStaff(tx,actor,'electronic-documents',true);
   ensure(actor.role==='ADMIN'||actor.role==='OPERATIONS',403,'FORBIDDEN','原审核人已无签约权限');
   const order=await tx.order.findUniqueOrThrow({where:{id:checkoutId}});
   ensure(order.businessKind==='LUXURY_MAINCAR'&&order.status==='AWAITING_SIGNATURE',409,'ORDER_STATE','签约状态已变化');
  });
  await checkLease();
  const actor={kind:'ADMIN' as const,id:claim.reviewer};
  const task=await signing.prepare(actor,{kind:'SUBSCRIPTION',resourceId:checkoutId,revision:0,idempotencyKey:hash([id,'prepare'])});
  const pending=await db.electronicSigningTask.findUniqueOrThrow({where:{id:task.id}});
  ensure(pending.orderId===checkoutId&&pending.kind==='SUBSCRIPTION',409,'MAINCAR_TASK_MISMATCH','签署任务不属于本单');
  if(pending.uploadStatus!=='UPLOADED'&&pending.status!=='ARCHIVED'){
   const leased=await db.mainCarOrderJob.findFirst({where:{id,phase:'RUNNING',leaseKey,runAfter:{gt:new Date()}}});
   ensure(leased,409,'SIGNATURE_LEASE','发起签约任务已交由其他工作进程处理');
   await checkLease();
   await signing.start(actor,task.id,{revision:pending.revision,idempotencyKey:hash([id,'start',pending.revision])});
  }
  const after=await db.electronicSigningTask.findUniqueOrThrow({where:{id:task.id}});
  ensure(after.uploadStatus==='UPLOADED'||after.status==='ARCHIVED',409,'SIGNATURE_PENDING','签约发起等待渠道核实');
 }catch(e:any){
  const code=e.getResponse?.()?.error?.code;
  error=typeof code==='string'&&/^[A-Z0-9_]{1,80}$/.test(code)?code:'SIGNATURE_START_FAILED';
 }
 await db.serial(async tx=>{
  const job=await tx.mainCarOrderJob.findFirst({where:{id,leaseKey,phase:'RUNNING'}});
  if(!job)return;
  const phase=error?'RETRY':'DONE';
  await tx.mainCarOrderJob.update({where:{id,leaseKey},data:{phase,leaseKey:null,lastError:error,
   runAfter:new Date(Date.now()+Math.min(900,10*2**Math.min(7,job.attempts))*1000)}});
  if(!error||job.attempts===1||job.lastError!==error)
   await audit(tx,'maincar-orders',error?'SIGNATURE_RETRY':'SIGNATURE_STARTED','maincar-orders',checkoutId,{attempt:job.attempts,error},'SYSTEM');
 });
}

export async function runMainCarJobs(db:Db,signing?:Signing,opts:{only?:string;accounts?:Accounts;cursors?:JobCursors}={}){
 const scope=opts.only?{id:opts.only}:{};
 const now=new Date(),batch=new MainCarJobBatch(opts.only?undefined:opts.cursors??{});
 await batch.run('review',30,page=>db.mainCarCheckout.findMany({
  where:{...scope,phase:{in:pending},expiresAt:{lte:now}},orderBy:[{expiresAt:'asc'},{id:'asc'}],select:{id:true},...page
 }),row=>db.serial(async tx=>expireOne(tx,await lockCheckout(tx,row.id),now)));
 await retryAssignments(db,opts.only,opts.accounts,batch);
 await batch.run('unsigned',40,page=>db.mainCarCheckout.findMany({
  where:{...scope,phase:'APPROVED',reason:'',expiresAt:{lte:now},order:{is:{status:'AWAITING_SIGNATURE'}}},
  orderBy:[{expiresAt:'asc'},{id:'asc'}],select:{id:true},...page
 }),row=>db.serial(async tx=>{
  const current=await lockCheckout(tx,row.id);
  if(current.phase==='APPROVED')await withdrawDirect(tx,current,now);
 }));
 const enabled=process.env.LUXURY_MAINCAR_TRANSACTIONS_ENABLED==='true';
 const target=enabled?opts.only:signingReviewScope(now)?.checkoutId;
 if(signing&&(enabled||target&&(!opts.only||opts.only===target))){
  await batch.run<{id:string;checkoutId:string}>('signature',8,page=>db.mainCarOrderJob.findMany({
   where:{...(target?{checkoutId:target}:{}),phase:{in:runStates},action:'START_SIGNATURE',runAfter:{lte:now}},
   orderBy:[{runAfter:'asc'},{id:'asc'}],select:{id:true,checkoutId:true},...page
  }),item=>startSignature(db,signing,item));
 }
 batch.finish();
}

@Injectable()
export class MainCarOrderScheduler implements OnModuleInit,OnModuleDestroy {
 private readonly cursors:JobCursors={};
 private pending?:Promise<void>;
 private timer?:NodeJS.Timeout;
 constructor(@Inject(Db) private readonly db:Db,@Inject(ElectronicDocumentService) private readonly signing:ElectronicDocumentService,
  @Inject(CustomerESignOnboardingService) private readonly accounts:CustomerESignOnboardingService){}
 onModuleInit(){
  if(process.env.NODE_ENV==='test')return;
  const run=()=>{
   if(this.pending)return;
   this.pending=runMainCarJobs(this.db,this.signing,{accounts:this.accounts,cursors:this.cursors}).catch(()=>{console.error('主驾订单任务未全部完成，将自动重试');}).finally(()=>{this.pending=undefined;});
  };
  this.timer=setInterval(run,15000);this.timer.unref();run();
 }
 async onModuleDestroy(){if(this.timer)clearInterval(this.timer);await this.pending;}
}
