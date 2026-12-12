import test from 'node:test';
import assert from 'node:assert/strict';
import {projectSignedRemedyChange} from '../src/luxury-scenarios/exception-amendments';

const scope={orderId:'order',customerId:'customer',bookingId:'booking',priorQuoteId:'quote',priorQuoteHash:'a'.repeat(64)};
const pin={...scope,schema:'LUXURY_FULFILLMENT_AMENDMENT_V1',kind:'RETURN_EXTENSION',previousReturnAt:1000,returnAt:2500,dailyUpgradeFen:10000};
test('only a signed extension of this exact agreement changes the due time and upgrade price',()=>{
 assert.deepEqual(projectSignedRemedyChange(scope,pin,900,1000,2800),{kind:'RETURN_EXTENSION',returnAt:2500,dailyUpgradeFen:10000});
 for(const data of [{...pin,bookingId:'another'},{...pin,priorQuoteHash:'b'.repeat(64)},{...pin,previousReturnAt:700},{...pin,returnAt:2900},{...pin,kind:'UNSPECIFIED'}])assert.throws(()=>projectSignedRemedyChange(scope,data,900,1000,2800));
 assert.equal(projectSignedRemedyChange(scope,pin,1300,1000,2800).kind,'RETURN_EXTENSION');
});
test('permanent written change requires a specific replacement promise',()=>{
 const change={...scope,schema:pin.schema,kind:'PERMANENT_MAINCAR_CHANGE',newMainCarSnapshotHash:'b'.repeat(64)};
 assert.deepEqual(projectSignedRemedyChange(scope,change,1900,1000,2800),{kind:'PERMANENT_CHANGE',at:1900});
 assert.throws(()=>projectSignedRemedyChange(scope,{...change,newMainCarSnapshotHash:''},1900,1000,2800));
});
