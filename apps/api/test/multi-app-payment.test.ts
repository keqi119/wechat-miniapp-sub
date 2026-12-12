import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,createSign,createCipheriv,verify} from 'node:crypto';
import {WechatPaymentGateway} from '../src/integrations/wechat-payment';
import {BillingService} from '../src/billing/billing';
const keys=generateKeyPairSync('rsa',{modulusLength:2048}),privateKey=keys.privateKey.export({type:'pkcs8',format:'pem'}).toString(),publicKey=keys.publicKey.export({type:'spki',format:'pem'}).toString();
const now=1800000000000;
const settings={enabled:true,appId:'wx-old',additionalAppIds:['wx-new'],merchantId:'merchant',serial:'merchant-serial',privateKey,apiV3Key:'a'.repeat(32),notifyUrl:'https://example.test/pay',refundNotifyUrl:'https://example.test/refund',verifier:()=>publicKey};
const route={appId:'wx-new',merchantId:'merchant',payerOpenId:'new-openid'};
function signed(data:any){const text=JSON.stringify(data),timestamp=String(now/1000),nonce='nonce';return {text,headers:{'wechatpay-timestamp':timestamp,'wechatpay-nonce':nonce,'wechatpay-serial':'test-key','wechatpay-signature':createSign('RSA-SHA256').update(`${timestamp}\n${nonce}\n${text}\n`).sign(privateKey,'base64')}};}
function notification(data:any){const nonce='012345678901',cipher=createCipheriv('aes-256-gcm',Buffer.from(settings.apiV3Key),nonce);cipher.setAAD(Buffer.from('transaction'));const bytes=Buffer.concat([cipher.update(JSON.stringify(data)),cipher.final(),cipher.getAuthTag()]);return signed({id:'event',event_type:'TRANSACTION.SUCCESS',resource:{algorithm:'AEAD_AES_256_GCM',nonce,associated_data:'transaction',ciphertext:bytes.toString('base64')}});}
const transaction={appid:'wx-new',mchid:'merchant',out_trade_no:'pay1',transaction_id:'txn',trade_state:'SUCCESS',payer:{openid:'new-openid'},amount:{total:100,currency:'CNY'}};
test('selected app signs JSAPI parameters and sends its own OpenID; unknown app is refused',async()=>{
  let calls=0;const gateway=new WechatPaymentGateway(settings,async(_url,init)=>{calls++;const body=JSON.parse(init!.body as string);assert.equal(body.appid,'wx-new');assert.equal(body.payer.openid,'new-openid');const r=signed({prepay_id:'prepay'});return new Response(r.text,{headers:r.headers});},()=>now);
  const params=await gateway.create({paymentId:'pay1',amount:100,openId:'new-openid',description:'bill',...route} as any);
  assert.equal(verify('RSA-SHA256',Buffer.from(`wx-new\n${params.timeStamp}\n${params.nonceStr}\n${params.package}\n`),publicKey,Buffer.from(params.paySign,'base64')),true);
  await assert.rejects(()=>gateway.create({paymentId:'pay1',amount:100,openId:'new-openid',description:'bill',appId:'unknown'} as any));assert.equal(calls,1);
});
test('signed query must match persisted app, merchant and payer',async()=>{
  let body:any=transaction;const gateway=new WechatPaymentGateway(settings,async()=>{const r=signed(body);return new Response(r.text,{headers:r.headers});},()=>now);
  assert.equal((await (gateway.query as any)('pay1',route)).appId,'wx-new');
  for(const wrong of [{appid:'wx-old'},{mchid:'other'},{payer:{openid:'old-openid'}}]){body={...transaction,...wrong};await assert.rejects(()=>(gateway.query as any)('pay1',route));}
});
test('pending and closed query may omit payer but successful receipt must include original payer',async()=>{
  let body:any={...transaction,trade_state:'NOTPAY',payer:undefined};const gateway=new WechatPaymentGateway(settings,async()=>{const r=signed(body);return new Response(r.text,{headers:r.headers});},()=>now);
  assert.equal((await gateway.query('pay1',route)).status,'PENDING');
  body={...body,trade_state:'CLOSED'};assert.equal((await gateway.query('pay1',route)).status,'CLOSED');
  body={...body,trade_state:'SUCCESS'};await assert.rejects(()=>gateway.query('pay1',route));
});
test('verified callbacks expose app and payer so settlement rejects wrong stored identity',async()=>{
  const gateway=new WechatPaymentGateway(settings,fetch,()=>now),n=notification(transaction),event:any=gateway.decodeNotification(n.text,n.headers);
  assert.equal(event.appId,'wx-new');assert.equal(event.merchantId,'merchant');assert.equal(event.payerOpenId,'new-openid');
  const payment:any={id:'pay1',customerId:'customer',status:'CLOSED',amount:100,appId:'wx-new',merchantId:'merchant',payerOpenId:'new-openid',bill:{orderId:'order'}};
  const tx:any={payment:{findUnique:async()=>payment},$queryRaw:async()=>[]};const service=new BillingService({serial:async(fn:any)=>fn(tx)} as any,gateway);
  for(const wrong of [{appId:'wx-old'},{merchantId:'other'},{payerOpenId:'old-openid'},{payerOpenId:undefined}])await assert.rejects(()=>service.settle('pay1',{...event,...wrong}),(e:any)=>e?.getResponse?.().error?.code==='PAYMENT_IDENTITY_MISMATCH');
});
test('legacy payment query uses original app and frozen request OpenID, never current customer identity',async()=>{
  const payment:any={id:'pay1',amount:100,status:'CLOSED',appId:null,merchantId:null,payerOpenId:null,requestSnapshot:{openId:'old-openid'},bill:{orderId:'order'}};
  let body:any={...transaction,appid:'wx-old',payer:{openid:'old-openid'},trade_state:'NOTPAY'};
  const gateway=new WechatPaymentGateway(settings,async()=>{const r=signed(body);return new Response(r.text,{headers:r.headers});},()=>now);
  const tx:any={payment:{findUnique:async()=>payment,findUniqueOrThrow:async()=>payment},$queryRaw:async()=>[]};const service=new BillingService({...tx,serial:async(fn:any)=>fn(tx)} as any,gateway);
  assert.equal((await service.sync('pay1')).status,'CLOSED');
  body={...body,payer:{openid:'new-openid'}};await assert.rejects(()=>service.sync('pay1'));
});
test('refund settlement rejects merchant different from original payment before updating money',async()=>{
  const payment={...route,id:'pay1',amount:100,bill:{orderId:'order',type:'SUBSCRIPTION'}},refund={id:'refund1',paymentId:'pay1',amount:50,status:'PROCESSING',payment};
  const tx:any={refund:{findUnique:async()=>refund},$queryRaw:async()=>[]};const gateway=new WechatPaymentGateway(settings,fetch,()=>now),service=new BillingService({serial:async(fn:any)=>fn(tx)} as any,gateway);
  await assert.rejects(()=>service.settleRefund('refund1',{status:'SUCCEEDED',providerRefundId:'r1',paymentId:'pay1',amount:50,totalAmount:100,merchantId:'wrong'}),(e:any)=>e?.getResponse?.().error?.code==='PAYMENT_IDENTITY_MISMATCH');
});
