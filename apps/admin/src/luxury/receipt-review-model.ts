import {can} from '../core.ts';
type Staff={id:string;role?:string;permissions:string[]};
type Evidence={fileId:string;sha256:string;size:number};
type Request={eventId:string;revision:number;reviewId:string;reason:string};
export type ReceiptEvent={id:string;changeId:string;previousEventId:string|null;revision:number;factHash:string;createdBy?:string;receivedAt:string;readingKm:number;correctionReason?:string;evidence:Evidence[];review:{decision:string;disposition:string;reason:string}|null;resolvableEvidenceRequests?:Request[]};
export type ReceiptView={changeId:string;currentEventId:string|null;events:ReceiptEvent[];pendingReviewIds:string[];financialReviewSourceIds:string[]};
export function receiptReviewRights(user?:Staff){
 const permit=(p:string)=>!!user&&can(user.permissions,p);
 const read=!!user&&['OPERATIONS','ADMIN'].includes(user.role||'')&&permit('handovers.read')&&permit('order-changes.read');
 return {read,write:read&&permit('order-changes.write')&&permit('handovers.write')};
}
export function pendingEvents(view:ReceiptView,changeId:string){
 if(view.changeId!==changeId||!view.currentEventId)return [];
 return view.events.filter(e=>e.changeId===changeId&&e.previousEventId===view.currentEventId&&!e.review&&view.pendingReviewIds.includes(e.id));
}
export function reviewPayload(view:ReceiptView,changeId:string,id:string,user:Staff|undefined,decision:string,note:string,refs:string[]){
 const e=pendingEvents(view,changeId).find(e=>e.id===id),reason=note.trim();
 if(!user||!receiptReviewRights(user).write||!e||e.createdBy===user.id||!Number.isSafeInteger(e.revision)||e.revision<1||!/^[a-f0-9]{64}$/.test(e.factHash))throw Error('当前人员、事件或版本不能复核');
 if(!['APPROVE','REJECT'].includes(decision)||!reason||reason.length>2000)throw Error('请选择复核决定并填写说明（最多2000字）');
 if(refs.length&&(decision!=='REJECT'||refs.length>20||new Set(refs).size!==refs.length||!refs.every(id=>e.resolvableEvidenceRequests?.some(r=>r.eventId===id))))throw Error('补证请求来源已变化，请重新核对');
 return {eventId:id,revision:e.revision,factHash:e.factHash,decision,reason,...(refs.length?{evidenceRequestEventIds:[...refs]}:{})};
}
export function receiptFilePath(changeId:string,event:ReceiptEvent,id:string){
 if(event.changeId!==changeId||!event.evidence.some(f=>f.fileId===id))throw Error('材料与收车事件不匹配');
 return '/admin/order-changes/'+encodeURIComponent(changeId)+'/receipts/'+encodeURIComponent(event.id)+'/files/'+encodeURIComponent(id);
}
