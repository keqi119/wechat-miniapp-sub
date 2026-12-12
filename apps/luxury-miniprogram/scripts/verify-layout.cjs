// Offline synthetic layout checks only. No real API, credentials or transactions.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),{spawnSync}=require('node:child_process'),{pathToFileURL}=require('node:url');
const ROOT=path.resolve(__dirname,'..'),BASE=path.resolve(ROOT,'../miniprogram'),source=path.join(ROOT,'.artifacts/production/src'),out=path.join(ROOT,'.artifacts/layout');
fs.mkdirSync(out,{recursive:true});
const {compile}=require(path.join(BASE,'scripts/compile-templates.cjs')),compiled=compile(source),generate=vm.runInNewContext('(function(global){'+compiled.wxml+'})({})',{window:{},console});
const entry={canApply:true,id:'synthetic-package',version:1,title:'豪车季度订阅（合成测试）',description:'按您的用车偏好，由运营确认首台车辆与交付安排。',monthlyFeeText:'¥29,999.00',depositText:'¥60,000.00',months:3,mileageText:'每 3 个月 4500 公里，不跨季度结转',vehicles:[{id:'v1',title:'合成车型 A（展示不代表库存）',brand:'合成品牌',model:'合成车型'}],orderReadiness:{blockers:[{code:'not-ready',message:'季度里程结算及签约流程尚未开放；可提交申请并确认首车安排，暂不能确认建单或付款。'}]}};
const cases=[{name:'home',page:'home',data:{items:[entry],authenticated:true}},{name:'package',page:'luxury-package',data:{entry}},{name:'apply',page:'luxury-apply',data:{entry,profile:{name:'合成客户',mobile:'13800000000'},authenticated:true,legal:{title:'申请说明',version:1}}},{name:'progress',page:'luxury-progress',data:{entry:{id:'synthetic-application',packageSnapshot:entry,statusText:'首车已确认，等待正式方案',assignedVehicle:{title:'合成车型 A'},applicationId:'linked',orderReadiness:entry.orderReadiness}}},{name:'empty',page:'home',data:{items:[]}},{name:'error',page:'luxury-progress',data:{error:'登录已失效，请重新登录。',authRequired:true}}];
const {applicationActionView,luxuryApplicationView}=require('../src/utils/luxury-application');
cases.push({name:'progress-cancelled',page:'luxury-progress',data:{entry:luxuryApplicationView({id:'synthetic-application',status:'FIRST_VEHICLE_CONFIRMED',packageSnapshot:entry,applicationId:'linked',application:{id:'linked',status:'CANCELLED'},assignedVehicle:{title:'历史合成车型'}})}},{name:'progress-cancellable',page:'luxury-progress',data:{entry:luxuryApplicationView({id:'synthetic-application',status:'SUBMITTED',packageSnapshot:entry,canCancel:true})}},{name:'application-blocked',page:'application-detail',data:{application:applicationActionView({id:'linked',status:'AWAITING_CONFIRMATION',statusText:'请核对最终方案',luxuryPackage:{},finalPlan:{revision:1,monthlyFeeText:'¥29,999.00',depositText:'¥60,000.00',termMonths:3,mileageText:'每季度4500公里'},actions:[{id:'reject'}],orderReadiness:entry.orderReadiness}),creditReview:{status:'HISTORICAL'}}});
const terms={...entry,orderReadiness:{ready:false,blockers:[{code:'NEEDS_REVIEW',message:'待选定首车、核验合作授权并出具专用方案'}]},description:'按已选主驾车型、年款与车况标准，由运营确认实车和交付安排。',title:'主驾车型（合成测试）',modelText:'合成品牌 商务轿车',yearsText:'2024 款、2025 款',yearMin:2024,yearMax:2025,categoryText:'商务',conditionStandard:'已核定车况',specialRestrictions:'按约定地点交还',excessText:'¥2.50',mileagePolicy:{quarterAllowanceKm:4500},monthlyFeeText:'¥21,567.00',applicationReadiness:{ready:true,blockers:[]}};
cases.find(c=>c.name==='home').data.items=[terms];
cases.push(
 {name:'maincar-detail',page:'maincar-detail',data:{entry:terms}},
 {name:'maincar-long-amount',page:'maincar-detail',data:{entry:{...terms,monthlyFeeText:'¥21,474,836.47',title:'商务主驾车型与已核定配置、特殊使用限制和年度版本约定'}}},
 {name:'maincar-form',page:'maincar-application',data:{entry:terms,authenticated:true,legal:{title:'主驾申请说明',version:2}}},
 {name:'maincar-progress',page:'maincar-progress',data:{entry:{terms,requestedStartDate:'2027-01-01',statusText:'运营审核中',canCancel:true},detail:true}},
 {name:'maincar-retry',page:'maincar-application',data:{pending:{phase:'readback',body:{requestedStartDate:'2027-01-01'}},authenticated:true}},
 {name:'maincar-error',page:'maincar-progress',data:{error:'来源已变化，请重新读取。'}},
 {name:'maincar-loading',page:'maincar-detail',data:{loading:true}},
 {name:'maincar-use',page:'use',data:{authenticated:true,entry:{terms},subscription:{modelText:terms.modelText,yearsText:terms.yearsText,currentVehicle:'已交付合成实车',statusText:'用车中',endDate:'2027-04-01'}}},
 {name:'maincar-use-empty',page:'use',data:{authenticated:true}},
 {name:'scene',page:'catalog',data:{}},{name:'maincar-mine',page:'mine',data:{authenticated:true}});
