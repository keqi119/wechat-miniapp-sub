import {z} from 'zod';
import {ensure} from '../common/errors';
import {canonicalHash} from '../customers/types';
import {rotationNoticeReceipt} from './rotation-policy';

const hour=3_600_000;
type DueWork={
 deadlineAt:Date;segmentEndAt:Date;returnedAt:Date|null;exchangeAt:Date|null;allocationStatus:string|null;
 issuedAt:Date|null;receivedAt:Date|null;timely:boolean|null;
};

// The operator queue expresses remaining work. It never infers financial responsibility.
export function rotationTask(f:DueWork,now:Date){
 if(f.returnedAt||f.deadlineAt>=f.segmentEndAt)return null;
 const noticeDueAt=new Date(+f.deadlineAt-72*hour);
 const arranged=f.allocationStatus&&f.allocationStatus!=='CANCELLED'&&f.exchangeAt;
 const received=f.receivedAt&&f.receivedAt<=now;
 const state=!arranged?'PLAN':f.allocationStatus==='CONFIRMED'?'AWAITING_RETURN':
  f.allocationStatus==='DRAWN'?'AWAITING_CONFIRMATION':now>arranged?'RESCHEDULE':
  received?'AWAITING_DRAW':f.issuedAt?'AWAITING_RECEIPT':'VERIFY';
 const inTime=received&&f.timely===true&&f.receivedAt&&f.receivedAt<=noticeDueAt&&arranged&&arranged<=f.deadlineAt;
 const risk=(arranged&&arranged>f.deadlineAt)||(!inTime&&(now>noticeDueAt||received))?'UNPROVEN':
  now>f.deadlineAt?'CHECK_RETURN':!inTime&&+noticeDueAt-+now<=24*hour?'DUE_SOON':'NONE';
 return {state,risk,noticeDueAt};
}

const id=z.string().min(1).max(128);
const digest=z.string().regex(/^[0-9a-f]{64}$/);
const content=z.object({
 orderId:id,customerId:id,appId:id,allocationId:id,custodyId:id,revision:z.number().int().nonnegative(),
 packageHash:digest,candidateFingerprint:digest,deadlineAt:z.iso.datetime(),exchangeAt:z.iso.datetime(),
 endsAt:z.iso.datetime(),handoverLocation:z.string().trim().min(1).max(300),
 items:z.array(z.object({key:id,label:z.string().min(1),years:z.array(z.number().int()).min(1),
  probability:z.object({numerator:z.literal(1),denominator:z.number().int().positive()})})).min(1),
}).strict();
type Source=Omit<z.infer<typeof content>,'deadlineAt'|'exchangeAt'|'endsAt'|'items'>&{
 deadlineAt:Date;exchangeAt:Date;endsAt:Date;
 items:{key:string;label:string;years:number[];probability:{numerator:number;denominator:number}}[];
};
export function rotationIssue(src:Source,at:Date){
 const {orderId,customerId,appId,allocationId,custodyId,revision,deadlineAt,exchangeAt,endsAt,candidateFingerprint}=src;
 const payload=content.parse({...src,deadlineAt:deadlineAt.toISOString(),exchangeAt:exchangeAt.toISOString(),endsAt:endsAt.toISOString()});
 ensure(at<=exchangeAt&&exchangeAt<endsAt&&payload.items.every(i=>i.probability.denominator===payload.items.length),
  409,'BLIND_BOX_ROTATION_NOTICE_STALE','请核对候选车型、可用日期和交接安排');
 return {orderId,customerId,appId,allocationId,custodyId,revision,deadlineAt,exchangeAt,
  noticeDueAt:new Date(+deadlineAt-72*hour),candidateFingerprint,issuedAt:at,contentHash:canonicalHash(payload),payload};
}
type Issued=Omit<ReturnType<typeof rotationIssue>,'payload'>&{id:string;payload:unknown;withdrawnAt:Date|null};
export function verifyRotationNotice(row:Issued){
 const data=content.safeParse(row.payload);
 ensure(data.success&&canonicalHash(data.data)===row.contentHash&&
  data.data.customerId===row.customerId&&data.data.appId===row.appId&&data.data.orderId===row.orderId&&
  data.data.allocationId===row.allocationId&&data.data.custodyId===row.custodyId&&data.data.revision===row.revision&&
  data.data.candidateFingerprint===row.candidateFingerprint&&+row.exchangeAt===Date.parse(data.data.exchangeAt)&&
  +row.deadlineAt===Date.parse(data.data.deadlineAt)&&+row.noticeDueAt===+row.deadlineAt-72*hour,
  409,'BLIND_BOX_NOTICE_MISMATCH','轮换通知与配车来源不一致，请重新核对');
 return data.data;
}

export function deliveryProof(row:Issued,at:Date){
 verifyRotationNotice(row);
 ensure(!row.withdrawnAt&&row.issuedAt<=at,409,'BLIND_BOX_ROTATION_NOTICE_STALE','本次通知已更新，请重新查看');
 const {timely}=rotationNoticeReceipt(at,row.noticeDueAt,row.exchangeAt,row.deadlineAt);
 const receiptHash=canonicalHash({kind:'AUTHENTICATED_APP_RECEIPT',id:row.id,contentHash:row.contentHash,
  issuedAt:row.issuedAt.toISOString(),receivedAt:at.toISOString(),customerId:row.customerId,timely});
 return {receivedAt:at,timely,receiptHash};
}
