import {test} from 'node:test';
import assert from 'node:assert/strict';
import {luxuryBody,luxuryInitial,modeLabel,setMode,rateHint,vehicleSummary} from './partner-luxury-terms-model.ts';
import {readFields} from './domain-commands.ts';
import {luxuryInputs} from './partner-luxury-terms-model.ts';

const common={number:'附件 01',version:'1.1',fileId:'pdf-02',startsAt:'2026-12-20T13:05',endsAt:'2027-02-01T00:00',
 taxBasis:'含税',invoiceTerms:'按附件开票',paymentTerms:'对账后七天内',statementDay:'3'};
const fixed={...common,vehicleId:'f',mode:'FIXED_RENT',monthlyAmount:'31000.01',suspensionTerms:'按 C02 第四条',partialDay:'AS_SIGNED'};
const share={...common,number:'附件 02',vehicleId:'s',mode:'REVENUE_SHARE',partnerPercentage:'77.35',partialReceipt:'SOURCE_LINE',
 rounding:'LARGEST_REMAINDER',sceneDifference:'EXCLUDE',excessMileage:'ACTUAL_VIN'};
const draft={frameworkFileId:'pdf-01',frameworkVersion:'1.3',title:'混合车辆',referenceNumber:'协议 01',notes:'',
 fileIds:['pdf-01','pdf-02'],validFrom:'2026-12-01',validUntil:'2027-02-01',entries:[fixed,share],replacements:[]};
const body=(change={})=>luxuryBody(readFields(luxuryInputs,{...draft,...change}));
test('逐车协议使用现有表单通道，保底与分成互斥，逐项精确到分与基点',()=>{
 const doc=body(),[f,s]=doc.luxuryTerms.vehicles;
 assert.deepEqual(doc.vehicleIds,['f','s']);assert.equal(doc.partnerRateBps,null);
 assert.equal(doc.cooperationMode,'SIMPLE');assert.equal(doc.status,'DRAFT');
 assert.equal(f.monthlyAmountFen,3100001);assert.equal(f.partnerRateBps,undefined);
 assert.equal(s.partnerRateBps,7735);assert.equal(s.monthlyAmountFen,undefined);
 assert.equal(f.startsAt,'2026-12-20T13:05:00+08:00');assert.equal(rateHint('77.35'),'平台 22.65%');
 assert.match(vehicleSummary(f),/31,000.01/);assert.match(vehicleSummary(s),/77.35%/);
 assert.equal(modeLabel([f,s]),'保底 1 辆 · 分成 1 辆');
 assert.equal(body({entries:[{...share,partnerPercentage:'0'}]}).luxuryTerms.vehicles[0].partnerRateBps,0);
});
test('没有预填业务比例，缺失和越界的费用、逐车条件与无效日期必须拦下',()=>{
 for(const monthlyAmount of ['','0','1.234','1e3','-1','21474836.48','0.'])assert.throws(()=>body({entries:[{...fixed,monthlyAmount}]}),/保底/);
 for(const partnerPercentage of ['','100.01','5.678','-3','0x11'])assert.throws(()=>body({entries:[{...share,partnerPercentage}]}),/比例/);
 for(const key of ['partialReceipt','rounding','sceneDifference','excessMileage','invoiceTerms','taxBasis','paymentTerms','statementDay','version','number','mode'])
  assert.throws(()=>body({entries:[{...share,[key]:''}]}),/第 1 辆/);
 for(const change of [{entries:[]},{entries:[fixed,fixed]},{fileIds:['pdf-01']},{fileIds:['pdf-02']},{frameworkVersion:''},
  {entries:[{...fixed,statementDay:'32'}]},{entries:[{...fixed,startsAt:fixed.endsAt}]},{validUntil:'2026-11-30'},
  {validFrom:'2026-12-22'},{validFrom:'2026-11-31'},{entries:[{...fixed,endsAt:'2027-02-02T00:00:01'}]},
  {replacements:[{vehicleId:'other',agreementId:'a',revision:2}]}])assert.throws(()=>body(change));
 assert.equal(body({validUntil:'2027-01-31'}).luxuryTerms.vehicles[0].endsAt,'2027-02-01T00:00:00+08:00');
});
test('切换方式清空原价格与专用约定，保留共同字段。旧协议不自动折算',()=>{
 const changed=setMode(fixed,'REVENUE_SHARE');assert.equal(changed.vehicleId,'f');
 assert.equal(changed.fileId,fixed.fileId);assert.equal(changed.monthlyAmount,undefined);
 assert.equal(changed.suspensionTerms,undefined);assert.equal(changed.partialDay,undefined);
 assert.throws(()=>body({entries:[changed]}),/比例/);
 assert.deepEqual(luxuryInitial({partnerRateBps:8000,vehicleIds:['old']}).entries,[]);
});
test('重开已保存草稿可还原秒数和具体金额，未授权重用替换确认，不能把审计字段转为输入',()=>{
 const replacement={agreementId:'old',vehicleId:'f',revision:0};
 const previous=body({entries:[{...fixed,startsAt:'2026-12-20T13:05:25'},share],replacements:[replacement]});
 const source={...previous,electronicTerms:{replacements:[replacement],luxury:{...previous.luxuryTerms,vehicles:previous.luxuryTerms.vehicles.map(v=>({...v,vin:'ARCHIVE',sha256:'hash'}))}}};
 const initial=luxuryInitial(source);const restored=luxuryBody(readFields(luxuryInputs,initial),'current');
 assert.deepEqual(restored,{...previous,agreementId:'current'});
 assert.throws(()=>body({replacements:[replacement,replacement]}));
 assert.throws(()=>body({replacements:[{...replacement,revision:-1}]}));
});
