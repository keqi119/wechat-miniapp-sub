import test from 'node:test';
import assert from 'node:assert/strict';
import {buildConfirmationForms,selectConfirmationForm} from '../src/luxury-subscription/confirmation-model';
import {luxuryFinanceRoute} from '../src/auth/luxury-finance-route';
import {redactConfirmationSource} from '../src/luxury-subscription/confirmation-read';

const source=()=>({order:{id:'o1',customerId:'c1',revision:1,finalPlanSnapshot:{partiesSnapshot:[{role:'CUSTOMER',partyId:'c1',name:'冻结客户'}],mainCarSnapshot:{monthlyFeeAmount:3000000,months:3,depositAmount:6000000,models:[{name:'主驾车型'}],mileagePolicy:{monthlyAllowanceKm:1500},excessMileagePriceAmount:1500,segmentedPolicy:{commercialRevision:'LUXURY_MAINCAR_COMMERCIAL_V2'}}}},contracts:[],subscription:null,segments:[],scenes:[],periods:[],settlements:[],claims:[],handovers:[],terminations:[],money:null,bills:[],receipts:[],payments:[],refunds:[],applications:[],vehicles:[]});
test('财务冻结来源中电话证件同值在地址等所有文字中脱敏，不误改金额或VIN',()=>{
 const phone='13000005678',identity='000000000000000019',s:any=source();
 s.order.finalPlanSnapshot.customerProfileSnapshot={mobile:phone,identityNumber:identity};
 s.order.finalPlanSnapshot.commercialTerms={customerAddress:`合成地址，联系人 ${phone}，证件 ${identity}`,handoverArrangement:`联系 ${phone} 后交还`};
 s.vehicles=[{id:'car1',vin:'SYNTHET1C00000001'}];s.note=`凭据 ${identity}；电话 ${phone}`;const original=JSON.stringify(s),redacted=redactConfirmationSource(s),json=JSON.stringify(redacted);
 assert.ok(!json.includes(phone));assert.ok(!json.includes(identity));assert.match(json,/已脱敏 \*\*\*5678/);assert.match(json,/SYNTHET1C00000001/);assert.equal(redacted.order.finalPlanSnapshot.mainCarSnapshot.monthlyFeeAmount,3000000);assert.equal(JSON.stringify(s),original);
 const view=buildConfirmationForms(redacted);assert.ok(!JSON.stringify(view).includes(phone));assert.ok(!JSON.stringify(view).includes(identity));assert.match(view.forms[0].rows.find((r:any)=>r.key==='price').value,/30,000.00/);
});
test('年度提案即使客户确认仍只展示拟计，独立复核与执行后才展示核定',()=>{
 for(const kind of ['MATURITY','CUSTOMER_BREACH','VOLUNTARY_TERMINATION']){
  const s:any=source(),final={id:'f1',kind,status:'PROPOSED',createdBy:'maker',reviewedBy:null as string|null,reviewedAt:null as Date|null,executedAt:null as Date|null,customerConfirmedAt:new Date('2026-12-03T01:00:00Z'),source:{remainingUnperformedRentAmount:9000000,amounts:{chargeAmount:6000000,compensationAmount:6000000,minimumShortfallAmount:6000000},money:{}}};s.settlements=[final];
  const rows=()=>buildConfirmationForms(s).forms.find((f:any)=>f.id==='settlement:f1')!.rows.filter((r:any)=>['rent','termination'].includes(r.key));
  for(const r of rows()){assert.equal(r.state,'MISSING');assert.match(r.missingHint!,/独立.*复核/);assert.match(r.value,/拟计|待复核/);assert.doesNotMatch(r.value,/严重违约核定|新增应收|已核定/);}
  final.status='REVIEWED';final.reviewedBy='reviewer';final.reviewedAt=new Date('2026-12-03T02:00:00Z');for(const r of rows()){assert.equal(r.state,'AVAILABLE');assert.match(r.value,/已复核/);assert.doesNotMatch(r.value,/拟计/);}
  final.status='EXECUTED';final.executedAt=new Date('2026-12-03T03:00:00Z');for(const r of rows()){assert.equal(r.state,'AVAILABLE');assert.match(r.value,/已执行/);}
  final.reviewedBy='maker';for(const r of rows())assert.equal(r.state,'MISSING','same-person metadata cannot establish independent review');
 }
});
test('未生效订单仍可填交易表；四类缺项不伪造生效、签署或金额核定',()=>{
 const s=source(),v=buildConfirmationForms(s,new Date('2026-12-03T01:00:00Z'));
 assert.equal(v.forms.length,4);assert.deepEqual(v.forms.map((f:any)=>f.type),['TRANSACTION','SEGMENT','SCENE','SETTLEMENT']);
 assert.deepEqual(v.forms.map((f:any)=>f.rows.length),[11,10,9,12]);
 const t=v.forms[0];assert.equal(t.rows.find((r:any)=>r.key==='price').value.includes('30,000.00'),true);
 assert.equal(t.rows.find((r:any)=>r.key==='effective').state,'MISSING');assert.equal(t.rows.find((r:any)=>r.key==='customer').value.includes('冻结客户'),true);
 assert.equal(t.status,'DRAFT');assert.match(v.notice,/未签署/);
 assert.equal(JSON.stringify(v).includes('undefined'),false);
});
test('资料hash不随生成时刻变化，事实变化拒绝沿用旧版本导出且限定实例',()=>{
 const s=source(),a=buildConfirmationForms(s,new Date(1)),b=buildConfirmationForms(s,new Date(2));
 assert.equal(a.sourceHash,b.sourceHash);assert.notEqual(a.generatedAt,b.generatedAt);
 assert.equal(selectConfirmationForm(a,'transaction',a.sourceHash).id,'transaction');
 assert.throws(()=>selectConfirmationForm(a,'segment:other',a.sourceHash),(e:any)=>e.getResponse?.().error?.code==='NOT_FOUND');
 s.order.revision++;const c=buildConfirmationForms(s);assert.notEqual(a.sourceHash,c.sourceHash);
 assert.throws(()=>selectConfirmationForm(c,'transaction',a.sourceHash),(e:any)=>e.getResponse?.().error?.code==='CONFIRMATION_SOURCE_CHANGED');
});
test('已核定的月度金额和年度款项只取真实记录，0金额明确显示',()=>{
 const s:any=source();s.periods=[{id:'p1',sequence:1,status:'SETTLED',startDate:'2026-12-01',endDate:'2027-01-01',effectiveEndDate:'2027-01-01',usedKm:1500,excessKm:0,excessAmount:0,pricingSnapshot:{baseAllowanceKm:1500,excessPriceAmount:1500},segments:[],mileages:[]}];
 s.settlements=[{id:'f1',kind:'CUSTOMER_BREACH',status:'EXECUTED',sourceHash:'a'.repeat(64),source:{amounts:{chargeAmount:6000000,depositAppliedAmount:6000000,refundAmount:0,additionalPaymentAmount:0},money:{paidRentAmount:3000000,depositAvailableAmount:6000000,debts:[]}},customerConfirmedAt:null,resolutionReviewedAt:null}];
 const v=buildConfirmationForms(s),m=v.forms.find((f:any)=>f.id==='monthly:p1')!,f=v.forms.find((f:any)=>f.id==='settlement:f1')!;
 assert.match(m.rows.find((r:any)=>r.key==='mileage').value,/0\.00/);assert.match(f.rows.find((r:any)=>r.key==='deposit').value,/60,000\.00/);
 assert.equal(f.rows.find((r:any)=>r.key==='deadline').state,'MISSING');assert.equal(f.rows.find((r:any)=>r.key==='opinions').state,'MISSING');
});
test('场景字段匹配已确认报价结构，少任一子金额须标缺项',()=>{
 const s:any=source(),quote={mainMonthlyFen:3000000,sceneMonthlyFen:4500000,startAt:'2026-12-03T10:00:00+08:00',endAt:'2026-12-06T10:00:00+08:00',price:{dailyUpgradeFen:50000,upgradeFen:150000,serviceFeeFen:80000,transportFen:0,totalFen:230000}};
 s.scenes=[{id:'scene1',confirmedOutboundQuote:{snapshot:quote},changes:[]}];let f=buildConfirmationForms(s).forms.find((f:any)=>f.type==='SCENE')!;
 assert.equal(f.rows.find((r:any)=>r.key==='upgrade').state,'AVAILABLE');assert.match(f.rows.find((r:any)=>r.key==='upgrade').value,/45,000.00/);assert.match(f.rows.find((r:any)=>r.key==='fees').value,/2,300.00/);
 delete (quote.price as any).transportFen;f=buildConfirmationForms(s).forms.find((f:any)=>f.type==='SCENE')!;assert.equal(f.rows.find((r:any)=>r.key==='fees').state,'MISSING');
});
test('临租日价确认表展示已冻结的抵扣、补差及定价版本',()=>{
 const s:any=source();
 const quote={mainMonthlyFen:4099900,sceneMonthlyFen:4499900,sceneProductVersionId:'目标定价第5版',startAt:'2026-12-03T10:00:00+08:00',endAt:'2026-12-10T10:00:00+08:00',price:{pricingRule:'SCENE_DAILY_RENT_V1',sceneDailyRentFen:230000,mainDailyCreditFen:136663,dailyUpgradeFen:93337,chargeDays:7,upgradeFen:653359,serviceFeeFen:80000,transportFen:0,totalFen:733359}};
 s.scenes=[{id:'scene1',confirmedOutboundQuote:{snapshot:quote},changes:[]}];
 const upgrade=()=>buildConfirmationForms(s).forms.find(f=>f.type==='SCENE')!.rows.find(r=>r.key==='upgrade')!;
 assert.equal(upgrade().state,'AVAILABLE');
 assert.match(upgrade().value,/临租日价.*2,300\.00.*主驾日抵扣.*1,366\.63.*每日补差.*933\.37.*本次补差.*6,533\.59/);
 assert.match(upgrade().value,/目标定价第5版/);
 assert.doesNotMatch(upgrade().value,/向上至50元/);
 quote.sceneProductVersionId='';
 assert.equal(upgrade().state,'MISSING');
});
test('严重违约不显示普通解约费或最低承诺补收，真实收回和通知取冻结链',()=>{
 const s:any=source();s.settlements=[{id:'f1',kind:'CUSTOMER_BREACH',status:'EXECUTED',source:{amounts:{chargeAmount:6000000,compensationAmount:6000000,minimumShortfallAmount:6000000,refundAmount:0},money:{}}}];
 s.terminations=[{id:'t1',state:'EFFECTIVE',proposal:{reason:'违反禁止转租',breach:{category:'USE_VIOLATION',clause:'第十条',determinedAt:'2026-12-03T02:00:00Z'}},facts:[{kind:'EFFECTIVE',occurredAt:'2026-12-03T02:00:00Z'}]}];s.recoveries=[{id:'r1',terminationId:'t1',status:'COMPLETED',source:{receivedAt:'2026-12-03T03:00:00Z',receiptId:'receipt1'}}];
 const f=buildConfirmationForms(s).forms.find((f:any)=>f.id==='settlement:f1')!;assert.doesNotMatch(f.rows.find((r:any)=>r.key==='termination').value,/普通提前解约补偿/);assert.doesNotMatch(f.rows.find((r:any)=>r.key==='rent').value,/核定补收|届满最低承诺差额/);assert.match(f.rows.find((r:any)=>r.key==='breach').value,/第十条/);assert.match(f.rows.find((r:any)=>r.key==='breach').value,/receipt1/);
});
test('仅精确读表和PDF路径继承财务只读授权',()=>{
 for(const method of ['GET','HEAD'])for(const path of ['/admin/luxury/subscriptions/o1/confirmation-forms','/admin/luxury/subscriptions/o1/confirmation-forms/transaction/pdf'])assert.equal(luxuryFinanceRoute(path,method),true);
 for(const path of ['/admin/luxury/subscriptions/o1/confirmation-forms','/admin/luxury/subscriptions/o1/confirmation-forms/transaction/pdf','/admin/luxury/subscriptions/o1/confirmation-forms/execute'])assert.equal(luxuryFinanceRoute(path,'POST'),false);
 assert.equal(luxuryFinanceRoute('/admin/luxury/subscriptions/o1/confirmation-forms/transaction/extra/pdf','GET'),false);
});
test('交易身份固定原签约车辆，不随正在使用的场景车变；对象车况清单按实显示',()=>{
 const s:any=source();s.order.vehicleId='scene-car';s.order.finalPlanSnapshot.mainCarContractSource={vehicle:{vin:'ORIGINAL_MAINCAR_VIN'}};s.order.finalPlanSnapshot.mainCarSnapshot.conditionLimits={allowFireDamage:false,allowFloodDamage:false,allowStructuralDamage:false};s.vehicles=[{id:'scene-car',vin:'CURRENT_SCENE_VIN',title:'当前场景车'}];
 s.segments=[{id:'s1',sequence:1,startDate:'2026-12-01',endDate:'2027-01-01',months:1}];s.handovers=[{id:'h1',luxurySegmentId:'s1',checklist:{conditionChecklist:'真实车况内容',batteryLevel:'50%'}}];
 const v=buildConfirmationForms(s);assert.match(v.forms[0].rows.find((r:any)=>r.key==='identity').value,/ORIGINAL_MAINCAR_VIN/);assert.doesNotMatch(v.forms[0].rows.find((r:any)=>r.key==='identity').value,/CURRENT_SCENE_VIN/);assert.match(v.forms[0].rows.find((r:any)=>r.key==='promise').value,/火烧禁用/);assert.doesNotMatch(JSON.stringify(v),/\[object Object\]/);assert.match(v.forms.find((f:any)=>f.id==='segment:s1')!.rows.find((r:any)=>r.key==='inspection').value,/真实车况内容/);
});
test('事故草案和线下争议不冒充已核定应收，月表全单参考明确范围',()=>{
 const s:any=source();s.periods=[{id:'p1',sequence:1,status:'OPEN',segments:[],mileages:[]}];s.claims=[{id:'c1',kind:'ACCIDENT',status:'PROPOSED',source:{calculation:{assessmentAmount:10000,grossAmount:3000,sameLossRecoveredAmount:0,amount:3000},incident:{loss:'REPAIRABLE'},offlineHandling:{status:'DISPUTED',note:'线下有异议'},evidence:[]}}];
 const f=buildConfirmationForms(s).forms.find((f:any)=>f.id==='monthly:p1')!,r=f.rows.find((r:any)=>r.key==='accident');assert.equal(r.state,'MISSING');assert.match(r.value,/录入拟计金额/);assert.doesNotMatch(r.value,/核定应收/);assert.match(r.missingHint,/独立复核/);for(const key of ['other','accident','deposit','deadline'])assert.match(f.rows.find((r:any)=>r.key===key).value,/全单参考.*非本月结算金额/);
});
test('已执行场景补充协议不把原出程报价当最新；保留原报价并标明有效变更需核对',()=>{
 const s:any=source(),original={mainMonthlyFen:3000000,sceneMonthlyFen:4500000,startAt:'2026-12-03T10:00:00+08:00',endAt:'2026-12-06T10:00:00+08:00',price:{dailyUpgradeFen:50000,upgradeFen:150000,serviceFeeFen:80000,transportFen:0,totalFen:230000}};
 s.scenes=[{id:'scene1',confirmedOutboundQuote:{snapshot:original},changes:[{id:'change-amended',kind:'LUXURY_SCENE_AMENDMENT',status:'APPLIED',activeQuoteId:'amended-quote'}],effectiveRemedy:{effectiveReturnAt:'2026-12-08T10:00:00+08:00',effectiveReturnDisposition:'RESTORE_MAINCAR',amendmentProof:{changeId:'change-amended',contractId:'SIGNED-AMENDMENT-001',quoteId:'amended-quote',termsVersionId:'terms-2',effectiveAt:'2026-12-05T10:00:00+08:00'}}}];
 const snapshot=JSON.stringify(original),f=buildConfirmationForms(s).forms.find((f:any)=>f.type==='SCENE')!;assert.equal(JSON.stringify(original),snapshot);
 for(const key of ['vehicles','dates','upgrade','fees','restoration','mileage']){const r=f.rows.find((r:any)=>r.key===key);assert.equal(r.state,'MISSING');assert.match(r.value,/原出程报价历史参考/);assert.match(r.value,/SIGNED-AMENDMENT-001/);assert.match(r.missingHint,/补充协议/);}
 assert.match(f.rows.find((r:any)=>r.key==='upgrade').value,/1,500.00/);assert.match(f.rows.find((r:any)=>r.key==='dates').value,/2026\/12\/8/);assert.equal(f.status,'DRAFT');
});

