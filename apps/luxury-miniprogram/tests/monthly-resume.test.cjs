const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {subscriptionView,createSubscriptionApi}=require('../src/services/subscriptions');
const policy='MAINCAR_30D_PREPAID_V1',day=86400000,fee=4099900;
const start='2027-01-01T03:00:00Z',until='2028-01-01T03:00:00Z',date='2027-04-15';
function sample(status='PAUSED',used=8.5*day){
 const waiting=status==='NOT_STARTED',expired=status==='EXPIRED'?90*day-used:0;
 const remaining=90*day-used-expired,startedMonths=status==='ACTIVE'?Math.floor(used/(30*day))+1:Math.ceil(used/(30*day));
 const validUntil=waiting?null:until,paidMonths=waiting?0:1,paid=Math.min(remaining,Math.max(0,paidMonths*30*day-used));
 const required=!paid&&!!remaining&&status!=='RETURN_REVIEW';
 return {id:'sub',orderId:'o',customerId:'c',revision:4,status:status==='ACTIVE'?'ACTIVE':'PAUSED',contractEffectiveAt:'2026-12-15T03:00:00Z',validUntil,
  billingPolicy:policy,monthlyFeeAmount:fee,minimumPaidMonths:3,availableMonths:3,depositRequiredAmount:2*fee,
  usedMonths:used/(30*day),paidMonths,remainingMonths:remaining/(30*day),minimumUnpaidMonths:3-paidMonths,monthlyAllowanceKm:1500,
  excessMileagePriceAmount:1500,currentSegment:null,segments:[],canRequestSegment:status==='PAUSED',blockers:[],
  monthlyUse:{status,startedAt:waiting?null:start,validUntil,usedMs:used,remainingMs:remaining,expiredMs:expired,
   currentMonthRemainingMs:Math.min(remaining,startedMonths*30*day-used),startedMonths},
  monthlyPayment:{requiredSequence:required?paidMonths+1:null,requiredAmount:required?fee:0,
   nextDueAt:status==='ACTIVE'?'2027-01-31T03:00:00Z':null,prepaidRemainingMs:paid}};
}
const view=s=>subscriptionView(s,'o','c');
const segment={id:'turn',orderId:'o',revision:0,sequence:2,status:'REQUESTED',requestedStartDate:date,months:3,bills:[],fundingReady:false};
test('月付首交前不提前起算有效期，暂停后展示实际可用、当期及预付余额',()=>{
 const pending=view(sample('NOT_STARTED',0));
 assert.match(pending.validUntilText,/首次交车/);
 assert.match(pending.statusText,/待首次交车/);
 const paused=view(sample());
 assert.equal(paused.monthly.remainingText,'81 天 12 小时');
 assert.equal(paused.monthly.usedText,'8 天 12 小时');
 assert.equal(paused.monthly.currentText,'21 天 12 小时');
 assert.equal(paused.monthly.prepaidText,'21 天 12 小时');
 assert.equal(paused.monthly.startText,'2027-01-01 11:00');
 assert.equal(paused.validUntilText,'2028-01-01 11:00');
 assert.equal(paused.canRequestSegment,true);
 const active=sample('ACTIVE');active.segments=[{...segment,status:'ACTIVE',actualDeliveryAt:start,pauseApprovedAt:'2027-01-09T02:00:00Z',availableActions:['RETURN']}];active.currentSegment=active.segments[0];
 assert.equal(view(active).monthly.dueText,'2027-01-31 11:00');
 assert.equal(view(active).currentSegment.canRequestReturn,false);
 assert.match(view(active).currentSegment.pauseText,/实际收车/);
 const boundary=view(sample('PAUSED',30*day));
 assert.equal(boundary.monthly.currentText,'0 分钟');
 assert.equal(boundary.monthly.requiredText,'¥40,999.00');
 assert.equal(view(sample('PAUSED',30*day-1)).monthly.prepaidText,'不足 1 分钟');
 assert.equal(view(sample('EXPIRED')).monthly.expiredText,'81 天 12 小时');
});
test('不混用旧合同、错误归属、临界余额或终止状态',()=>{
 const s=sample();
 for(const patch of [{billingPolicy:undefined},{billingPolicy:'future'},{customerId:'different'},{validUntil:null},
  {monthlyUse:{...s.monthlyUse,usedMs:0}},{monthlyPayment:{...s.monthlyPayment,requiredAmount:-1}}])assert.throws(()=>view({...s,...patch}));
 for(const blocked of [sample('RETURN_REVIEW'),sample('EXPIRED'),sample('EXHAUSTED',90*day),{...s,status:'TERMINATED'}])
  assert.equal(view({...blocked,canRequestSegment:true}).canRequestSegment,false);
});
test('续用只提交日期，新版回执不与旧版串单，网络重试不改原日期或重复办理',async()=>{
 const result={...sample(),revision:5,segments:[segment],canRequestSegment:false};
 const old={...result,usedMonths:1,remainingMonths:2,billingPolicy:undefined,monthlyUse:undefined,monthlyPayment:undefined};
 const db=new Map([['s',{token:'t',customer:{id:'c'},expiresAt:'2099-01-01'}]]),calls=[],replies=[old,result,null,result];
 const make=()=>createSubscriptionApi({storageKey:'s',apiBase:'https://local.invalid'},o=>{calls.push(o);const v=replies.shift();if(v)o.success({statusCode:200,data:v});else o.fail();},
  {getStorageSync:k=>db.get(k),setStorageSync:(k,v)=>db.set(k,v),removeStorageSync:k=>db.delete(k)});
 const input={revision:4,requestedStartDate:date};
 await assert.rejects(make().requestLuxurySegment('o',input));
 assert.equal(make().luxurySubscriptionPending('o').phase,'unknown');
 await assert.rejects(make().requestLuxurySegment('o',{...input,requestedStartDate:'2027-04-17'}));
 assert.equal(make().luxurySubscriptionPending('o').phase,'readback');
 assert.deepEqual(calls.map(v=>v.method),['POST','POST','GET']);
 assert.deepEqual(Object.keys(calls[0].data).sort(),['idempotencyKey','requestedStartDate','revision']);
 assert.deepEqual(calls[0].data,calls[1].data);
 assert.equal((await make().requestLuxurySegment('o',input)).segments[0].id,segment.id);
 assert.equal(make().luxurySubscriptionPending('o'),null);
 assert.deepEqual(calls.map(v=>v.method),['POST','POST','GET','GET']);
});
test('订单恢复使用实际订单号，只核对日期与预付余额，旧合同仍提交整数月数',async()=>{
 const calls=[],dialogs=[];
 const services={luxurySubscriptionOwner:()=> 'owner',luxurySubscriptionPending:()=>null,requestLuxurySegment:async(...args)=>calls.push(args)};
 const ctx={module:{exports:{}},require:key=>key.includes('services')?services:key==='./page'?{confirm:async(...args)=>{dialogs.push(args.join(' '));return true;}}:{methods:{}}};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/utils/segmented-order-page.js'),'utf8'),ctx);
 const page={data:{id:'o',luxurySubscription:view(sample()),luxuryStartDate:date,luxuryRequestedMonths:2},setData(v){Object.assign(this.data,v);},reload:async()=>{}};
 const submit=()=>ctx.module.exports.methods.luxuryAction.call(page,{currentTarget:{dataset:{kind:'create'}}});
 await submit();
 assert.equal(calls[0][0],'o');assert.equal('months' in calls[0][1],false);
 assert.match(dialogs[0],/21 天 12 小时/);
 page.data.luxurySubscription=view({...sample(),billingPolicy:undefined,monthlyUse:undefined,monthlyPayment:undefined,usedMonths:1,remainingMonths:2});
 page.data.luxuryStartDate=date;page.data.luxuryRequestedMonths=2;
 await submit();assert.equal(calls[1][1].months,2);
});
test('用车页与订单区分可用余额和已付时长，月付续用没有月数选择器',()=>{
 const use=fs.readFileSync(path.join(__dirname,'../src/pages/use/index.wxml'),'utf8');
 const order=fs.readFileSync(path.join(__dirname,'../scripts/segmented-order.wxml'),'utf8');
 for(const source of [use,order]){
  assert.match(source,/monthly\.remainingText/);
  assert.match(source,/monthly\.prepaidText/);
  assert.match(source,/monthly\.requiredText/);
  assert.match(source,/monthly\.dueText/);
  assert.match(source,/恢复用车/);
 }
 assert.match(order,/<block wx:if="{{!luxurySubscription\.monthly}}">\s*<view>本次用车月数<\/view>\s*<picker[^>]*bindchange="luxuryMonths"/);
 assert.match(order,/segment\.pauseText/);
 assert.match(order,/monthly\.expiredText/);
 assert.ok(order.indexOf('恢复用车')<order.indexOf('累计用车'));
 assert.ok(order.indexOf('提交用车预约')<order.lastIndexOf('履约保证金'));
 assert.match(order,/monthlyPayment\.prepaidRemainingMs \|\| !luxurySubscription\.monthly\.requiredText/);
});
