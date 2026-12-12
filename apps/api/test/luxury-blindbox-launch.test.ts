import {missingDocuments} from './private-documents';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {buildBlindBoxLaunchReview} from '../src/luxury-blindbox/launch';

test('approved launch plan has distinct packages, 26 source rows and the confirmed terms',{skip:missingDocuments('launch')},()=>{
 const [performance,business]=buildBlindBoxLaunchReview([]);
 assert.deepEqual([performance.models.length,business.models.length],[12,14]);
 assert.ok(Number.isSafeInteger(performance.monthlyFen)&&performance.monthlyFen>0);
 assert.equal(performance.depositFen,performance.monthlyFen*2);
 assert.equal(performance.minimumRentFen,performance.monthlyFen*3);
 assert.ok(Number.isSafeInteger(business.monthlyFen)&&business.monthlyFen>0);
 assert.equal(business.depositFen,business.monthlyFen*2);
 assert.equal(business.minimumRentFen,business.monthlyFen*3);
 assert.deepEqual(performance.models.filter(row=>row.groupKey==='URUS').map(row=>row.year),[2018,2021,2022]);
 assert.equal(performance.models.find(row=>row.groupKey==='STO')?.scarce,true);
 assert.ok([performance,business].every(row=>row.status==='REVIEW_REQUIRED'&&row.kilometersPerMonth===1500));
});

test('launch review offers only same-brand, same-year model matches and exposes data gaps',{skip:missingDocuments('launch')},()=>{
 const [performance,business]=buildBlindBoxLaunchReview([
  {id:'urus',brand:'兰博基尼',name:'Urus',modelYear:2018},
  {id:'urus-2021',brand:'Lamborghini',name:'Lamborghini Urus',modelYear:2021},
  {id:'spider-2018',brand:'法拉利',name:'488 Spider',modelYear:2018},
  {id:'spider-other-brand',brand:'其他品牌',name:'488 Spider',modelYear:2019},
  {id:'ghost-standard',brand:'劳斯莱斯',name:'古斯特6.6T 标轴',modelYear:2014},
 ]);
 assert.deepEqual(performance.models.find(row=>row.reference===7)?.candidateModelIds,['urus']);
 assert.deepEqual(performance.models.find(row=>row.reference===8)?.candidateModelIds,['urus-2021']);
 assert.deepEqual(performance.models.find(row=>row.reference===4)?.candidateModelIds,[]);
 assert.deepEqual(business.models.find(row=>row.reference===13)?.candidateModelIds,[]);
 assert.deepEqual(business.models.find(row=>row.reference===14)?.candidateModelIds,['ghost-standard']);
 assert.equal(performance.status,'REVIEW_REQUIRED');
});
