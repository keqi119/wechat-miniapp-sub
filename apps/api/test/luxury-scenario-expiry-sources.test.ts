import test from 'node:test';
import assert from 'node:assert/strict';
import {effectiveExtensionCandidates} from '../src/luxury-scenarios/natural-expiry';
const base={orderId:'o',customerId:'c',sequence:1};
test('only subsequent activated service stages of the same contract scope conflict with expiry',()=>{
 const rows=['PREPARED','SCHEDULED','VOIDED','ACTIVE','ENDED'].map(status=>({...base,id:status,sequence:2,status}));
 assert.deepEqual(effectiveExtensionCandidates(base,rows).map(r=>r.id),['ACTIVE','ENDED']);
 assert.deepEqual(effectiveExtensionCandidates(base,[{...rows[3],sequence:1}, {...rows[3],orderId:'other'},{...rows[3],customerId:'other'}]),[]);
});