test('R8 原订单交易确认与交付 • 首期、最低承诺和预约确认分别取数，不推定客户确认',()=>{
 const s:any=source(),id='MC202612190123456789ABCDEF',actualAt='2026-12-20T01:22:00Z';
 s.order.id=id;
 Object.assign(s.order.finalPlanSnapshot.mainCarSnapshot,{documentRelease:'R8',billingPolicy:'MONTHLY'});
 s.checkout={id,orderId:id,customerId:'c1',monthlyFen:3000000,depositFen:5000000,requestedStartDate:'2026-12-20',createdAt:'2026-12-19T00:00:00Z'};
 s.contracts=[{id:'sub',kind:'SUBSCRIPTION',electronicTask:{archiveVersion:{contractNumber:'OFFICIAL-91'}}}];
 s.segments=[{id:'seg',sequence:1,deliveryHandoverId:'h1',actualDeliveryAt:actualAt}];
 s.handovers=[{id:'h1',luxurySegmentId:'seg',type:'DELIVERY',actualAt,status:'OBJECTION_SUBMITTED',customerResponse:'OBJECT',confirmedAt:actualAt}];
 const form=(kind:string)=>buildConfirmationForms(s).forms.find((t:any)=>t.type===kind)!;
 const value=(kind:string,key:string)=>form(kind).rows.find((r:any)=>r.key===key)!.value;
 assert.match(value('TRANSACTION','contract'),/OFFICIAL-91/);
 assert.match(value('TRANSACTION','price'),/最低承诺.*90,000.00.*首期合计.*80,000.00/);
 assert.match(value('SEGMENT','contract'),/OFFICIAL-91/);
 assert.doesNotMatch(value('SEGMENT','handover'),/客户微信确认|运营确认起租/);
 assert.doesNotMatch(value('SEGMENT','booking'),/预约确认时点/);
});
