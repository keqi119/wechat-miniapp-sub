import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomInt,randomUUID} from 'node:crypto';
import {Db} from '../src/common/db';
import {AuthController} from '../src/auth/auth.controller';
import {Access} from '../src/auth/access';
import {bindWechatIdentity,tokenHash} from '../src/auth/auth.service';
import {BillingService} from '../src/billing/billing';

process.env.WECHAT_MINIPROGRAM_APP_ID='wx-multi-old';
process.env.WECHAT_MINIPROGRAM_APP_SECRET='synthetic-secret';
process.env.WECHAT_ADDITIONAL_MINIPROGRAMS_JSON=JSON.stringify([{appId:'wx-multi-new',secret:'synthetic-new-secret'}]);
const phone=()=>`139${randomInt(10000000,99999999)}`;
const guarded={skip:process.env.NODE_ENV!=='test'};
test('database preserves concurrent app identities, scopes sessions and rejects identity reassignment',guarded,async()=>{
  const db=new Db({datasourceUrl:process.env.TEST_DATABASE_URL});const suffix=randomUUID();
  try{
    const consents=[];
    for(const type of ['terms','privacy']){const doc=await db.legalDocument.findFirst({where:{type,status:'PUBLISHED',confirmedAt:{not:null}},orderBy:{version:'desc'}})||await db.legalDocument.create({data:{type,version:1,title:'合成测试协议',content:'Synthetic test document',status:'PUBLISHED',confirmedAt:new Date()}});consents.push({documentId:doc.id,version:doc.version});}
    const mobile=phone(),legacyOpenId=`old-${suffix}`,newOpenId=`new-${suffix}`;
    const existing=await db.customer.create({data:{mobile,openId:legacyOpenId}});
    const provider:any={wechat:async(input:any)=>({mobile,openId:input.appId==='wx-multi-new'?newOpenId:legacyOpenId})};const controller=new AuthController(db,provider);
    const [oldLogin,newLogin]=await Promise.all([controller.wechat({loginCode:'old',phoneCode:'phone',consents},{headers:{}}),controller.wechat({loginCode:'new',phoneCode:'phone',consents},{headers:{'x-miniapp-appid':'wx-multi-new'}})]);
    assert.equal(oldLogin.customer.id,existing.id);assert.equal(newLogin.customer.id,existing.id);
    assert.equal((await db.customer.findUniqueOrThrow({where:{id:existing.id}})).openId,legacyOpenId);
    assert.equal(await db.wechatIdentity.count({where:{customerId:existing.id}}),2);
    assert.equal((await db.customerSession.findUniqueOrThrow({where:{id:tokenHash(newLogin.token)}})).appId,'wx-multi-new');
    const guard=new Access(db),request:any={path:'/api/customer/profile',method:'GET',headers:{authorization:`Bearer ${oldLogin.token}`,'x-miniapp-appid':'wx-multi-new'}};
    const context:any={switchToHttp:()=>({getRequest:()=>request,getResponse:()=>({setHeader(){}})})};await assert.rejects(()=>guard.canActivate(context),(e:any)=>e?.getResponse?.().error?.code==='MINIAPP_SESSION_MISMATCH');
    request.headers.authorization=`Bearer ${newLogin.token}`;assert.equal(await guard.canActivate(context),true);assert.equal(request.customer.openId,newOpenId);
    const other=await db.customer.create({data:{mobile:phone()}});
    await assert.rejects(()=>db.serial(tx=>bindWechatIdentity(tx,other,'wx-multi-new',newOpenId,'wx-multi-old')));
    await assert.rejects(()=>db.serial(tx=>bindWechatIdentity(tx,existing,'wx-multi-new',`changed-${suffix}`,'wx-multi-old')));
    const raceOpenId=`race-${suffix}`;const race=await Promise.allSettled([db.serial(tx=>bindWechatIdentity(tx,existing,'wx-race',raceOpenId,'wx-multi-old')),db.serial(tx=>bindWechatIdentity(tx,other,'wx-race',raceOpenId,'wx-multi-old'))]);
    assert.equal(race.filter(r=>r.status==='fulfilled').length,1);assert.equal(await db.wechatIdentity.count({where:{appId:'wx-race',openId:raceOpenId}}),1);
  }finally{await db.$disconnect();}
});
test('database freezes new app payment identity and refuses active payment reuse from legacy app',guarded,async()=>{
  const db=new Db({datasourceUrl:process.env.TEST_DATABASE_URL}),suffix=randomUUID();
  try{
    const customer=await db.customer.create({data:{mobile:phone(),openId:`old-${suffix}`}});
    const vehicle=await db.vehicle.create({data:{brand:'测试',model:'测试',title:'多应用支付测试',year:2026,city:'上海',mileageKm:0}});
    const plan=await db.subscriptionPlan.create({data:{vehicleId:vehicle.id,name:'测试',months:1,monthlyFeeAmount:100,mileagePerMonthKm:1000,excessMileagePriceAmount:10,energyDescription:'测试',benefits:[],conditions:'测试'}});
    const application=await db.application.create({data:{customerId:customer.id,vehicleId:vehicle.id,subscriptionPlanId:plan.id,profile:{},consents:[],idempotencyKey:suffix,requestHash:suffix}});
    const order=await db.order.create({data:{applicationId:application.id,customerId:customer.id,vehicleId:vehicle.id,finalPlanSnapshot:{},confirmedMileageKm:0}});
    const bill=await db.bill.create({data:{orderId:order.id,customerId:customer.id,type:'SUBSCRIPTION',sequence:1,amount:100,dueDate:new Date(),status:'PENDING'}});
    const sent:any[]=[];const gateway:any={identityForApp:(appId='wx-multi-old')=>({appId,merchantId:'synthetic-merchant'}),create:async(input:any)=>{sent.push(input);return{timeStamp:String(Math.floor(Date.now()/1000)),nonceStr:'nonce',package:'prepay_id=synthetic',signType:'RSA',paySign:'synthetic'};}};
    const service=new BillingService(db,gateway);const result=await service.pay({...customer,appId:'wx-multi-new',openId:'new-openid'},bill.id,`pay-${suffix}`);
    const payment=await db.payment.findUniqueOrThrow({where:{id:result.paymentId}});assert.equal(payment.appId,'wx-multi-new');assert.equal(payment.merchantId,'synthetic-merchant');assert.equal(payment.payerOpenId,'new-openid');assert.equal(sent[0].appId,'wx-multi-new');
    await assert.rejects(()=>service.pay({...customer,appId:'wx-multi-old'},bill.id,`old-${suffix}`),(e:any)=>e?.getResponse?.().error?.code==='PAYMENT_APP_MISMATCH');
    assert.equal(await db.payment.count({where:{billId:bill.id}}),1);assert.equal(sent.length,1);
  }finally{await db.$disconnect();}
});
