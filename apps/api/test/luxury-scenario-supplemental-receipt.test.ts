import test from 'node:test';
import assert from 'node:assert/strict';
import {canonicalHash} from '../src/customers/types';
import {requireReceiptCorrectionsResolved} from '../src/luxury-scenarios/terminal-receipt-corrections';
test('an independently rejected supplement can resolve its identified evidence request only',async()=>{
 const parent={id:'r1',changeId:'return',factHash:'h1'};
 const children=[2,3].map(n=>({id:'r'+n,revision:n,factHash:'h'+n,createdAt:new Date(n),previousEventId:'r1',changeId:'return',evidenceFileIds:['file'+n],evidence:[{fileId:'file'+n,sha256:String(n).repeat(64)}]}));
 function review(c:any,decision:string,refs?:any[]){const sourceSnapshot={eventId:c.id,factHash:c.factHash,changeId:'return',previousEventId:'r1',previousFactHash:'h1',...(refs?{resolvedEvidenceRequests:refs}:{})};return {id:'review'+c.id,reviewedAt:c.createdAt,eventId:c.id,decision,disposition:decision==='REJECT'?'REJECTED':'NEEDS_EVIDENCE',sourceSnapshot,sourceHash:canonicalHash(sourceSnapshot)};}
 const request=review(children[0],'REQUEST_EVIDENCE'),pin={eventId:'r2',factHash:'h2',reviewId:request.id,reviewHash:request.sourceHash};
 const reviews=[request,review(children[1],'REJECT')];
 const tx={swapReceiptEvent:{findMany:async()=>children},swapReceiptReview:{findMany:async()=>reviews}};
 await assert.rejects(requireReceiptCorrectionsResolved(tx,parent));
 reviews[1]=review(children[1],'REJECT',[pin]);await requireReceiptCorrectionsResolved(tx,parent);
 reviews[1]=review(children[1],'REJECT',[{...pin,reviewHash:'wrong'}]);await assert.rejects(requireReceiptCorrectionsResolved(tx,parent));
 reviews[1]=review(children[1],'REJECT',[pin]);children.push({...children[0],id:'r4',revision:4});await assert.rejects(requireReceiptCorrectionsResolved(tx,parent));
});
