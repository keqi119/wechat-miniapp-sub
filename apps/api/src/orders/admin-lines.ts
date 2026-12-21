import {z} from 'zod';
import {Prisma} from '@prisma/client';

export const orderLine=z.enum(['ev','maincar','draw','legacy','unclassified']);
const kinds={ev:'STANDARD_SUBSCRIPTION',maincar:'LUXURY_MAINCAR',draw:'LUXURY_BLIND_BOX',legacy:'LUXURY_LEGACY'};
type Line=z.infer<typeof orderLine>;

// A legacy record without a confirmed business kind cannot be classified from
// its car, origin app, product title or today's catalogue.
export function applicationLineFilter(value:unknown){
 const line=orderLine.parse(value);
 return line==='unclassified'?{OR:[{businessKind:null},{businessKind:{notIn:Object.values(kinds)}}]}:{businessKind:kinds[line]};
}
export function orderLineFilter(line?:Line){
 if(!line)return Prisma.empty;
 return line==='unclassified'
  ?Prisma.sql`AND (o."businessKind" IS NULL OR o."businessKind" NOT IN (${Prisma.join(Object.values(kinds))}))`
  :Prisma.sql`AND o."businessKind"=${kinds[line]}`;
}
