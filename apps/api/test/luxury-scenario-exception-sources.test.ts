import test from 'node:test';
import assert from 'node:assert/strict';
import {canonicalHash} from '../src/customers/types';
import {currentFacts, factHash, responseToOffer} from '../src/luxury-scenarios/exception-facts';

function row(id:string,revision:number,kind:string,sourceJson:any){
 const row={id,caseId:'case',revision,kind,actorId:'actor',sourceJson};
 return {...row,sourceHash:factHash(row)};
}
test('case ledger verifies identity, scope, sequence and correction provenance',()=>{
 const original=row('one',1,'RESPONSIBILITY',{startAt:1,endAt:10,kind:'CUSTOMER_LATE'});
 const corrected=row('two',2,'RESPONSIBILITY',{startAt:1,endAt:10,kind:'PLATFORM_CANNOT_RECEIVE',replaces:{id:'one',hash:original.sourceHash}});
 assert.deepEqual(currentFacts('case',[original,corrected]),[corrected]);
 for(const bad of [{...original,actorId:'other'},{...original,caseId:'other'},row('three',2,'RESPONSIBILITY',{})])assert.throws(()=>currentFacts('case',[bad]));
 assert.throws(()=>currentFacts('case',[original,row('two',2,'RESPONSIBILITY',{replaces:{id:'one',hash:canonicalHash({})}})]));
});
test('temporary response binds the exact offered version and prevents duplicate or conflicting answers',()=>{
 const offer=row('offer',1,'TEMPORARY_OFFER',{vehicleId:'vin'});
 assert.equal(responseToOffer([offer],offer.id,offer.sourceHash),offer);
 assert.throws(()=>responseToOffer([offer],offer.id,'changed'));
 const decision=row('response',2,'TEMPORARY_DECLINED',{offerId:'offer',offerHash:offer.sourceHash});
 assert.throws(()=>responseToOffer([offer,decision],offer.id,offer.sourceHash));
});
