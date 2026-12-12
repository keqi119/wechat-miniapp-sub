import {Controller, Get, Inject, Query, Req} from '@nestjs/common';
import {z} from 'zod';
import {Db} from '../common/db';
import {customerScope} from '../luxury-maincar/controller';
import {readLuxuryPoints} from './persistence';

const numberQuery = z.string().regex(/^[1-9]\d*$/).transform(Number);
const historyPage = z.object({
  beforeRevision: numberQuery.pipe(z.number().int().max(2_147_483_647)).optional(),
  limit: numberQuery.pipe(z.number().int().max(50)).optional(),
}).strict();

@Controller('customer/luxury/points')
export class LuxuryPointsController {
  constructor(@Inject(Db) private readonly db: Db) {}

  @Get()
  read(@Query() query: unknown, @Req() request: unknown) {
    const page = historyPage.parse(query);
    return this.db.serial(async tx => {
      const {customerId} = await customerScope(tx, request);
      return readLuxuryPoints(tx, customerId, new Date(), page);
    });
  }
}
