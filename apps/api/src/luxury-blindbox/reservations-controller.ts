import {Body,Controller,Get,Inject,Param,Post,Req} from '@nestjs/common';
import {z} from 'zod';
import {Db} from '../common/db';
import type {BlindBoxReservation} from './reservations';
import {readStaffBlindBoxReservation,reserveBlindBoxCapacity} from './reservations-service';

const id=z.string().trim().min(1).max(128);
const instant=z.iso.datetime({offset:true}).transform(value=>new Date(value));
const reserveCommand=z.object({
 customerId:id,poolVersionId:id,packageHash:z.string().regex(/^[a-f0-9]{64}$/),vehicleId:id,segmentMonths:z.number().int().min(1).max(12),
 startsAt:instant,expiresAt:instant,idempotencyKey:z.string().trim().min(8).max(100),
}).strict();

function reservationDto(row:BlindBoxReservation){
 const {id,customerId,appId,status,revision,poolVersionId,packageHash,ruleVersionId,vehicleId,holdId,segmentMonths,startsAt,endsAt,expiresAt,orderId,allocationId}=row;
 return {id,customerId,appId,status,revision,poolVersionId,packageHash,ruleVersionId,vehicleId,holdId,segmentMonths,startsAt,endsAt,expiresAt,orderId,allocationId};
}

@Controller('admin/luxury/blind-box/reservations')
export class LuxuryBlindBoxReservationsController{
 constructor(@Inject(Db) private readonly db:Db){}

 @Post()
 async reserve(@Body() body:unknown,@Req() request:unknown){
  const {customerId,...input}=reserveCommand.parse(body);
  return reservationDto(await reserveBlindBoxCapacity(this.db,request,customerId,input));
 }

 @Get(':id')
 async details(@Param('id') reservationId:string,@Req() request:unknown){
  return reservationDto(await readStaffBlindBoxReservation(this.db,request,id.parse(reservationId)));
 }
}
