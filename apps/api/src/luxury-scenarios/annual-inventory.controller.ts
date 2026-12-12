import {Controller,Get,Inject,Query,Req} from '@nestjs/common';
import {Db} from '../common/db';
import {staffActor} from '../luxury-maincar/controller';
import {readAnnualInventory} from './annual-inventory-source';

@Controller()
export class LuxuryAnnualInventoryController{
 constructor(@Inject(Db) private readonly db:Db){}
 @Get('admin/luxury/inventory')
 inventory(@Req() req:unknown,@Query() query:unknown){
  return this.db.serial(async tx=>{
   await staffActor(tx,req,false);
   return readAnnualInventory(tx,query);
  });
 }
}
