import {test} from 'node:test';
import assert from 'node:assert/strict';
import {requireReceiptCorrectionsResolved} from '../src/luxury-scenarios/terminal-receipt-corrections';
import {verifiedSwapReceipt} from '../src/luxury-scenarios/exception-evidence';
import {canonicalHash} from '../src/customers/types';
test('each applicable child of the effective receipt must have an independently bound rejection',async()=>{
 const current={id:'r1',changeId:'ret',factHash:'h1'};
 const children=[{id:'r2',factHash:'h2'},{id:'r3',factHash:'h3'}];
 function rejected(c:any){const sourceSnapshot={eventId:c.id,changeId:'ret',factHash:c.factHash,previousEventId:'r1',previousFactHash:'h1'};return {eventId:c.id,changeId:'ret',decision:'REJECT',disposition:'REJECTED',sourceSnapshot,sourceHash:canonicalHash(sourceSnapshot)};}
 const reviews=[rejected(children[1])];
 const tx={swapReceiptEvent:{findMany:async(args:any)=>{assert.equal(args.where.previousEventId,'r1');return children;}},swapReceiptReview:{findMany:async()=>reviews}};
 await assert.rejects(requireReceiptCorrectionsResolved(tx,current));
 reviews.push(rejected(children[0]));await requireReceiptCorrectionsResolved(tx,current);
 reviews[0].sourceHash='tampered';await assert.rejects(requireReceiptCorrectionsResolved(tx,current));
});
test('an approved receipt correction awaiting reconciliation cannot supply terminal custody',async()=>{
 const tx={swapReceiptEvent:{findMany:async()=>[{id:'approved',previousEventId:'original'},{id:'original',previousEventId:null}]},swapReceiptReview:{findMany:async()=>[{eventId:'approved',disposition:'REQUIRES_FINANCIAL_REVIEW'}]}};
 await assert.rejects(verifiedSwapReceipt(tx,'return'),(e:any)=>e.getResponse().error.code==='SCENE_RECEIPT_RECONCILIATION');
});
