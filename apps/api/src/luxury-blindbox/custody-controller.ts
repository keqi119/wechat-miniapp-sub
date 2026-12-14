import {Body,Controller,Get,Inject,Param,Post,Req} from '@nestjs/common';
import {z} from 'zod';
import {allocationDocumentKinds} from './allocation-document-kinds';
import type {DrawCandidateSnapshot} from './draw';
import {Db} from '../common/db';
import {staffActor} from '../luxury-maincar/controller';
import {readBlindBoxCustodies,reconcileBlindBoxHandover} from './custody-service';
import {initialId} from './initial-input';
import {rotationProof} from './rotation-policy';
import {archivedRetention,custodyRotationView} from './retention-policy';
import {recordBlindBoxHandover} from './physical-handover';
import {flexRule} from './flex-policy';
import {requireSignedDraw} from './r4-contract';
import {requireCurrentStaff} from '../auth/staff-session';

const reconciliation=z.object({handoverId:initialId}).strict();
@Controller('admin/luxury/blind-box/orders/:id/handovers')
export class LuxuryBlindBoxHandoverController{
 constructor(@Inject(Db) private readonly db:Db){}
 @Post()
 record(@Param('id') id:string,@Req() request:unknown,@Body() body:unknown){
  return this.db.serial(async tx=>{
   const actor=await staffActor(tx,request,true);
   await requireCurrentStaff(tx,actor,'handovers');
   return recordBlindBoxHandover(tx,initialId.parse(id),actor.id,body);
  });
 }
}

@Controller('admin/luxury/blind-box/orders/:id/custody')
export class LuxuryBlindBoxCustodyController{
 constructor(@Inject(Db) private readonly db:Db){}

 @Get()
 list(@Param('id') id:string,@Req() request:unknown){
  return this.db.serial(async tx=>{
   await staffActor(tx,request,false);
   const scope=await requireSignedDraw(tx,initialId.parse(id));
   const items=await readBlindBoxCustodies(tx,id,scope);
   const confirmed=await tx.luxuryBlindBoxAllocation.findMany({where:{orderId:id,contractId:scope.contractId,customerId:scope.customerId,
    appId:scope.appId,status:'CONFIRMED',ruleVersionId:scope.ruleVersionId},orderBy:{createdAt:'desc'},
    select:{id:true,currentVehicleId:true,revision:true,draws:{orderBy:{revision:'desc'},take:1,select:{modelKey:true,candidateSnapshot:true}},
     handovers:{where:{blindBoxLeg:'DELIVERY',status:{not:'SUPERSEDED'}},
     select:{id:true,revision:true,status:true,responseReason:true},orderBy:{createdAt:'desc'},take:1}}});
   const cars=await tx.vehicle.findMany({where:{id:{in:confirmed.flatMap(model=>model.currentVehicleId?[model.currentVehicleId]:[])}},
    select:{id:true,vin:true,title:true,plateNumber:true}});
   const allocations=await tx.luxuryBlindBoxAllocation.findMany({where:{orderId:id,sourceKey:{in:items.map(c=>'rotation:'+c.id)}},
    select:{id:true,status:true,revision:true,startsAt:true,sourceKey:true,readinessSnapshot:true}});
   const bySource=new Map(allocations.map(row=>[row.sourceKey,row]));
   const booked=await tx.luxuryBlindBoxDesignation.findFirst({where:{orderId:id,customerId:scope.customerId,contractId:scope.contractId,
    status:'CONFIRMED'},select:{custodyId:true}});
   const effective=await tx.luxuryBlindBoxRetention.groupBy({by:['custodyId'],
    where:{orderId:id,customerId:scope.customerId,custodyId:{in:items.map(c=>c.id)},...archivedRetention},_max:{endsAt:true}});
   const deadlines=new Map(effective.map(r=>[r.custodyId,r._max.endsAt]));
   const [base,documents]=await Promise.all([
    tx.electronicSigningTask.findUniqueOrThrow({where:{contractId:scope.contractId},select:{ownerId:true}}),
    tx.electronicSigningTask.findMany({where:{orderId:id,customerId:scope.customerId,archiveVersion:{archive:{subjectType:'BLIND_BOX_ALLOCATION'}}},
     orderBy:{createdAt:'desc'},select:{id:true,status:true,revision:true,kind:true,archiveVersion:{select:{archive:{select:{subjectId:true}}}}}}),
   ]);
   const stay=scope.ruleVersionId===flexRule?await tx.luxuryDrawStay.findFirst({where:{orderId:id,appId:scope.appId,
    customerId:scope.customerId},orderBy:{revision:'desc'},select:{action:true,source:true}}):null;
   const pending=stay?.action==='REQUEST'?stay.source as {custodyId:string;startsAt:number}:null;
   const pendingStay=pending&&items.some(row=>row.id===pending.custodyId&&!row.returnedAt)&&pending.startsAt>=Date.now()?
    pending.custodyId:null;
   return {...(scope.ruleVersionId===flexRule?{pendingStay}:{}),confirmed:confirmed.flatMap(row=>{
    const car=cars.find(vehicle=>vehicle.id===row.currentVehicleId);
    const draw=row.draws[0],snapshot=draw?.candidateSnapshot as unknown as DrawCandidateSnapshot|undefined;
    const drawn=snapshot?.items.find(i=>i.key===draw?.modelKey)?.vehicles.find(v=>v.vehicleId===row.currentVehicleId);
    return car?[{id:row.id,revision:row.revision,vehicle:car,delivery:row.handovers[0]??null,
     requiredDocuments:drawn?allocationDocumentKinds(base.ownerId,drawn.lessorId):[],
     documents:documents.filter(d=>d.archiveVersion.archive.subjectId===row.id).map(({archiveVersion,...d})=>d)}]:[];
   }),items:items.map(source=>{
    const c=booked?.custodyId===source.id?{...source,exchangeBooked:true}:source;
    const row=bySource.get('rotation:'+c.id);
    const deadline=deadlines.get(c.id)??c.rotationDueAt;
    if(!row)return {...c,...custodyRotationView(c,deadline,null)};
    const proof=rotationProof.parse(row.readinessSnapshot);
    const rotation={id:row.id,status:row.status,revision:row.revision,exchangeAt:row.startsAt,handoverLocation:proof.handoverLocation,
     receivedAt:proof.notice?.receivedAt??null,timely:proof.notice?.timely??null};
    return {...c,...custodyRotationView(c,deadline,rotation)};
   })};
  });
 }

 @Post('reconcile')
 reconcile(@Param('id') id:string,@Body() body:unknown,@Req() request:unknown){
  return this.db.serial(async tx=>{
   const actor=await staffActor(tx,request,true);
   return reconcileBlindBoxHandover(tx,initialId.parse(id),reconciliation.parse(body).handoverId,actor.id);
  });
 }
}
