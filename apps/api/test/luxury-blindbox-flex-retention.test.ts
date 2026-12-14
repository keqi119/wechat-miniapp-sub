import test from 'node:test';
import assert from 'node:assert/strict';
import {blindBoxR5Texts} from '../src/luxury-blindbox/draw-release';
import {blindBoxR4Texts} from '../src/luxury-blindbox/r4-documents';
import {drawFlexDocumentTypes} from '../src/luxury-blindbox/package-documents';
import {approvedElectronicBody} from '../src/electronic-documents/print';
import {missingDocuments} from './private-documents';

test('R5 B04 is selected under the signed release and only renders retention fields for an actual retention',
 {skip:missingDocuments('drawFlex')},()=>{
 const template={type:drawFlexDocumentTypes.designated,version:1,status:'PUBLISHED',confirmedBy:'reviewer',confirmedAt:new Date(),
  ...blindBoxR5Texts.designated};
 const print=(t:unknown,retention=true)=>approvedElectronicBody(t,'VEHICLE_SWAP',undefined,undefined,undefined,retention);
 const body=print(template);
 assert.match(body,/实际留用分钟/);
 assert.match(body,/累计计费月/);
 assert.doesNotMatch(body,/【】|签署／盖章|项目 ｜ 本次确认内容/);
 assert.throws(()=>print(template,false));
 assert.throws(()=>print({...template,content:template.content+' '}));
 assert.throws(()=>print({...template,confirmedBy:null}));
 if(!missingDocuments('blindbox'))assert.throws(()=>print({...template,...blindBoxR4Texts.designated}));
});

test('R5 active renewal needs signed coverage at the first unpaid instant and at actual payment',async()=>{
 const {retainedSlot}=await import('../src/luxury-blindbox/retention-advance');
 const due=new Date('2028-02-12T12:00:00Z'),end=new Date(+due+7200000);
 const c={id:'custody',orderId:'order',customerId:'customer',contractId:'b01',vehicleId:'v',deliveryHandoverId:'given',
  returnedAt:null,rotationDueAt:due,segmentEndAt:new Date(+due+86400000)};
 const row={status:'EFFECTIVE',source:{kind:'R5_RETENTION',contractId:'b01',deliveryId:'given'},
  vehicleId:'v',custodyId:c.id,customerId:'customer',orderId:'order',sourceHash:'f'.repeat(64),
  signedAt:due,customerConfirmedAt:due,startsAt:due,endsAt:end,archiveVersionId:'b04'};
 let stored:any=row,checked=0;
 const tx:any={luxuryBlindBoxRetention:{findFirst:async()=>stored}};
 const read=(now=+due,from=+due)=>retainedSlot(tx,c,from,now,async()=>{checked++;
  return {archiveVersionId:'b04',parties:[{providerSignedAt:due.toISOString()}]};});
 const slot=await read();
 assert.equal(slot?.until,+end);
 assert.match(slot!.proof,/^[0-9a-f]{64}$/);
 assert.equal(checked,1);
 assert.equal(await read(+end),null);
 assert.equal(await read(+due+1000,+due-1),null);
 for(const change of [{archiveVersionId:null},{customerConfirmedAt:null},{customerId:'else'},{custodyId:'other'},
  {signedAt:new Date(+due+1)},{status:'AWAITING_SIGNATURE'},{vehicleId:'else'},{startsAt:new Date(+due+1)},
  {source:{...row.source,contractId:'other'}},{source:{...row.source,kind:'R4_RETENTION'}}]){
  stored={...row,...change};
  assert.equal(await read(+due+2000),null);
 }
 stored=null;
 assert.equal(await read(),null);
});
