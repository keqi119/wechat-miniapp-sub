import {missingDocuments} from './private-documents';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {blindBoxR4Texts, matchesBlindBoxR4Document} from '../src/luxury-blindbox/r4-documents';
import {requireSignedBlindBoxR4} from '../src/luxury-blindbox/r4-contract';

test('binds the eight customer documents to the reviewed R4 text, including table rows',{skip:missingDocuments('blindbox')},()=>{
 assert.equal(Object.keys(blindBoxR4Texts).length,8);
 const contract=blindBoxR4Texts.subscription;
 assert.match(contract.content,/同VIN套餐价单次用车周期/);
 assert.match(contract.content,/72小时/);
 assert.ok(matchesBlindBoxR4Document('subscription',contract));
 assert.equal(matchesBlindBoxR4Document('subscription',{...contract,content:contract.content.replace('72小时','48小时')}),false);
 assert.equal(matchesBlindBoxR4Document('subscription',blindBoxR4Texts.allocation),false);
});

test('a legacy package cannot acquire R4 obligations from a changed label or a current product',async()=>{
 const tx={order:{findUnique:async()=>({id:'old',businessKind:'LUXURY_BLIND_BOX',finalPlanSnapshot:{blindBoxPackageSnapshot:{ruleVersionId:'BLIND_BOX_V1_9'}},originAppId:'wxc7275031f0e23983'})}};
 await assert.rejects(requireSignedBlindBoxR4(tx as never,'old'),(error:any)=>error.getResponse().error.code==='BLIND_BOX_R4_CONTRACT_REQUIRED');
});
