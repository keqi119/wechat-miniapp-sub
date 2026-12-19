import type {Bill,Order,Prisma} from '@prisma/client';
import {ensure} from '../common/errors';
import {luxuryAppId} from '../business-scope/policy';
import {requireSignedDraw} from './r4-contract';
import {drawPosting,drawPostingBalances} from './maturity-receipt';
import {drawTerminalBill,drawExitBill,drawMinimumBill} from './maturity-posting';
import {flexRule} from './flex-policy';

export async function guardDrawMinimum(tx:Prisma.TransactionClient,bill:Bill,order:Order,at:Date){
 ensure(order.businessKind==='LUXURY_BLIND_BOX'&&order.originAppId===luxuryAppId&&order.status==='SETTLING'&&
  order.customerId===bill.customerId&&order.id===bill.orderId&&drawTerminalBill(bill.type)&&bill.status==='PENDING',
  409,'DRAW_MINIMUM_ORDER','请核对抽卡订阅结算订单');
 const signed=await requireSignedDraw(tx,order.id),post=await drawPosting(tx,order.id);
 ensure(post&&signed.ruleVersionId===flexRule&&post.source.contractId===signed.contractId&&post.source.packageHash===signed.packageHash&&
  signed.customerId===order.customerId&&post.row.chargeBillId===bill.id&&bill.type===(post.source.amounts.termination?drawExitBill:drawMinimumBill)&&
  bill.amount===post.source.amounts.chargeFen&&+at>=post.source.postedAt,
  409,'DRAW_MINIMUM_SOURCE','本笔补差与原确认记录不一致');
 const balance=await drawPostingBalances(tx,post);
 ensure(balance.unpaidFen>0&&balance.unpaidFen+bill.paidAmount===post.source.amounts.balanceDueFen,
  409,'DRAW_MINIMUM_BALANCE','本笔补差没有待付余额或已有核销记录');
}
