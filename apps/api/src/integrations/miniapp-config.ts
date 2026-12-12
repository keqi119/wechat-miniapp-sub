import { ensure } from '../common/errors';

export interface MiniappCredentials { appId: string; secret: string }
/** The legacy app remains the only implicit default. Additional apps are opt-in. */
export function miniappRegistry(env: NodeJS.ProcessEnv = process.env) {
  const legacyAppId = env.WECHAT_MINIPROGRAM_APP_ID || '';
  let additional: unknown = [];
  try { additional = JSON.parse(env.WECHAT_ADDITIONAL_MINIPROGRAMS_JSON || '[]'); }
  catch { ensure(false,503,'MINIAPP_CONFIG_INVALID','小程序应用配置无效'); }
  ensure(Array.isArray(additional) && additional.length <= 20,503,'MINIAPP_CONFIG_INVALID','小程序应用配置无效');
  const seen = new Set([legacyAppId]);
  const additionalApps: MiniappCredentials[] = additional.map((value:any) => {
    ensure(value && typeof value.appId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value.appId) && typeof value.secret === 'string' && value.secret.length > 0 && !seen.has(value.appId),503,'MINIAPP_CONFIG_INVALID','小程序应用配置无效');
    seen.add(value.appId);return {appId:value.appId,secret:value.secret};
  });
  ensure(!additionalApps.length || legacyAppId,503,'MINIAPP_CONFIG_INVALID','旧小程序应用配置缺失');
  return {legacyAppId,additionalApps};
}
export function resolveMiniappAppId(request?: {headers?:Record<string,unknown>}, bodyAppId?: unknown, env:NodeJS.ProcessEnv=process.env) {
  const {legacyAppId,additionalApps}=miniappRegistry(env);
  const candidates=[request?.headers?.['x-miniapp-appid'],request?.headers?.['x-miniapp-app-id'],bodyAppId].filter(v=>v!==undefined);
  ensure(candidates.every(v=>typeof v==='string' && /^[A-Za-z0-9_-]{1,64}$/.test(v)),400,'MINIAPP_APP_ID_INVALID','小程序应用标识无效');
  ensure(new Set(candidates).size<=1,400,'MINIAPP_SCOPE_MISMATCH','小程序应用标识不一致');
  const appId=(candidates[0] as string|undefined)??legacyAppId;
  ensure(!candidates.length || appId===legacyAppId || additionalApps.some(app=>app.appId===appId),403,'MINIAPP_NOT_ALLOWED','小程序应用未授权');
  return appId;
}
