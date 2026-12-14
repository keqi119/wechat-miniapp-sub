import {HttpException,Inject,Injectable,Logger,type OnModuleDestroy,type OnModuleInit} from '@nestjs/common';
import type {Prisma} from '@prisma/client';
import {luxuryAppId} from '../business-scope/policy';
import {audit} from '../common/data';
import {Db} from '../common/db';
import {drawRules} from './draw-release';
import {blindBoxKind} from './reservations';
import {publishRotationNotice} from './rotation-notices';
import {rotationProof} from './rotation-policy';

type Item={id:string;orderId:string};
type Batch={after:string|undefined;failed:number};
type Queue={list:(after:string|undefined,limit:number)=>Promise<Item[]>;check:(item:Item)=>Promise<void>};
export const rotationScanEnabled=(env:string|undefined,enabled:string|undefined)=>env!=='test'&&enabled==='true';

export async function scanRotationBatch(queue:Queue,after?:string,limit=24):Promise<Batch>{
 const rows=await queue.list(after,limit);
 let failed=0;
 for(const row of rows){
  try{await queue.check(row);}catch{failed++;}
 }
 return {after:rows.length===limit?rows[rows.length-1]?.id:undefined,failed};
}

export class RotationSweep{
 private running=false;
 private after?:string;
 constructor(private readonly execute:(after?:string)=>Promise<Batch>){}
 async run(){
  if(this.running)return;
  this.running=true;
  try{
   const batch=await this.execute(this.after);
   this.after=batch.after;
   return batch;
  }finally{this.running=false;}
 }
}

export function lostRotationSupply(error:unknown){
 if(!(error instanceof HttpException)||error.getStatus()!==409)return false;
 const code=(error.getResponse() as {error?:{code?:string}})?.error?.code;
 return code==='BLIND_BOX_HOLD_CHANGED'||code==='BLIND_BOX_HOLD_REQUIRED'||code==='BLIND_BOX_NO_STOCK';
}

const live={appId:luxuryAppId,ruleVersionId:{in:[...drawRules]},status:'READY',sourceKey:{startsWith:'rotation:'},
 order:{businessKind:blindBoxKind,status:'ACTIVE',originAppId:luxuryAppId},contract:{status:'SIGNED'}} satisfies Prisma.LuxuryBlindBoxAllocationWhereInput;

// Replay only an approved handover. The scan cannot invent a time, location, hold or receipt.
export async function checkRotationDisclosure(tx:Prisma.TransactionClient,item:Item,at:Date){
 try{
  await publishRotationNotice(tx,item.orderId,item.id,at);
 }catch(error){
  if(!lostRotationSupply(error))throw error;
  // The order lock from publishRotationNotice is held through this transaction.
  const row=await tx.luxuryBlindBoxAllocation.findFirst({where:{...live,...item,startsAt:{gte:at}}});
  if(!row)return;
  const {notice,...rest}=rotationProof.parse(row.readinessSnapshot);
  const removed=await tx.luxuryBlindBoxRotationNotice.updateMany({where:{
   allocationId:item.id,orderId:item.orderId,custodyId:rest.custodyId,withdrawnAt:null,
  },data:{withdrawnAt:at,withdrawalCode:'SUPPLY_LOST'}});
  if(!removed.count&&!notice)return;
  // An otherwise identical replacement stock must not revive an old acknowledgement request.
  await tx.luxuryBlindBoxAllocation.update({where:{id:row.id,revision:row.revision,status:'READY'},
   data:{readinessSnapshot:rest,revision:{increment:1}}});
  await audit(tx,'SYSTEM','BLIND_BOX_ROTATION_SUPPLY_LOST','luxury-blind-box-allocations',row.id,
   {orderId:item.orderId,custodyId:rest.custodyId,revision:row.revision,prior:notice??null},'SYSTEM');
 }
}

@Injectable()
export class LuxuryRotationNoticeScan implements OnModuleInit,OnModuleDestroy{
 private readonly logger=new Logger(LuxuryRotationNoticeScan.name);
 private timer?:ReturnType<typeof setInterval>;
 private closed=false;
 private readonly sweep=new RotationSweep(async after=>scanRotationBatch({
  list:(cursor,take)=>this.db.luxuryBlindBoxAllocation.findMany({
   where:{...live,startsAt:{gte:new Date()},...(cursor?{id:{gt:cursor}}:{})},
   orderBy:{id:'asc'},take,select:{id:true,orderId:true},
  }),
  check:async item=>{
   if(this.closed||!this.enabled())return;
   await this.db.serial(tx=>checkRotationDisclosure(tx,item,new Date()));
  },
 },after));
 constructor(@Inject(Db) private readonly db:Db){}
 private enabled(){return rotationScanEnabled(process.env.NODE_ENV,process.env.LUXURY_BLIND_BOX_TRANSACTIONS_ENABLED);}
 onModuleInit(){
  if(!this.enabled()||this.timer)return;
  this.timer=setInterval(()=>void this.tick(),60_000);
  this.timer.unref();
 }
 onModuleDestroy(){
  this.closed=true;
  if(this.timer)clearInterval(this.timer);
 }
 private async tick(){
  if(this.closed||!this.enabled())return;
  try{
   const batch=await this.sweep.run();
   if(batch?.failed)this.logger.warn('轮换通知待重试 '+batch.failed+' 条');
  }catch{this.logger.warn('轮换待办读取失败，下次从原位置重试');}
 }
}
