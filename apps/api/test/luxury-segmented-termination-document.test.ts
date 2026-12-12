import test from 'node:test';
import assert from 'node:assert/strict';
import {segmentedTerminationFactsText,segmentedTerminationFinancialText} from '../src/orders/termination-segmented-document';

const source={schema:'LUXURY_SEGMENTED_TERMINATION_V1',asOf:'2026-12-03T10:00:00+08:00',contractEffectiveAt:'2026-12-03T09:00:00+08:00',validUntil:'2027-12-03T09:00:00+08:00',minimumPaidMonths:3,monthlyFeeAmount:1200000,originalVehicleIdentification:'原合同车辆 VIN REALVIN',segments:[]};
const proposal={reason:'整体用车安排取消',reasonKind:'PERSONAL',plannedReturnAt:'2026-12-10T10:00:00+08:00',returnPlace:'原约定交接点'};
test('annual termination before any delivery does not invent an initial service date or continuous monthly anchor',()=>{
 const text=segmentedTerminationFactsText(source,proposal);
 assert.match(text,/尚无实际交车/);assert.match(text,/年度资格/);assert.match(text,/最低付费承诺3个月/);assert.match(text,/原合同车辆/);assert.doesNotMatch(text,/原服务日号|实际起租|已交付服务未履行部分|undefined/);
});
test('segmented termination identifies actual completed and active segments separately from annual validity',()=>{
 const text=segmentedTerminationFactsText({...source,segments:[{id:'first',sequence:1,months:1,startDate:'2026-12-10',endDate:'2027-01-10',actualDeliveryAt:'2026-12-10T02:00:00Z',actualReturnAt:'2026-12-20T02:00:00Z'},{id:'second',sequence:2,months:1,startDate:'2027-02-10',endDate:'2027-03-10',actualDeliveryAt:'2027-02-10T02:00:00Z',actualReturnAt:null}]},proposal);
 assert.match(text,/第1段/);assert.match(text,/实际交车/);assert.match(text,/实际归还/);assert.match(text,/第2段/);assert.match(text,/尚无实际归还/);assert.doesNotMatch(text,/原服务日号|实际起租|undefined/);
 const financial=segmentedTerminationFinancialText(source,proposal);assert.match(financial,/12000.00元/);assert.match(financial,/不超过剩余未履行租金/);assert.match(financial,/不再按届满路径重复补收/);assert.match(financial,/正常分段暂停不适用/);
});
