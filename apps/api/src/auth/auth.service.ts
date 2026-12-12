import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import {ensure} from '../common/errors';
export function passwordHash(password: string) { const salt = randomBytes(16).toString('hex'); return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`; }
export function passwordMatches(password: string, stored: string) { const [salt, encoded] = stored.split(':'); if (!salt || !encoded) return false; const expected = Buffer.from(encoded, 'hex'); const actual = scryptSync(password, salt, 64); return expected.length === actual.length && timingSafeEqual(expected, actual); }
export function token() { return randomBytes(32).toString('hex'); }
export function tokenHash(value: string) { return createHash('sha256').update(value).digest('hex'); }
export async function bindWechatIdentity(tx:any,customer:any,appId:string,openId:string,legacyAppId:string) {
  ensure(appId && openId,503,'WECHAT_UNAVAILABLE','微信身份配置不完整');
  const owner=await tx.wechatIdentity.findUnique({where:{appId_openId:{appId,openId}}});
  const current=await tx.wechatIdentity.findUnique({where:{customerId_appId:{customerId:customer.id,appId}}});
  ensure((!owner || owner.customerId===customer.id)&&(!current || current.openId===openId),409,'IDENTITY_CONFLICT','手机号与微信身份不匹配');
  if(appId===legacyAppId)ensure(!customer.openId || customer.openId===openId,409,'IDENTITY_CONFLICT','手机号与微信身份不匹配');
  await tx.wechatIdentity.upsert({where:{customerId_appId:{customerId:customer.id,appId}},update:{},create:{customerId:customer.id,appId,openId}});
  if(appId===legacyAppId && !customer.openId)await tx.customer.update({where:{id:customer.id},data:{openId}});
}
