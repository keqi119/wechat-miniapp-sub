import type {Prisma} from '@prisma/client';
import {canonicalHash} from '../customers/types';
import {flexAccount} from '../luxury-blindbox/flex-account';
import type {pauseLog} from '../luxury-blindbox/flex-pause-events';
import {flexMillis,flexRule} from '../luxury-blindbox/flex-policy';
import {terminalCash} from '../luxury-blindbox/maturity-cash';
import {drawPosting} from '../luxury-blindbox/maturity-receipt';
import type {DrawUse} from '../luxury-blindbox/segment-source';
import {closureMeters} from '../luxury-blindbox/terminal-meter';
import {monthSource,type BaseRentFunds} from './rent-service-funds';
import type {DrawTerminal} from './rent-service-month';

// A pause or a mere expiry date cannot be used to pay out the unpaid
// remainder of the service month. Replay the immutable closing statement,
// all handbacks and the verified cash receipts before recognizing the tail.
export async function drawTerminalRent(tx:Prisma.TransactionClient,proof:DrawUse,at:Date,
 log:Awaited<ReturnType<typeof pauseLog>>,month:number){
 const {order,signed}=proof;
 monthSource(signed.ruleVersionId===flexRule&&order.status==='COMPLETED'&&!order.currentAssignmentId);
 const post=await drawPosting(tx,order.id);
 monthSource(post&&post.row.executedAt&&post.row.executedAt<=at);
 const basis=post.ctx.basis,amounts=post.source.amounts,bill=basis.rent.find(b=>b.sequence===month);
 const ledger=await flexAccount(tx,proof,at,false,log,true);
 const used=ledger.segments[0].months.at(-1),b=ledger.balance;
 monthSource(used&&bill&&bill.amount===amounts.monthlyFen&&month===used.month&&month===b.paidMonths&&
  used.usedMs>0&&used.usedMs<flexMillis.period&&amounts.usedMs===b.usedMs&&
  (log.last?.eventHash??null)===basis.pauseHash&&b.firstAt===basis.firstAt&&b.expiresAt===basis.expiresAt&&
  (amounts.termination?basis.lastMonth?.billId===bill.billId:b.state==='EXPIRED'));
 const meter=await closureMeters(tx,proof,ledger,post);
 monthSource(!meter.reason);
 const cash=await terminalCash(tx,post);
 monthSource(!cash.blockers.length);
 const due=await tx.refundObligation.findMany({where:{orderId:order.id,customerId:order.customerId,
  sourceId:post.row.id,sourceKind:'DRAW_EXIT_RENT'},select:{id:true,paymentId:true,amount:true}});
 const returnedFen=amounts.termination?.rentRefundFen??0;
 monthSource(due.every(d=>bill.paymentIds.includes(d.paymentId))&&
  due.reduce((n,d)=>n+d.amount,0)===returnedFen);
 const terminal:DrawTerminal={kind:amounts.termination?'EXIT':'EXPIRED',usedMs:used.usedMs,returnedFen,
  postHash:post.row.sourceHash,proofHash:canonicalHash({meter:meter.hash,cash:cash.hash,receipt:post.h.last!.eventHash})};
 return {terminal,due:new Map(due.map(d=>[d.id,d.paymentId])),verify(funds:BaseRentFunds){
  monthSource(funds.billId===bill.billId&&funds.grossFen===bill.amount);
  if(funds.verified)monthSource(funds.payments.length===bill.paymentIds.length&&
    funds.payments.every(p=>p.kind==='CASH'&&bill.paymentIds.includes(p.paymentId)));
 }};
}
