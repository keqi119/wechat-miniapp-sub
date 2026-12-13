import {z} from 'zod';
import {key} from '../common/data';
import {initialId} from './initial-input';
import type {ConfirmedFees} from './designation-terms';

export const designationBillType='BLIND_BOX_DESIGNATION_PREPAY';
export const checkoutInput=z.object({
 signingId:initialId,fingerprint:z.string().regex(/^[0-9a-f]{64}$/),
 idempotencyKey:key.trim().refine(v=>!/[\x00-\x1f\x7f]/.test(v)),
}).strict();

export function canCollectDesignation(terms:ConfirmedFees,channel:string,now:Date){
 if(!['微信支付','微信小程序支付','微信小程序微信支付'].includes(channel.trim()))return false;
 const authorized=!!terms.authorizationEndsAt&&Date.parse(terms.authorizationEndsAt)>+now;
 return Object.values(terms.fees).every(v=>!v||
  (v.creditor==='PLATFORM'?v.collectionAgent==='DIRECT':v.collectionAgent==='PLATFORM'&&authorized)&&
  (v.refundPayer==='PLATFORM'?v.refundAgent==='DIRECT':v.refundAgent==='PLATFORM'&&authorized));
}

export function checkoutAvailability(terms:ConfirmedFees,channel:string,now:Date){
 if(!canCollectDesignation(terms,channel,now))return '请联系平台核对本单约定的收退款主体、代办权限和支付渠道。';
 if(process.env.LUXURY_BLIND_BOX_CHECKOUT_ENABLED!=='true'||process.env.LUXURY_BLIND_BOX_TRANSACTIONS_ENABLED!=='true')
  return '本次换车的线上预付暂未开放。';
 return '';
}

export function receiptWindow(created:Date,expires:Date,confirmed:Date,paid?:Date){
 // Channel timestamps have second precision. Processing time may never extend the hold.
 return !!paid&&+paid>=Math.floor(+created/1000)*1000&&created<=confirmed&&paid<=confirmed&&confirmed<expires;
}
