import {ensure} from '../common/errors';
import {PaymentGateway,type PaymentIdentity} from '../common/gateways';

/** Persisted columns take precedence; null records can only use the legacy app. */
export function paymentIdentity(payment:any,gateway:PaymentGateway):PaymentIdentity|undefined {
  if(payment.appId || payment.merchantId || payment.payerOpenId) {
    ensure(payment.appId && payment.merchantId && payment.payerOpenId,409,'PAYMENT_IDENTITY_MISMATCH','原支付身份资料不完整');
    const configured=gateway.identityForApp?.(payment.appId);
    ensure(!configured || configured.merchantId===payment.merchantId,409,'PAYMENT_IDENTITY_MISMATCH','原支付商户配置不匹配');
    return {appId:payment.appId,merchantId:payment.merchantId,payerOpenId:payment.payerOpenId};
  }
  const legacy=gateway.identityForApp?.();
  return legacy?{...legacy,payerOpenId:payment.requestSnapshot?.openId}:undefined;
}
export function assertPaymentIdentity(payment:any,event:Partial<PaymentIdentity>&{status?:string},gateway:PaymentGateway) {
  const expected=paymentIdentity(payment,gateway);
  if(!expected)return;
  const payerRequired=event.status==='SUCCEEDED'||event.payerOpenId!==undefined;
  ensure(event.appId===expected.appId && event.merchantId===expected.merchantId && (!payerRequired || expected.payerOpenId && event.payerOpenId===expected.payerOpenId),409,'PAYMENT_IDENTITY_MISMATCH','支付主体或付款人不匹配');
}
export function assertRefundMerchant(payment:any,event:{merchantId?:string},gateway:PaymentGateway) {
  const expected=paymentIdentity(payment,gateway);
  if(expected)ensure(event.merchantId===expected.merchantId,409,'PAYMENT_IDENTITY_MISMATCH','退款商户与原付款不匹配');
}
