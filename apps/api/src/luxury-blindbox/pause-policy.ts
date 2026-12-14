import {z} from 'zod';
import {key} from '../common/data';
import {ensure} from '../common/errors';
import type {segmentLedger} from './segment-policy';

export type PauseState='NONE'|'REQUESTED'|'ARRANGED'|'SUBMITTED'|'APPROVED'|'DECLINED'|'WITHDRAWN';
const base=z.object({revision:z.number().int().nonnegative().max(2147483646),
 sourceHash:z.string().regex(/^[a-f0-9]{64}$/),idempotencyKey:key.trim().min(8)}).strict();
const staff=base.extend({action:z.enum(['ARRANGE','APPROVE','DECLINE']),reason:z.string().trim().min(1).max(400)});
const customer=z.union([base.extend({action:z.enum(['REQUEST','WITHDRAW'])}),base.extend({action:z.literal('CONFIRM'),voluntary:z.literal(true)})]);
export function pauseInput(raw:unknown,operator:boolean){
 return operator?staff.parse(raw):customer.parse(raw);
}
export type PauseAction=ReturnType<typeof pauseInput>['action'];
export function pauseNext(state:PauseState,action:PauseAction,receipt:boolean,current:boolean):PauseState{
 const start=['NONE','DECLINED','WITHDRAWN'].includes(state);
 const awaiting=['REQUESTED','ARRANGED'].includes(state);
 if(current&&!receipt&&start&&action==='REQUEST')return 'REQUESTED';
 if(current&&!receipt&&state==='REQUESTED'&&action==='ARRANGE')return 'ARRANGED';
 if(current&&receipt&&(start||awaiting)&&action==='CONFIRM')return 'SUBMITTED';
 if(current&&receipt&&state==='SUBMITTED'&&action==='APPROVE')return 'APPROVED';
 if(awaiting||state==='SUBMITTED'){
  if(action==='WITHDRAW')return 'WITHDRAWN';
  if(action==='DECLINE')return 'DECLINED';
 }
 ensure(false,409,'BLIND_BOX_PAUSE_STATE','本段用车或暂停进度已变化，请重新核对');
}

function valid(ok:unknown):asserts ok{
 ensure(ok,409,'BLIND_BOX_PAUSE_SOURCE','请核对本段原签月费、实车收回与可用时长');
}

// An integer count of paid months is not a count of months actually consumed.
// No debit, release of deposit or new reservation is authorized by this view.
export function pauseNumbers(ledger:ReturnType<typeof segmentLedger>,paidFen:number){
 valid(ledger.segments.length===1);
 const s=ledger.segments[0];
 const monthlyFen=paidFen/s.reservedMonths;
 valid(Number.isSafeInteger(paidFen)&&Number.isSafeInteger(monthlyFen)&&monthlyFen>0);
 if(ledger.expired||!s.voluntary||s.flags.length||s.returned===null||s.first===null)return null;
 const used=s.months.filter(m=>m.from<s.returned!).length;
 const balance=ledger.total-used;
 valid(used===s.voluntary.used&&balance===s.voluntary.balance&&used>=1&&used<=s.reservedMonths);
 const last=s.months[used-1];
 if(balance===0||last.allowance===null||last.serviceDays===null)return null;
 valid(s.months.every((m,i)=>i>=used?m.state==='UNUSED':
  m.state==='FULL'||i===used-1&&m.state==='PARTIAL'));
 const paidUnusedMonths=s.reservedMonths-used;
 return {used,balance,paidUnusedMonths,monthlyFen,paidFen,consumedRentFen:monthlyFen*used,
  heldRentFen:monthlyFen*paidUnusedMonths,depositReview:used>=ledger.minimum,returnedAt:s.returned,
  expiresAt:ledger.expiresAt,usedDays:last.serviceDays,monthDays:last.days,
  partial:last.state==='PARTIAL',allowance:last.allowance};
}
