import {Body,Controller,Get,Inject,Optional,Param,Post,Query,Req,Res} from '@nestjs/common';
import {z} from 'zod';
import {Db} from '../common/db';
import {ensure} from '../common/errors';
import {customerScope} from '../luxury-maincar/controller';
import {confirmAllocation,drawAllocation,drawCommand,drawRound,publicCandidates} from './draw';
import {BLIND_BOX_POINTS,blindBoxDrawStore,retryDrawClockConflict,type BlindBoxPoints} from './store';
import {acknowledgeDisclosure,allocationDisclosure,presentDisclosure} from './allocation-disclosure';
import {streamFile} from '../files/storage';
import {audit} from '../common/data';
import {drawRules} from './draw-release';

const confirmInput=z.object({revision:z.number().int().nonnegative()}).strict();
function requireBlindBoxDrawEnabled(){
 ensure(process.env.LUXURY_BLIND_BOX_TRANSACTIONS_ENABLED==='true',503,'BLIND_BOX_TRANSACTIONS_DISABLED','盲盒配车暂未开放');
}

@Controller('customer/luxury/blind-box/allocations')
export class LuxuryBlindBoxController{
 constructor(@Inject(Db) private readonly db:Db,@Optional() @Inject(BLIND_BOX_POINTS) private readonly points?:BlindBoxPoints){}

 @Get(':id/candidates')
 candidates(@Param('id') id:string,@Query('round') query:unknown,@Req() request:unknown){
  requireBlindBoxDrawEnabled();
  const round=drawRound.parse(query);
  return this.db.serial(async tx=>{
   const owner=await customerScope(tx,request),disclosure=await publicCandidates(blindBoxDrawStore(tx,this.points),owner,id,round,new Date());
   if(await tx.luxuryBlindBoxAllocation.count({where:{id,customerId:owner.customerId,appId:owner.appId,ruleVersionId:{in:[...drawRules]}}})&&
    !await tx.auditLog.findFirst({where:{actorType:'CUSTOMER',actorId:owner.customerId,action:'BLIND_BOX_DRAW_DISCLOSED',
     resourceId:id,resourceType:'luxury-blind-box-allocations',data:{path:['fingerprint'],equals:disclosure.fingerprint}}})){
    await audit(tx,owner.customerId,'BLIND_BOX_DRAW_DISCLOSED','luxury-blind-box-allocations',id,disclosure,'CUSTOMER');
   }
   return disclosure;
  });
 }

 @Get(':id/disclosure')
 disclose(@Param('id') id:string,@Req() request:unknown){
  return this.db.serial(async tx=>presentDisclosure(tx,id,await customerScope(tx,request)));
 }
 @Get(':id/disclosure/files/:fileId')
 async policy(@Param('id') id:string,@Param('fileId') fileId:string,@Req() request:unknown,@Res() response:any){
  const file=await this.db.serial(async tx=>{
   const d=await allocationDisclosure(tx,id,await customerScope(tx,request));
   ensure(d.manifest.policies.some(p=>p.files.some(f=>f.id===fileId)),404,'NOT_FOUND');
   return tx.storedFile.findUniqueOrThrow({where:{id:fileId}});
  });
  return streamFile(file,response,{relativeToStorageRoot:true});
 }
 @Post(':id/acknowledge-disclosure')
 receipt(@Param('id') id:string,@Body() body:unknown,@Req() request:unknown){
  requireBlindBoxDrawEnabled();
  const input=z.object({acknowledged:z.literal(true),fingerprint:z.string().regex(/^[a-f0-9]{64}$/)}).strict().parse(body);
  return this.db.serial(async tx=>acknowledgeDisclosure(tx,id,await customerScope(tx,request),input.fingerprint));
 }

 @Post(':id/draw')
 draw(@Param('id') id:string,@Body() body:unknown,@Req() request:unknown){
  requireBlindBoxDrawEnabled();
  const input=drawCommand.parse(body);
  return retryDrawClockConflict(()=>this.db.serial(async tx=>
   drawAllocation(blindBoxDrawStore(tx,this.points),await customerScope(tx,request),id,input,new Date())));
 }

 @Post(':id/confirm')
 confirm(@Param('id') id:string,@Body() body:unknown,@Req() request:unknown){
  requireBlindBoxDrawEnabled();
  const input=confirmInput.parse(body);
  return this.db.serial(async tx=>confirmAllocation(blindBoxDrawStore(tx,this.points),await customerScope(tx,request),id,input.revision,new Date()));
 }
}
