import test from 'node:test';
import assert from 'node:assert/strict';
import {productDraftInput,draftCommandInput} from '../src/products/types';
import {productDraftData,storedProductDraft} from '../src/products/configuration';
import {versionSnapshot} from '../src/products/snapshot';

const source={businessKind:'LUXURY_MAINCAR',name:'合成主驾',months:3,minimumTermMonths:3,configurationVersion:1,monthlyFeeAmount:4499900,mileagePerMonthKm:1500,excessMileagePriceAmount:250,energyDescription:'按批准政策执行',conditions:'合成测试',vehicleIds:['synthetic-vehicle'],modelDefinitionIds:[],items:[{kind:'BASE_SUBSCRIPTION'}]};
test('主驾独立产品类型冻结可变月价与已批准超里程价，不带普通换车模块',()=>{
 const parsed=productDraftInput.parse(source),data=productDraftData(parsed);
 assert.equal(data.businessKind,'LUXURY_MAINCAR');
 const row={...data,id:'version',productId:'product',version:1,items:source.items};
 assert.deepEqual(storedProductDraft(row),parsed);
 const snapshot=versionSnapshot(row);
 assert.equal(snapshot.businessKind,'LUXURY_MAINCAR');assert.equal(snapshot.excessMileagePriceAmount,250);
 assert.ok(!('swapPolicy' in snapshot));
 assert.equal(draftCommandInput.parse({...source,revision:0,idempotencyKey:'synthetic-maincar-product'}).monthlyFeeAmount,4499900);
 for(const patch of [{months:6},{minimumTermMonths:6},{configurationVersion:2},{excessMileagePriceAmount:0},{businessKind:'LUXURY_LEGACY'}])assert.equal(productDraftInput.safeParse({...source,...patch}).success,false);
});
test('普通历史产品的快照内容不因新增业务元数据变化',()=>{
 const {businessKind,...ordinary}=source;
 const row={...ordinary,excessMileagePriceAmount:150,id:'version',productId:'product',version:1};
 assert.deepEqual(versionSnapshot({...row,businessKind:'STANDARD_SUBSCRIPTION'}),versionSnapshot(row));
 assert.deepEqual(versionSnapshot({...row,businessKind:'LUXURY_LEGACY'}),versionSnapshot(row));
 assert.ok(!('businessKind' in versionSnapshot(row)));
});
test('旧豪车新产品须显式选择旧业务，原固定套餐快照保持不变',()=>{
 const input={...source,businessKind:'LUXURY_LEGACY',monthlyFeeAmount:2999900,excessMileagePriceAmount:150};
 const parsed=productDraftInput.parse(input),row={...productDraftData(parsed),id:'legacy',productId:'legacy-product',version:1,items:input.items};
 assert.equal(row.businessKind,'LUXURY_LEGACY');assert.equal(storedProductDraft(row).businessKind,'LUXURY_LEGACY');
 assert.deepEqual(versionSnapshot(row),versionSnapshot({...row,businessKind:null}));
 assert.equal(productDraftInput.safeParse({...input,monthlyFeeAmount:4499900}).success,false);
});
test('历史旧豪车V2解码与新建规则分离，补业务标签不改变已冻结摘要',()=>{
 const {businessKind,...untyped}=source;
 const row={...untyped,id:'legacy-v2',productId:'legacy-product',version:1,configurationVersion:2,monthlyFeeAmount:2999900,baseFeeAmount:2999900,mileageMonthlyFeeAmount:0,excessMileagePriceAmount:150,energyDescription:'充换电费用由客户自付',swapPolicy:{version:2,period:'TERM',includedCount:0,extraFeeAmount:80000}};
 const before=versionSnapshot(row);
 assert.deepEqual(versionSnapshot({...row,businessKind:'LUXURY_LEGACY'}),before);
 assert.equal(storedProductDraft({...row,businessKind:'LUXURY_LEGACY'}).configurationVersion,2);
});
