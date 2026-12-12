import {Inject,Injectable,Logger,type OnModuleDestroy,type OnModuleInit} from '@nestjs/common';
import {Db} from '../common/db';
import {sweepDesignationOffers} from './designation-offers';
import {sweepExpiredBlindBoxCapacity} from './reservations-service';

@Injectable()
export class LuxuryBlindBoxReservationExpiry implements OnModuleInit,OnModuleDestroy{
 private readonly logger=new Logger(LuxuryBlindBoxReservationExpiry.name);
 private timer?:ReturnType<typeof setInterval>;
 private running=false;
 private after?:string;
 private offerAfter?:string;

 constructor(@Inject(Db) private readonly db:Db){}

 onModuleInit(){
  if(process.env.NODE_ENV==='test'||process.env.LUXURY_BLIND_BOX_RESERVATION_EXPIRY_ENABLED!=='true')return;
  this.timer=setInterval(()=>void this.tick(),60_000);
  this.timer.unref();
 }
 onModuleDestroy(){
  if(this.timer)clearInterval(this.timer);
 }

 private async tick(){
  if(this.running)return;
  this.running=true;
  try{
   const result=await sweepExpiredBlindBoxCapacity(this.db,this.after);
   this.after=result.after;
   if(result.failedIds.length)this.logger.warn('盲盒档期预留到期处理待核对 '+result.failedIds.join(', '));
  }catch{
   this.logger.warn('盲盒档期预留到期队列读取失败');
  }
  try{
   const offers=await sweepDesignationOffers(this.db,this.offerAfter);
   this.offerAfter=offers.after;
   if(offers.failedIds.length)this.logger.warn('指定换车预留到期处理待核对 '+offers.failedIds.join(', '));
  }catch{
   this.logger.warn('指定换车预留到期队列读取失败');
  }finally{
   this.running=false;
  }
 }
}