cases.push(
 {name:'scoped-entitlements',page:'records',data:{type:'entitlements',scoped:true,scopedOrder:{id:'verified-order',title:'主驾订阅订单'}}},
 {name:'scoped-order',page:'record',data:{type:'orders',record:{id:'verified-order',businessKind:'LUXURY_MAINCAR',contractMode:'ELECTRONIC'},order:{available:true,id:'verified-order',vehicle:{title:'合成主驾车型'},statusText:'使用中',guidance:{title:'服务中',description:'查看当前车辆和已发布账单。'},summaryRows:[],sections:[],contracts:[],bills:[],handovers:[]}}},
 {name:'mutation-401',page:'maincar-application',data:{error:'登录已失效，请重新登录。',authRequired:true}});
const publishedScene={title:'商务场景车型',modelsText:'商务轿车 2025 款',monthlyText:'¥49,999.00',conditionStandard:'车况已核定',specialRestrictions:'按约定地点交还',leadText:'至少提前 3 个工作日',canRequest:true};
const sceneRecord={id:'s',statusText:'财务待核验',startText:'2027-01-01 17:00',endText:'2027-01-04 17:00',serviceEndText:'2027-01-04 17:00',arrangement:'到期直接归还场景车，核对账单、退补及保证金',mainText:'商务主驾'};
const reviewed={id:'s1',statusText:'已复核',netText:'¥21,474,836.47',roundingText:'¥0.01',canRespond:true,lines:[{key:'l',label:'无车期间补偿',amountText:'¥21,474,836.47',period:'2027-01-01 至 2027-01-04',numerator:'123456789123456789',denominator:'2592000000'}]};
cases.push(
 {name:'scene-dates',page:'scene-booking',data:{entry:publishedScene,orders:[{label:'本人已交付主驾 · 订单A'}],order:{label:'本人已交付主驾 · 订单A'},authenticated:true,date:'2027-01-01',time:'17:00',days:3,endText:'2027-01-04 17:00'}},
 {name:'scene-choose-order',page:'scene-booking',data:{entry:publishedScene,authenticated:true,orders:[{id:'A',label:'合成主驾 · 订单A'},{id:'B',label:'合成主驾 · 订单B'}],order:null}},
 {name:'scene-disabled',page:'scene-booking',data:{authenticated:true,entry:{...publishedScene,canRequest:false,blockers:[{message:'当前未开放新场景预约'}]}}},
 {name:'booking-manual-review',page:'scene-booking',data:{pending:{phase:'readback',manualReview:true}}},
 {name:'scene-manual-review',page:'scene-order',data:{pending:{phase:'readback',manualReview:true}}},
 {name:'scene-readback',page:'scene-booking',data:{pending:{phase:'readback'}}},
 {name:'scene-failure',page:'scene-order',data:{error:'报价来源已变化，请重新读取。'}},
 {name:'scene-end',page:'use',data:{authenticated:true,subscription:{modelText:'现行主驾约定',currentVehicle:'目前在用实车',endDate:sceneRecord.serviceEndText},scene:sceneRecord}},
 {name:'scene-quote',page:'scene-order',data:{entry:{...sceneRecord,statusText:'待核对方案',canConfirm:true,quoteCards:[{id:'v3',heading:'待确认出程报价',confirmable:true,revision:3,startText:'2027-01-01 17:00',endText:sceneRecord.endText,expiresText:'2026-12-31 12:00',regionText:'外环内',distanceMeters:0,arrangement:sceneRecord.arrangement,fees:[{label:'整次合计',value:'¥21,474,836.47'}],document:{version:3,body:'合成报价，保留精确起止时点和已核定费用'},vehicles:[{role:'OUTBOUND',modelYear:2025,vin:'SYNTHETIC-VEHICLE'}]}]}}},
 {name:'scene-case',page:'return-guarantee',data:{entry:sceneRecord,record:{facts:[{id:'f',label:'备车通知',canDefer:true},{id:'d',label:'临代实车已实际交付'}],settlements:[]},noticeId:'f'}},
 {name:'scene-finance',page:'return-guarantee',data:{entry:sceneRecord,record:{facts:[],settlements:[reviewed]},settlement:reviewed,preview:{totalAmountFen:50000,amountText:'¥500.00'},finance:{payouts:[{id:'p',amountText:'¥21,474,836.47',maskedAccount:'****1234',cancelText:'¥0.00',statusText:'转账记录待核验'}],refunds:[{id:'refund',statusText:'部分已退',amountText:'¥900.00',remainingText:'¥800.00',completedText:'¥100.00'}],lines:[]}}}
);
const {sceneView}=require('../src/services/scenes');
const {caseView,financeView}=require('../src/services/compensation');
const {when}=require('../src/services/scenes');
const money=v=>'¥'+(v/100).toFixed(2);
const startAt='2027-01-01T09:00:00Z',endAt='2027-01-04T09:00:00Z',customerId='preview',hash='a'.repeat(64);
const booking={id:'s',orderId:'o',customerId,revision:4,startAt,endAt,serviceEndAt:'2027-03-01T09:00:00Z',returnDisposition:'RESTORE_MAINCAR',effectiveReturnDisposition:'RESTORE_MAINCAR',reason:'CUSTOMER_SCENE',status:'AWAITING_SIGNATURE',address:'上海 · 约定交接点',fulfillmentCaseId:'c',availableActions:['CONFIRM'],blockers:[]};
const quoteYear=new Date().getUTCFullYear()+2;
const accepted={id:'original',revision:1,commercialHash:hash,startAt:quoteYear+'-01-01T09:00:00Z',endAt:quoteYear+'-01-04T09:00:00Z',expiresAt:(quoteYear-1)+'-12-29T09:00:00Z',status:'CONFIRMED',region:'INSIDE_OUTER_RING',distanceMeters:0,returnDisposition:'RESTORE_MAINCAR',document:{version:1,body:'按约定时间归还场景车并办理主驾交接。'},vehicles:[{role:'OUTBOUND',vehicleId:'demo1',vin:'SYNTHETIC-A',modelYear:2024},{role:'RETURN',vehicleId:'demo2',vin:'SYNTHETIC-B',modelYear:2025}],price:{returnDisposition:'RESTORE_MAINCAR',serviceFeeFen:80000,dailyUpgradeFen:20000,upgradeFen:60000,transportFen:0,totalFen:140000}};
const proposed={...accepted,id:'revised',commercialHash:'b'.repeat(64),revision:2,status:'PUBLISHED',startAt:quoteYear+'-01-02T09:00:00Z',endAt:quoteYear+'-01-05T09:00:00Z',expiresAt:(quoteYear-1)+'-12-31T09:00:00Z',document:{version:2,body:'新报价调整交接日与地点，等待客户确认。'},region:'OUTSIDE_OUTER_RING',distanceMeters:100000,price:{...accepted.price,transportFen:75000,totalFen:215000}};
const dual=sceneView({...booking,startAt:accepted.startAt,endAt:accepted.endAt,serviceEndAt:quoteYear+'-03-01T09:00:00Z',acceptedQuote:accepted,quote:proposed,fulfillmentCaseId:null},'s','o',customerId);
const effectiveAt=Date.parse('2027-01-09T02:30:00Z'),terminationProof={terminationId:'term',factId:'f-end',factHash:hash,effectiveAt};
const ended=sceneView({...booking,availableActions:[],effectiveReturnDisposition:'TERMINATED',effectiveReturnAt:new Date(effectiveAt).toISOString(),terminationProof},'s','o',customerId);
const caseDto=caseView({id:'c',bookingId:'s',orderId:'o',revision:2,settlements:[],facts:[{id:'request',sourceHash:'b'.repeat(64),kind:'EXIT_REQUESTED',revision:1,availableActions:[]},{id:'f-end',sourceHash:hash,kind:'TERMINATION_EXIT',terminationId:'term',effectiveAt,revision:2,availableActions:[]}]},ended,money,when);
const mixed=financeView({settlementId:'r',sourceHash:hash,revision:3,refunds:[],payouts:[],lines:[{id:'line',kind:'TEMPORARY_COMPENSATION',direction:-1,amount:43500,credits:[],releasedCredits:[{id:'release',creditId:'credit',amount:12000}],cancelledPayouts:[{payoutId:'pay',amount:24000}],adjustments:[{id:'adj',billId:'bill',direction:-1,amount:7500}]}]}, {id:'r',sourceHash:hash,revision:3},money,when);
const postedSettlement={id:'r',statusText:'已记账',netText:'¥435.00',roundingText:'¥0.00',lines:[{key:'confirmed',label:'临时代步补偿更正',amountText:'¥435.00',period:'2027-01-07 10:30 至 2027-01-09 10:30'}]};
cases.push(
 {name:'dual-quote',page:'scene-order',data:{entry:dual}},
 {name:'terminated-detail',page:'scene-order',data:{entry:ended}},
 {name:'terminated-case',page:'return-guarantee',data:{entry:ended,record:caseDto}},
 {name:'terminated-use',page:'use',data:{authenticated:true,subscription:{currentVehicle:'当前分配以实际归还记录为准',modelText:'合成主驾',endDate:ended.serviceEndText},scene:ended}},
 {name:'terminated-history',page:'catalog',data:{authenticated:true,records:[ended,{...dual,id:'active'}],items:[]}},
 {name:'terminated-history-use',page:'use',data:{authenticated:true,entry:{statusText:'历史主驾申请',terms:{title:'已结束的主驾订阅'}}}},
 {name:'mixed-reversal',page:'return-guarantee',data:{entry:ended,record:{...caseDto,settlements:[postedSettlement]},settlement:postedSettlement,finance:mixed}}
);
const {subscriptionView,subscriptionFinanceView,monthlyView,earlyFinanceView}=require('../src/services/subscriptions');
const segmentFixture={id:'seg',revision:2,sequence:1,status:'ACTIVE',months:1,chargedMonths:0,requestedStartDate:'2027-01-01',startDate:'2027-01-01',endDate:'2027-02-01',vehicleTitle:'合成主驾实车',bills:[{id:'b',amount:2000000}],fundingReady:true,availableActions:['REQUEST_RETURN'],requestedReturnDate:'2027-01-30',returnRequestReason:'行程安排'};
const annual=subscriptionView({id:'annual',orderId:'verified-order',revision:2,status:'ACTIVE',contractEffectiveAt:'2026-12-01T16:00:00Z',validUntil:'2027-12-01T16:00:00Z',monthlyFeeAmount:2000000,minimumPaidMonths:3,availableMonths:5,depositRequiredAmount:4000000,usedMonths:0,paidMonths:1,remainingMonths:4,minimumUnpaidMonths:2,monthlyAllowanceKm:2300,excessMileagePriceAmount:1500,segments:[segmentFixture],currentSegment:segmentFixture,canRequestSegment:false,blockers:[]},'verified-order','preview');
const annualFinance=subscriptionFinanceView({orderId:'verified-order',financials:{paidRentAmount:2000000,paidMonths:1,minimumUnpaidMonths:2,minimumShortfallAmount:4000000,depositAvailableAmount:4000000},settlements:[{id:'settlement',orderId:'verified-order',revision:1,sourceHash:hash,status:'REVIEWED',kind:'MATURITY',canConfirm:true,amounts:{minimumShortfallAmount:4000000,existingDebtAmount:0,compensationAmount:0,chargeAmount:4000000,depositAppliedAmount:4000000,additionalPaymentAmount:0,refundAmount:0}}],previewBlockers:[]},'verified-order');
const recordBase=cases.find(v=>v.name==='scoped-order').data;
const responsibility=require('../src/services/responsibility').responsibilityView({id:'s',orderId:'verified-order',segmentId:'s',revision:3,sourceHash:'a'.repeat(64),reason:'PROVIDER_FAULT',actualDeliveryAt:'2027-01-01T00:00:00Z',actualReturnAt:'2027-01-15T00:00:00Z',startedMonths:1,bills:[{id:'bill',sequence:1,amount:2000000}],settlement:{id:'r',orderId:'verified-order',segmentId:'s',revision:2,sourceHash:'b'.repeat(64),status:'EXECUTED',basis:'已核对实际责任与已履行期间，按本版核定退补。',amounts:{chargedMonths:1,originalRentAmount:2000000,rentReductionAmount:500000,commitmentCreditAmount:500000,retainedRentAmount:1500000,compensationAmount:50000},evidence:[],canBindAccount:true,payoutStatus:'RESERVED'}},'verified-order','s');
cases.push({name:'segmented-responsibility',page:'record',data:{...recordBase,luxurySubscription:annual,luxuryFinance:annualFinance,luxuryResponsibilities:[{...responsibility,sequence:1}]}});
cases.push({name:'segmented-order',page:'record',data:{...recordBase,luxurySubscription:annual,luxuryFinance:annualFinance,luxuryUsage:monthlyView({orderId:'verified-order',settlementScope:'MONTH',policyVersion:'LUXURY_MAINCAR_MONTHLY_V1',monthlyAllowanceKm:2300,excessPriceAmount:1500,periods:[{id:'period',sequence:1,startDate:'2027-01-01',endDate:'2027-02-01',status:'OPEN',allowanceKm:2300,usedKm:600,segments:[{id:'trip',vehicleTitle:'合成主驾',startReadingKm:1000,endReadingKm:1600}]}]},'verified-order')}},{name:'segmented-paused',page:'use',data:{authenticated:true,segmentedSubscriptions:[{...annual,status:'PAUSED',statusText:'已暂停，年度资格保留',currentSegment:null}]}},{name:'segmented-reactivate',page:'record',data:{...recordBase,luxurySubscription:{...annual,status:'FULFILLED',statusText:'最低时长已履行',canRequestSegment:true,currentSegment:null,segments:[]},luxuryMonthOptions:[1,2,3,4],luxuryFinance:annualFinance}});
cases.push({name:'scene-early-finance',page:'scene-order',data:{entry:{...dual,segmented:true},earlyFinance:earlyFinanceView({orderId:'o',bookingId:'s',revision:2,sourceHash:hash,confirmed:{confirmedDays:5,dailyUpgradeFen:20000,confirmedTransportFen:10000,confirmedTotalFen:190000,actualStartAt:1796054400000,actualReturnAt:1796140800000},settlement:{id:'early',orderId:'o',bookingId:'s',revision:1,sourceHash:hash,status:'REVIEWED',canConfirm:true,amounts:{chargedDays:3,serviceFeeFen:80000,upgradeFen:60000,transportFen:0,totalFen:140000,reductionAmount:50000}}},'o','s')}});
const renderer=`function render(t){if(t==null)return document.createTextNode('');if(typeof t!=='object')return document.createTextNode(String(t));if(!t.tag||t.tag==='virtual'){const f=document.createDocumentFragment();(t.children||[]).forEach(c=>f.append(render(c)));return f;}const e=document.createElement(t.tag);for(const[k,v]of Object.entries(t.attr||{})){if(/^(bind|catch)/.test(k)||v==null)continue;if(['disabled','hidden','checked'].includes(k)){if(v)e.setAttribute(k,'');}else e.setAttribute(k,String(v));}if(t.tag==='wx-checkbox'){const i=document.createElement('input');i.type='checkbox';e.append(i);}else(t.children||[]).forEach(c=>e.append(render(c)));return e;}`;
for(const item of cases){const tree=generate('pages/'+item.page+'/index.wxml')({loading:false,error:'',...item.data});fs.writeFileSync(path.join(out,item.name+'.html'),`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="${pathToFileURL(path.join(BASE,'scripts/preview/preview.css')).href}"></head><body class="phone-body"><header id="preview-navigation">豪车订阅 · 离线合成排版</header><main id="preview-page"></main><script>${renderer};document.querySelector('#preview-page').append(render(${JSON.stringify(tree).replaceAll('<','\\u003c')}));const styles=(function(global){${compiled.wxss}})({});for(const file of ['app.wxss','pages/${item.page}/index.wxss'])styles(file)('',{deviceWidth:innerWidth,allowIllegalSelector:true});</script></body></html>`);}
const py=`from playwright.sync_api import sync_playwright
from pathlib import Path
import json
out=Path(${JSON.stringify(out)})
results=[]
with sync_playwright() as p:
 browser=p.chromium.launch(channel='msedge',headless=True)
 for width in [320,390,430]:
  page=browser.new_page(viewport={'width':width,'height':844},device_scale_factor=1)
  page.route('http*://**/*',lambda route:route.abort())
  for name in ${JSON.stringify(cases.map(v=>v.name))}:
   page.goto((out/(name+'.html')).as_uri(),wait_until='load')
   assert not page.evaluate('document.documentElement.scrollWidth>innerWidth+1'),(name,width)
   text=page.locator('#preview-page').inner_text()
   assert text.strip(),name
   if name!='maincar-loading': assert '正在读取' not in text,(name,text)
   if name in ['home','package','apply','progress']: assert '合成测试' in text,(name,text)
   if name=='application-blocked':
    assert page.locator('[bindtap=confirmPlan]').count()==0
    assert '确认后创建' not in text
    assert '暂不接受此方案' in text
    assert '暂不能确认建单' in text
   if name=='progress-cancelled':
    assert '历史首车安排' in text and '已释放' in text
    assert '已安排首车' not in text
   if name=='progress-cancellable': assert '确认取消申请' in text
   if name=='maincar-retry': assert '查询提交结果' in text and '按原申请重试' not in text
   if name=='maincar-form': assert page.locator('wx-checkbox[checked]').count()==0 and '请选择日期' in text
   if name=='maincar-use': assert '已交付合成实车' in text and '2027-04-01' in text
   if name=='scene': assert '暂无已发布的场景车型' in text
   if name=='scene-dates': assert '完整 24 小时' in text and '2027-01-04' in text
   if name=='scene-choose-order': assert '选择本次预约使用的订阅' in text and '订单A' in text and '订单B' in text and '提交预约' not in text
   if name=='scene-end': assert '到期直接归还' in text and '待核验' in text
   if name=='scene-quote': assert '21,474,836.47' in text and '确认本版报价' in text
   if name in ['booking-manual-review','scene-manual-review']: assert '人工核实' in text and '查询办理结果' in text and ('查看本人场景记录' if name=='booking-manual-review' else '查看本人订单记录') in text
   if name=='scene-readback': assert '查询办理结果' in text
   if name=='scene-case': assert '本人需要推迟' in text and '实际交付' in text
   if name=='scene-finance': assert '同意本版追回' in text and '剩余' in text and '待核验' in text and page.locator('wx-checkbox[checked]').count()==0
   if name=='dual-quote': assert '已确认出程报价' in text and '待确认出程报价' in text and '1,400.00' in text and '2,150.00' in text and text.count('确认本版报价')==1
   if name=='terminated-detail': assert '终止生效时间' in text and '2027-01-09 10:30' in text and '查看履约保障与退补' in text
   if name=='terminated-case': assert '已申请退出' in text and '订阅终止已核实' in text
   if name=='terminated-use': assert '2027-01-09 10:30' in text and '场景进度与退补记录' in text
   if name=='terminated-history': assert '订阅终止已核实' in text and '待签署' in text
   if name=='terminated-history-use': assert '查看历史场景与退补记录' in text
   if name=='mixed-reversal': assert '释放账单抵扣 ¥120.00' in text and '撤销待发现金补偿 ¥240.00' in text and '恢复账单应付 ¥75.00' in text
   if name=='scene-disabled': assert '当前未开放' in text and '提交预约' not in text
   if name=='maincar-long-amount': assert '21,474,836.47' in text
   if name in ['scoped-order','scoped-entitlements']:
    assert '月里程' not in text and '换车次数' not in text and '里程包' not in text
   if name=='scoped-order': assert '合同' in text and '账单' in text and '交接' in text
   if name=='scoped-entitlements': assert '主驾订阅订单' in text and '查看订单' in text
   if name=='scene-early-finance': assert '核对并确认早还费用' in text and '原账单减记金额' in text and '最低3日' in text
   if name=='segmented-order': assert '年度资格与本次用车' in text and '预约暂停归还' not in text and '更新归还预约' in text and '每服务月包含 2300' in text and '核对并确认本版结算' in text and '里程包' not in text and '季度' not in text
   if name=='segmented-responsibility': assert '责任与退补' in text and '减免中计入最低付费承诺' in text and '本人补偿收款账户' in text and '登记本人收款账户' in text
   if name=='segmented-paused': assert '已暂停，年度资格保留' in text and '本单分段、里程与结算' in text
   if name=='segmented-reactivate': assert '再次启用' in text and '提交本次启用申请' in text
   if name=='mutation-401': assert '请重新登录' in text
   page.screenshot(path=str(out/(name+'-'+str(width)+'.png')),full_page=True)
   results.append({'case':name,'width':width,'overflow':False})
  page.close()
 browser.close()
(out/'report.json').write_text(json.dumps({'scope':'offline synthetic WCC/WCSC layout; not WeChat device verification','checks':results},ensure_ascii=False,indent=2),encoding='utf-8')
print(str(len(results))+' layout checks passed')
`;
const result=spawnSync('python',['-c',py],{encoding:'utf8',maxBuffer:8*1024*1024});process.stdout.write(result.stdout||'');process.stderr.write(result.stderr||'');if(result.error)throw result.error;if(result.status!==0)process.exitCode=result.status||1;
