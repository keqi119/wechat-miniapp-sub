import {Controller, Get, Inject, Param, Query, Req} from '@nestjs/common';
import type {Prisma} from '@prisma/client';
import {z} from 'zod';
import {Db} from '../common/db';
import {ensure} from '../common/errors';
import {staffActor} from '../luxury-maincar/controller';
import {distanceSource} from '../luxury-scenarios/source-readiness';
import {designatedOptionsQuery,designatedPreviewQuery,designatedPreview,readDesignatedAvailability} from './designated-preview';
import {readBlindBoxCustodies} from './custody-service';
import {initialId} from './initial-input';
import {previewRetentionRent} from './rotation-pricing';
import {readEffectiveRotationDeadline,retentionWindow} from './retention-policy';

const instant = z.iso.datetime({offset:true}).transform(value => Date.parse(value));
const querySchema = z.object({startsAt: instant, endsAt: instant}).strict();

export async function requireRetentionEstimateWindow(tx:Prisma.TransactionClient,
  custody:{id:string;rotationDueAt:Date;segmentEndAt:Date},startsAt:number,endsAt:number,now:Date){
  const deadline=await readEffectiveRotationDeadline(tx,custody);
  const prior=await tx.luxuryBlindBoxRetention.findMany({where:{custodyId:custody.id,
    status:{in:['AWAITING_SIGNATURE','EFFECTIVE','REVIEW']}},select:{startsAt:true,endsAt:true}});
  retentionWindow(now,new Date(startsAt),new Date(endsAt),deadline,custody.segmentEndAt,prior);
}

@Controller('admin/luxury/blind-box/orders')
export class LuxuryBlindBoxRotationQuoteController {
  constructor(@Inject(Db) private readonly db: Db) {}

  @Get(':orderId/custodies/:custodyId/designated-options')
  designatedOptions(@Param('orderId') orderId:string,@Param('custodyId') custodyId:string,@Query() query:unknown,@Req() request:unknown){
    return this.db.serial(async tx=>{
      await staffActor(tx,request,false);
      const input=designatedOptionsQuery.parse(query);
      const {common,items}=await readDesignatedAvailability(tx,initialId.parse(orderId),initialId.parse(custodyId),input,new Date());
      return {...common,items};
    });
  }

  @Get(':orderId/custodies/:custodyId/designated-preview')
  designatedPreview(@Param('orderId') orderId:string,@Param('custodyId') custodyId:string,@Query() query:unknown,@Req() request:unknown){
    return this.db.serial(async tx=>{
      const actor=await staffActor(tx,request,false);
      const input=designatedPreviewQuery.parse(query);
      const evidence=await distanceSource(tx,input.distanceEvidenceId,actor.id);
      const options=await readDesignatedAvailability(tx,initialId.parse(orderId),initialId.parse(custodyId),input,new Date());
      return designatedPreview(options,input,evidence);
    });
  }

  @Get(':orderId/custodies/:custodyId/retention-preview')
  preview(@Param('orderId') orderId: string, @Param('custodyId') custodyId: string, @Query() query: unknown, @Req() request: unknown) {
    return this.db.serial(async tx => {
      await staffActor(tx, request, false);
      const {startsAt, endsAt} = querySchema.parse(query);
      const id = initialId.parse(custodyId);
      const custodies = await readBlindBoxCustodies(tx, initialId.parse(orderId));
      const custody = custodies.find(row => row.id === id);
      ensure(custody, 404, 'BLIND_BOX_CUSTODY_NOT_FOUND', '本单没有该笔实际交付记录');
      ensure(!custody.returnedAt, 409, 'BLIND_BOX_ALREADY_RETURNED', '该车已实际归还，请核对当前用车记录');
      ensure(startsAt >= +custody.rotationDueAt && endsAt > startsAt && endsAt <= +custody.segmentEndAt, 400,
        'BLIND_BOX_RETENTION_WINDOW', '拟留用起点须在本车轮换截止时刻或之后，终点须在有效用车段及合同届满前或届满时');
      await requireRetentionEstimateWindow(tx,custody,startsAt,endsAt,new Date());
      const preview = previewRetentionRent({vehicleId:custody.vehicleId, handoverId:custody.deliveryHandoverId,
        deliveredAt:+custody.deliveredAt, serviceEndAt:+custody.segmentEndAt, returnedAt:null}, startsAt, endsAt);
      return {orderId, custodyId:id, vin:custody.vin, ...preview};
    });
  }
}
