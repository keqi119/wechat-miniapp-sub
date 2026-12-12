const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {applicationActionView,luxuryApplicationView}=require('../src/utils/luxury-application');
const {patchApplicationDetail}=require('../scripts/application-detail.cjs');
const {createLuxuryApi}=require('../src/services/luxury');
const base=path.resolve(__dirname,'../../miniprogram/src/pages/application-detail');
const blocked={id:'application',status:'AWAITING_CONFIRMATION',luxuryPackage:{},finalPlan:{revision:4,complete:true},actions:[{id:'reject'}],orderReadiness:{ready:false,blockers:[{code:'NOT_READY',message:'季度结算尚未开放，暂不能建单。'}]}};
test('blocked luxury cannot confirm despite status; rejection remains independent',()=>{
 const view=applicationActionView(blocked);assert.equal(view.canConfirmFinalPlan,false);assert.equal(view.canRejectFinalPlan,true);assert.equal(view.orderBlockers[0].message,blocked.orderReadiness.blockers[0].message);
 assert.equal(applicationActionView({...blocked,orderReadiness:undefined,actions:[{id:'confirm'},{id:'reject'}]}).canConfirmFinalPlan,false);
 assert.equal(applicationActionView({...blocked,luxuryPackage:undefined,orderReadiness:undefined,actions:[{id:'confirm'},{id:'reject'}]}).canConfirmFinalPlan,true);
});
test('actual shared page overlay blocks confirm before order promise, while allowing rejection',async()=>{
 const result=patchApplicationDetail(fs.readFileSync(path.join(base,'index.js'),'utf8'),fs.readFileSync(path.join(base,'index.wxml'),'utf8'));let def;const dialogs=[],calls=[];
 vm.runInNewContext(result.script,{Page:v=>def=v,require:id=>id.includes('luxury-application')?{applicationActionView}:id.includes('services')?{performAction:async(...args)=>{calls.push(args);return {};}}:id.includes('config')?{}:{toastError(){},load(){},go(){},confirm(){}},wx:{showModal:o=>{dialogs.push(o.content);o.success({confirm:true});}}});
 const page={...def,data:{...def.data,application:blocked,rejectReason:'不再办理'},setData(v){Object.assign(this.data,v);},refresh:async()=>({})};
 await page.act('confirm');assert.equal(calls.length,0);assert.equal(dialogs.some(t=>/创建正式订单|待签约流程/.test(t)),false);assert.match(dialogs.join(''),/季度结算/);
 await page.act('reject');assert.equal(calls.length,1);assert.equal(calls[0][2],'reject');
 assert.match(result.template,/wx:if="\{\{application.canConfirmFinalPlan\}\}"[^>]*bindtap="confirmPlan"/);
 assert.match(result.template,/application.orderBlockers/);assert.match(result.template,/application.canRejectFinalPlan/);
});
test('linked cancellation or rejection supersedes first-car receipt and retains clearly historical car',()=>{
 for(const status of ['CANCELLED','REJECTED']){const view=luxuryApplicationView({status:'FIRST_VEHICLE_CONFIRMED',applicationId:'linked',application:{id:'linked',status},assignedVehicle:{id:'car',title:'历史车辆'},canCancel:true});assert.equal(view.status,status);assert.equal(view.assignedVehicle,null);assert.equal(view.historicalVehicle.title,'历史车辆');assert.equal(view.canCancel,false);assert.doesNotMatch(view.statusText,/首车已确认/);assert.match(view.vehicleNotice,/已释放/);}
 const live=luxuryApplicationView({status:'FIRST_VEHICLE_CONFIRMED',applicationId:'linked',application:{id:'linked',status:'IN_REVIEW'},assignedVehicle:{id:'car'}});assert.equal(live.assignedVehicle.id,'car');assert.match(live.statusText,/审核/);
});
function harness(){const config={appId:'wxabcdef0123456789',apiBase:'https://api.evsub.ndacar.com',storageKey:'test-session'},memory=new Map([[config.storageKey,{token:'t',customer:{id:'customer'},expiresAt:'2099-01-01'}]]),calls=[];let next=(o)=>o.success({statusCode:200,data:{id:'lux',revision:3,status:'CANCELLED'}});const platform={getStorageSync:k=>memory.get(k),setStorageSync:(k,v)=>memory.set(k,structuredClone(v)),removeStorageSync:k=>memory.delete(k)};return {config,platform,calls,make:()=>createLuxuryApi(config,o=>{calls.push(o);next(o);},platform),next:f=>next=f};}
test('cancel retries frozen revision/reason/key after timeout and reload, then reads without resending POST',async()=>{
 const h=harness();let api=h.make();h.next(o=>o.fail());await assert.rejects(api.cancelLuxuryApplication('lux',{revision:2,reason:'计划有变'}));assert.equal(api.getLuxuryCancellation('lux').phase,'unknown');
 api=h.make();h.next(o=>o.success({statusCode:200,data:{id:'lux',revision:3,status:'CANCELLED'}}));await api.cancelLuxuryApplication('lux',{revision:99,reason:'不得替换'});assert.deepEqual(h.calls[0].data,h.calls[1].data);assert.equal(api.getLuxuryCancellation('lux').phase,'readback');
 h.next(o=>o.fail());await assert.rejects(api.getLuxuryApplication('lux'));assert.equal(api.getLuxuryCancellation('lux').phase,'readback');
 h.next(o=>o.success({statusCode:200,data:{id:'lux',revision:3,status:'CANCELLED'}}));await api.cancelLuxuryApplication('lux',{revision:99,reason:'no'});await api.getLuxuryApplication('lux');assert.equal(h.calls.filter(o=>o.method==='POST').length,2);assert.equal(api.getLuxuryCancellation('lux'),null);
});
test('cancel conflict requires fresh review, rejects blank reasons, and clears pending on account change',async()=>{
 const h=harness(),api=h.make();await assert.rejects(api.cancelLuxuryApplication('lux',{revision:1,reason:' '}));assert.equal(h.calls.length,0);
 h.next(o=>o.success({statusCode:409,data:{error:{code:'REVISION_CONFLICT',message:'版本冲突'}}}));await assert.rejects(api.cancelLuxuryApplication('lux',{revision:1,reason:'取消'}));assert.equal(api.getLuxuryCancellation('lux'),null);
 h.next(o=>o.fail());await assert.rejects(api.cancelLuxuryApplication('lux',{revision:2,reason:'已核对取消'}));h.platform.removeStorageSync(h.config.storageKey);assert.equal(api.getLuxuryCancellation('lux'),null);
});
test('progress page recovers a successful cancellation with GET only and has a reasoned cancellation entry',async()=>{
 let def,cancelCalls=0;const stamp={token:'t',customerId:'c'},state={phase:'readback',reason:'计划有变',revision:2};
 vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,'../src/pages/luxury-progress/index.js'),'utf8'),{Page:v=>def=v,require:id=>id.includes('luxury-application')?{luxuryApplicationView}:id.includes('services')?{getLuxuryCancellation:()=>state,cancelLuxuryApplication:async()=>{cancelCalls++;}}:{loadSession:()=>stamp,sameLoadSession:(a,b)=>a?.token===b?.token,confirm:async()=>true}});
 const page={...def,id:'lux',data:{...def.data},setData(v){Object.assign(this.data,v);},reload:async()=>({entry:{status:'CANCELLED'}})};
 await page.cancelApplication();assert.equal(cancelCalls,0);assert.equal(page.data.cancelMessage,'申请已取消。');
 const template=fs.readFileSync(path.resolve(__dirname,'../src/pages/luxury-progress/index.wxml'),'utf8');assert.match(template,/entry.canCancel && !cancellation/);assert.match(template,/bindinput="onCancelReason"/);assert.match(template,/历史首车安排/);
});
test('unavailable package detail never navigates to application',()=>{
 let def,navigations=0;vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,'../src/pages/luxury-package/index.js'),'utf8'),{Page:v=>def=v,require:id=>id.includes('services')?{}:{go:()=>{navigations++;},toastError(){}}});
 def.apply.call({id:'p',data:{entry:{canApply:false,applicationReadiness:{blockers:[{message:'套餐暂不可申请'}]}}}});assert.equal(navigations,0);
});
