import {ensure} from '../common/errors';
import {resolvedReceiptRequest,reviewMatches} from '../vehicle-changes/receipt-supplements';

export async function requireReceiptCorrectionsResolved(tx:any,current:{id:string;changeId:string;factHash:string}){
 const children=await tx.swapReceiptEvent.findMany({where:{changeId:current.changeId,previousEventId:current.id},select:{id:true,factHash:true,revision:true,previousEventId:true,createdAt:true,evidence:true}});
 if(!children.length)return;
 const reviews=await tx.swapReceiptReview.findMany({where:{changeId:current.changeId,eventId:{in:children.map((c:any)=>c.id)}}});
 for(const child of children){
  const review=reviews.find((r:any)=>r.eventId===child.id);
  ensure(reviewMatches(current,child,review)&&(review.decision==='REJECT'&&review.disposition==='REJECTED'||resolvedReceiptRequest(current,child,review,children,reviews)),409,'SCENE_RECEIPT_RECONCILIATION','存在尚未核清的收车更正，请先核对所有关联版本');
 }
}
