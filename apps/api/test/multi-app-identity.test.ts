import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AuthController } from '../src/auth/auth.controller';
import { Access } from '../src/auth/access';
import { RealIdentityGateway, identitySettings } from '../src/integrations/identity';

process.env.WECHAT_MINIPROGRAM_APP_ID = 'wx-old';
process.env.WECHAT_MINIPROGRAM_APP_SECRET = 'synthetic-old-secret';
process.env.WECHAT_ADDITIONAL_MINIPROGRAMS_JSON = JSON.stringify([{appId:'wx-new',secret:'synthetic-new-secret'}]);
const code = (value:string) => (error:any) => error?.getResponse?.().error?.code === value;
const consents = [{documentId:'terms',version:1},{documentId:'privacy',version:1}];
function fixture() {
  const customer:any={id:'customer-1',mobile:'13800000001',openId:'old-openid',name:'',drivingYears:0};
  const identities:any[]=[], sessions:any[]=[];
  const tx:any={
    customer:{findUnique:async()=>customer,upsert:async({update}:any)=>Object.assign(customer,update),update:async({data}:any)=>Object.assign(customer,data)},
    wechatIdentity:{findUnique:async({where}:any)=>identities.find(row=>Object.entries(where.appId_openId||where.customerId_appId).every(([key,value])=>row[key]===value))||null,upsert:async({create}:any)=>{identities.push(create);return create;}},
    customerSession:{create:async({data}:any)=>{sessions.push(data);return data;}},
    legalDocument:{findFirst:async({where}:any)=>({id:where.type,type:where.type,version:1})},customerConsent:{createMany:async()=>({count:2})},
  };
  return {customer,identities,sessions,db:{...tx,serial:async(fn:any)=>fn(tx)} as any};
}
test('verified same phone in two apps retains legacy OpenID and distinct app sessions',async()=>{
  const f=fixture();const identity:any={wechat:async(input:any)=>({mobile:f.customer.mobile,openId:input.appId==='wx-new'?'new-openid':'old-openid'})};
  const controller=new AuthController(f.db,identity);
  const first=await (controller.wechat as any)({loginCode:'old',phoneCode:'phone',consents},{headers:{}});
  const second=await (controller.wechat as any)({loginCode:'new',phoneCode:'phone',consents},{headers:{'x-miniapp-appid':'wx-new'}});
  assert.equal(first.customer.id,second.customer.id);assert.equal(f.customer.openId,'old-openid');
  assert.deepEqual(f.identities.map(x=>[x.appId,x.openId]),[['wx-old','old-openid'],['wx-new','new-openid']]);
  assert.deepEqual(f.sessions.map(x=>x.appId),['wx-old','wx-new']);assert.equal(second.customer.wechatBound,true);
});
test('unknown app and disagreeing body/header fail before code exchange',async()=>{
  let exchanges=0;const f=fixture();const controller=new AuthController(f.db,{wechat:async()=>{exchanges++;return {mobile:f.customer.mobile,openId:'old-openid'};}} as any);
  await assert.rejects(()=>(controller.wechat as any)({loginCode:'code',phoneCode:'phone',consents},{headers:{'x-miniapp-appid':'wx-unknown'}}),code('MINIAPP_NOT_ALLOWED'));
  await assert.rejects(()=>(controller.wechat as any)({loginCode:'code',phoneCode:'phone',appId:'wx-old',consents},{headers:{'x-miniapp-appid':'wx-new'}}),code('MINIAPP_SCOPE_MISMATCH'));
  assert.equal(exchanges,0);
});
test('old session rejects new app scope; new scope never falls back to legacy OpenID',async()=>{
  let session:any={id:'session',appId:null,expiresAt:new Date(Date.now()+60000),customer:{id:'c',openId:'legacy-openid'}};
  const db:any={customerSession:{findUnique:async()=>session},wechatIdentity:{findUnique:async()=>null},auditLog:{findMany:async()=>[]}};
  const guard=new Access(db);const request:any={path:'/api/customer/profile',method:'GET',headers:{authorization:'Bearer synthetic','x-miniapp-appid':'wx-new'}};
  const context:any={switchToHttp:()=>({getRequest:()=>request,getResponse:()=>({setHeader(){}})})};
  await assert.rejects(()=>guard.canActivate(context),code('MINIAPP_SESSION_MISMATCH'));
  session={...session,appId:'wx-new'};assert.equal(await guard.canActivate(context),true);assert.equal(request.customer.openId,null);assert.equal(request.miniappAppId,'wx-new');
  delete request.headers['x-miniapp-appid'];await assert.rejects(()=>guard.canActivate(context),code('MINIAPP_SESSION_MISMATCH'));
  session={...session,appId:null};assert.equal(await guard.canActivate(context),true);assert.equal(request.customer.openId,'legacy-openid');
});
test('legacy-only payment verification cannot produce old app prepay in a new app session',async()=>{
  const db:any={customerSession:{findUnique:async()=>({appId:'wx-new',expiresAt:new Date(Date.now()+60000),customer:{id:'c',openId:'legacy'}})},wechatIdentity:{findUnique:async()=>({openId:'new'})},auditLog:{findMany:async()=>[]}};
  const request:any={path:'/api/customer/payment-verifications/verification/pay',method:'POST',headers:{authorization:'Bearer synthetic','x-miniapp-appid':'wx-new'}};
  const context:any={switchToHttp:()=>({getRequest:()=>request,getResponse:()=>({setHeader(){}})})};
  await assert.rejects(()=>new Access(db).canActivate(context),code('PAYMENT_VERIFICATION_APP_UNSUPPORTED'));
});
test('code exchange and access token cache use configured app credentials independently',async()=>{
  const seen:any[]=[];let requestedApp='';
  const gateway=new RealIdentityGateway({} as any,identitySettings(),async(url,init)=>{
    if(url.includes('jscode2session')){const params=new URL(url).searchParams;requestedApp=params.get('appid')!;seen.push([requestedApp,params.get('secret')]);return Response.json({openid:`openid-${requestedApp}`});}
    if(url.includes('stable_token')){const body=JSON.parse(init!.body as string);seen.push(['token',body.appid]);return Response.json({access_token:body.appid,expires_in:7200});}
    return Response.json({phone_info:{purePhoneNumber:'13800000001',countryCode:'86',watermark:{appid:requestedApp}}});
  });
  await gateway.wechat({loginCode:'old',phoneCode:'phone'});
  const result=await (gateway.wechat as any)({loginCode:'new',phoneCode:'phone',appId:'wx-new'});
  assert.equal(result.openId,'openid-wx-new');assert.deepEqual(seen,[['wx-old','synthetic-old-secret'],['token','wx-old'],['wx-new','synthetic-new-secret'],['token','wx-new']]);
  await assert.rejects(()=>(gateway.wechat as any)({loginCode:'bad',phoneCode:'phone',appId:'unknown'}),code('MINIAPP_NOT_ALLOWED'));
});
