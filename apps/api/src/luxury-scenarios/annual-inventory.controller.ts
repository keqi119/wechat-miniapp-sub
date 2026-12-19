import {reviewVehicleMonth} from '../luxury-maincar/model-supply';
import {readVehicleSchedule} from '../vehicles/schedule';
import type {StaffActor} from '../auth/staff.types';
import {changeVehicleSupply,readVehicleSupply} from '../vehicles/luxury-supply';
import {Body,Controller,Get,Inject,Param,Post,Query,Req} from '@nestjs/common';
import {Db} from '../common/db';
import {staffActor} from '../luxury-maincar/controller';
import {readAnnualInventory} from './annual-inventory-source';

@Controller()
export class LuxuryAnnualInventoryController{
 constructor(@Inject(Db) private readonly db:Db){}
 @Get('admin/luxury/inventory/vehicles/:id/first-month')
 firstMonth(@Param('id') id:string,@Req() req:unknown,@Query() query:unknown){
  return this.db.serial(async tx=>reviewVehicleMonth(tx,await staffActor(tx,req,false),id,query));
 }
 @Get('admin/luxury/inventory/vehicles/:id/supply')
 supply(@Param('id') id:string,@Req() req:{admin:StaffActor}){
  return this.db.serial(tx=>readVehicleSupply(tx,req.admin,id));
 }
 @Post('admin/luxury/inventory/vehicles/:id/supply')
 changeSupply(@Param('id') id:string,@Req() req:{admin:StaffActor},@Body() body:unknown){
  return this.db.serial(tx=>changeVehicleSupply(tx,req.admin,id,body));
 }
 @Get('admin/vehicles/:id/schedule')
 schedule(@Param('id') id:string,@Req() req:{admin:StaffActor},@Query() query:unknown){
  return this.db.serial(tx=>readVehicleSchedule(tx,req.admin,id,query));
 }
 @Get('admin/luxury/inventory')
 inventory(@Req() req:unknown,@Query() query:unknown){
  return this.db.serial(async tx=>{
   await staffActor(tx,req,false);
   return readAnnualInventory(tx,query);
  });
 }
}
