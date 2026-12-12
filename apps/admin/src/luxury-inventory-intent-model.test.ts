import assert from 'node:assert/strict';
import test from 'node:test';
import {inventoryIntentBody} from './luxury/inventory-intent-model.ts';

test('登记意向使用当前订单版本及上海时间，正文不含预留实车',()=>{
 const body=inventoryIntentBody({id:'main-order',revision:8},{sceneOfferVersionId:'488',address:'  上海交接点  ',startAt:'2027-12-29T10:30',days:'4'});
 assert.deepEqual(body,{orderId:'main-order',revision:8,sceneOfferVersionId:'488',address:'上海交接点',startAt:'2027-12-29T02:30:00.000Z',endAt:'2028-01-02T02:30:00.000Z'});
});

test('无效日期、时长、地址及订单版本不能办理场景意向',()=>{
 const order={id:'main-order',revision:8},fields={sceneOfferVersionId:'488',address:'上海',startAt:'2027-02-22T10:30',days:'3'};
 for(const input of [{days:'2'},{days:'3.5'},{days:'15'},{startAt:'2027-02-30T10:30'},{address:' '},{sceneOfferVersionId:''}])assert.throws(()=>inventoryIntentBody(order,{...fields,...input}));
 assert.throws(()=>inventoryIntentBody({...order,revision:-1},fields));
});
