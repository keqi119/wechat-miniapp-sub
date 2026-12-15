import {Inject,Injectable,Logger,type OnModuleDestroy,type OnModuleInit} from '@nestjs/common';
import {Db} from '../common/db';
import {deliverDrawExpiry,expiryCandidates} from './expiry-service';
import {rotationScanEnabled,RotationSweep,scanRotationBatch} from './rotation-notice-scan';

@Injectable()
export class LuxuryDrawExpiryScan implements OnModuleInit,OnModuleDestroy{
 private readonly logger=new Logger(LuxuryDrawExpiryScan.name);
 private timer?:ReturnType<typeof setInterval>;
 private closed=false;
 private readonly sweep=new RotationSweep(async after=>scanRotationBatch({
  list:(cursor,take)=>expiryCandidates(this.db,cursor,take),
  check:async item=>{
   if(this.closed||!this.enabled())return;
   await this.db.serial(tx=>deliverDrawExpiry(tx,item.orderId));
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
   if(batch?.failed)this.logger.warn('订阅到期提醒待重试 '+batch.failed+' 条');
  }catch{this.logger.warn('订阅到期列表读取失败，下次从原位置重试');}
 }
}
