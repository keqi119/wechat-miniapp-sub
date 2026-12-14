import test from 'node:test';
import assert from 'node:assert/strict';
import {sceneDraftInput,sceneClaimKey} from '../src/partners/rent-scene-claim';
import {additionalClaimKey} from '../src/partners/rent-additional-claim';

import {readSettlementSource} from '../src/partners/settlement-sources';

const item={vehicleId:'car',agreementVersionId:'agreement',assignmentId:'custody',quoteId:'quote',sourceHash:'a'.repeat(64)};
const draft={revision:0,idempotencyKey:'scene-test-0001',accountVersionId:'account',items:[item]};
test('C04 场景单按核验报价选行，制单不接受浏览器传入的金额、费用规则、合作商或收款月',()=>{
 assert.deepEqual(sceneDraftInput.parse(draft),draft);
 for(const key of ['basisFen','billId','kind','partnerFen','partnerRateBps','serviceFen','ownerId','postedMonth','approvalId','days'])
  assert.throws(()=>sceneDraftInput.parse({...draft,items:[{...item,[key]:1}]}));
 for(const input of [{...draft,items:[]},{...draft,items:[{...item,quoteId:''}]},{...draft,items:[{...item,sourceHash:'bad'}]},
  {...draft,period:'2026-11'},{...draft,accountVersionId:''},{...draft,items:Array(21).fill(item)}])
  assert.throws(()=>sceneDraftInput.parse(input));
});
test('每笔已核场景账单的补差只占用一次，延期及抽卡指定各有来源',()=>{
 assert.match(sceneClaimKey('b'),/^[a-f0-9]{64}$/);
 assert.equal(sceneClaimKey('b'),sceneClaimKey('b'));
 assert.notEqual(sceneClaimKey('b'),sceneClaimKey('extension'));
 assert.notEqual(sceneClaimKey('b'),additionalClaimKey('b'));
});
for(const type of ['LUXURY_SCENE','LUXURY_EXTENSION'])test(type+' 补差已形成分成单，原付款不可再手工分配，撤回后恢复',async()=>{
 let active=true;
 const db:any={payment:{findUnique:async()=>({id:'p',amount:12345,status:'SUCCEEDED',updatedAt:new Date(),
  bill:{id:'extra',type,order:{id:'r',finalPlanSnapshot:{lessorSnapshot:{ownerId:'A'}}}},refunds:[]})},
  archiveFeedback:{count:async()=>0},partnerSettlementLine:{findMany:async()=>[],
   count:async({where}:any)=>where.sourceType==='C03_SCENE'&&where.rentClaimKey===sceneClaimKey('extra')&&active?1:0}};
 const read=()=>readSettlementSource(db,'A','PAYMENT','p');
 assert.equal((await read()).disputed,true);active=false;
 assert.equal((await read()).disputed,false);
});
