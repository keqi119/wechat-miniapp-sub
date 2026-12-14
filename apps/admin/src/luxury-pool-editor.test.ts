import assert from 'node:assert/strict';
import {test} from 'node:test';
import {reviewPool,samePackageConfiguration,verifyPackageWrite,drawFlexRule,replacePoolYear,
 type PackageConfiguration,type PackageDetail,type PoolRow} from './luxury/blind-box-model.ts';

const unresolved:PoolRow={reference:4,modelId:null,year:2019,random:true,designated:false};
const exact:PoolRow={modelId:'f18',year:2018,random:true,designated:true};
const selected:PackageConfiguration={ruleVersionId:drawFlexRule,name:'性能超跑',monthlyFen:3600000,kilometersPerMonth:1500,
 documents:{},poolMappings:[],designatedModelIds:[],poolRows:[unresolved,exact]};
const expected={id:'draft',revision:2,version:1,status:'DRAFT' as const,key:'PERFORMANCE' as const,configuration:selected};
const read={key:'PERFORMANCE',selectedVersion:expected,pool:{rows:selected.poolRows,templates:[{reference:4,label:'488 Spider',brand:'法拉利',year:2019,candidateModelIds:[]}],otherDraft:{id:'other',revision:4}},
 launch:{models:[{reference:4,label:'488 Spider',year:2019},{reference:7,label:'Urus',year:2018}]},
 modelOptions:[{reference:4,options:[]},{reference:7,options:[]}]} as unknown as PackageDetail;

test('manual pool changes cannot be acknowledged by reading a stale row list or another draft',()=>{
 verifyPackageWrite(read,expected);
 for(const rows of [[unresolved],[unresolved,{...exact,random:false}],[unresolved,{...exact,designated:false}],[unresolved,{...exact,year:2019}]]){
  const edit={...selected,poolRows:rows};
  assert.ok(!samePackageConfiguration(edit,selected));
  assert.throws(()=>verifyPackageWrite(read,{...expected,configuration:edit}));
 }
 assert.throws(()=>verifyPackageWrite(read,{...expected,move:{modelId:'unmoved',targetId:'other',revision:5,keepDesignated:false}}));
 const moved={...expected,move:{modelId:'unmoved',targetId:'other',revision:4,keepDesignated:false}};
 verifyPackageWrite(read,moved);
 assert.throws(()=>verifyPackageWrite(read,{...moved,move:{...moved.move,modelId:'f18'}}));
});

test('removed templates do not reappear in batch completion, changing year drops the old reference',()=>{
 assert.deepEqual(reviewPool(read).map(x=>x.reference),[4]);
 const resolved=replacePoolYear(unresolved,{modelId:'f18',year:2018,groupKey:'488_SPIDER'},[]);
 assert.deepEqual(resolved,{...exact,designated:false});
 assert.throws(()=>replacePoolYear(unresolved,{modelId:'f18',year:2018,groupKey:'488_SPIDER'},[exact]));
 assert.equal(replacePoolYear(unresolved,{modelId:'f19',year:2019,groupKey:'488_SPIDER'},[]).reference,4);
 assert.throws(()=>verifyPackageWrite(read,{...expected,entries:[{...unresolved,name:'488 Spider',brand:'法拉利',reference:4}]}));
});
