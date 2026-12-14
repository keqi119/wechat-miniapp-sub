import type {Prisma} from '@prisma/client';
import {ensure} from '../common/errors';
import {flexAccount} from './flex-account';
import {pauseLog} from './flex-pause-events';
import {flexRule} from './flex-policy';
import {verifiedDrawUse} from './segment-source';

// The initial supply reservation only covers the first car. Derive the
// contract horizon from delivery evidence, never the current month's invoice.
export async function designationLimits(tx:Prisma.TransactionClient,orderId:string,custodyId:string,now:Date){
 const proof=await verifiedDrawUse(tx,orderId,now);
 const c=proof.custodies.at(-1);
 ensure(proof.signed.ruleVersionId===flexRule&&c&&c.id===custodyId&&!c.returnedAt&&
  c.assignmentId===proof.order.currentAssignmentId,409,'BLIND_BOX_DESIGNATED_CUSTODY','请核对本单当前用车记录');
 const history=await pauseLog(tx,proof);
 const {balance}=await flexAccount(tx,proof,now,false,history);
 if(balance.state!=='ACTIVE'||!balance.paidLeftMs||balance.unpaidUsedMs||!balance.expiresAt)return null;
 const end=Math.min(+c.segmentEndAt,history.plan?.plannedAt??Infinity);
 if(end<=+now)return null;
 return {paidUntil:new Date(Math.min(+now+balance.paidLeftMs,balance.expiresAt)),
  contractEndAt:new Date(balance.expiresAt),segmentEndAt:new Date(end)};
}
