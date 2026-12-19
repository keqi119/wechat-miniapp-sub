import {Prisma} from '@prisma/client';
import type {Db} from '../common/db';

type Command='checkout'|'rotation'|'late'|'retention'|'advance';
export type BillCollision=Prisma.PrismaClientKnownRequestError;

export async function checkRecoveredBill(tx:Prisma.TransactionClient,race:BillCollision,
 data:{id:string|null;orderId:string;customerId:string;type:string;amount:number;idempotencyKey:string;sequence?:number}){
 if(!data.id||!await tx.bill.findFirst({where:{...data,id:data.id},select:{id:true}}))throw race;
}

function billingCollision(error:unknown,command:Command):error is BillCollision{
 if(!(error instanceof Prisma.PrismaClientKnownRequestError)||error.code!=='P2002')return false;
 const target=error.meta?.target;
 if(!Array.isArray(target))return false;
 const key=(...fields:string[])=>target.length===fields.length&&fields.every(field=>target.includes(field));
 const model=error.meta?.modelName;
 if(model==='Bill')return key('orderId','type','sequence')||key('orderId','idempotencyKey');
 if(command==='late')return model==='LuxuryBlindBoxDesignationLate'&&(key('checkoutId')||key('returnId'));
 if(command==='retention')return model==='LuxuryBlindBoxRetentionSettlement'&&key('custodyId');
 if(command==='advance')return model==='LuxuryDrawAdvance'&&
  (key('orderId','sequence')||key('customerId','appId','idempotencyKey'));
 if(command==='rotation')return model==='LuxuryBlindBoxRotationSettlement'&&key('custodyId');
 return model==='LuxuryBlindBoxDesignationCheckout'&&
  (key('offerId')||key('signingId')||key('customerId','appId','idempotencyKey'));
}

// A serializable snapshot taken before the order lock can miss the winner.
// Re-enter the same access and source checks once. If there is no matching
// record, the command must rethrow the conflict before doing any writes.
export async function runBillingCommand<T>(db:Pick<Db,'serial'>,command:Command,
 operation:(tx:Prisma.TransactionClient,prior?:BillCollision)=>Promise<T>){
 try{return await db.serial(tx=>operation(tx));}
 catch(error){
  if(!billingCollision(error,command))throw error;
  return db.serial(tx=>operation(tx,error));
 }
}
