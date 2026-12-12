import {mainCarApplication,assertMainCarPrice} from '../luxury-maincar/contracts';
import {assertPackageSnapshot,assertLuxuryPricing,LUXURY_DEPOSIT} from '../luxury/policy';
import { z } from 'zod';
import { ensure } from '../common/errors';
import { hash } from '../common/data';
import {assertBlindBoxCandidatePricing} from '../luxury-blindbox/initial-policy';
import { dateOnly } from '../billing/rules';

const id = z.string().trim().min(1).max(200);
const day = z.string().refine(v => { try { dateOnly(v); return true; } catch { return false; } });
const modeSchema = z.enum(['V1_ONE_FEN','V2_ONE_YUAN']);
const scopeSchema = z.object({ applicationId: id, customerId: id, vehicleId: id, startDate: day, firstDueDate: day, reference: z.string().trim().min(1).max(500), pricingMode: modeSchema.optional() }).strict();
const snapshotSchema = z.object({ ruleVersion: modeSchema, scope: scopeSchema, scopeHash: z.string().length(64), standardDepositAmount: z.number().int().nonnegative().max(2147483647), authorizedBy: id, authorizedAt: z.string().datetime() }).strict();
export const ACCEPTANCE_DESCRIPTION = '本单验收报价：12期租金各0.01元（合计0.12元），押金一次性0.01元；本单押金按双方确认金额收取，信用核验档位不变。';
const YUAN_DESCRIPTION = '本单验收报价：12期租金各1.00元（合计12.00元），押金一次性1.00元；本单押金按双方确认金额收取，信用核验档位不变。';
const modeOf = (scope: z.infer<typeof scopeSchema>) => scope.pricingMode ?? 'V1_ONE_FEN';
const amountOf = (scope: z.infer<typeof scopeSchema>) => modeOf(scope) === 'V2_ONE_YUAN' ? 100 : 1;
const descriptionOf = (scope: z.infer<typeof scopeSchema>) => modeOf(scope) === 'V2_ONE_YUAN' ? YUAN_DESCRIPTION : ACCEPTANCE_DESCRIPTION;
function configuredScope(env = process.env) {
  try { const value = scopeSchema.safeParse(JSON.parse(env.ORDER_ACCEPTANCE_SCOPE_JSON || '')); return value.success ? value.data : null; }
  catch { return null; }
}
const sameApplication = (app: any, scope: z.infer<typeof scopeSchema>) => app?.id === scope.applicationId && app.customerId === scope.customerId && app.vehicleId === scope.vehicleId;
const dateValue = (value: unknown) => value instanceof Date && Number.isFinite(value.getTime()) ? value.toISOString().slice(0, 10) : typeof value === 'string' && /^\d{4}-\d{2}-\d{2}(T00:00:00\.000Z)?$/.test(value) ? value.slice(0, 10) : '';
function matchesPrice(value: any, scope: z.infer<typeof scopeSchema>) {
  return value.monthlyFeeAmount === amountOf(scope) && value.depositAmount === amountOf(scope) && value.months === 12 && dateValue(value.startDate) === scope.startDate && dateValue(value.firstDueDate) === scope.firstDueDate;
}
export function acceptancePricingOffer(application: any, env = process.env) {
  if(mainCarApplication(application))return null;
  const scope = configuredScope(env); if (!scope || !sameApplication(application, scope)) return null;
  return { mode: modeOf(scope), monthlyFeeAmount: amountOf(scope), depositAmount: amountOf(scope), months: 12, startDate: scope.startDate, firstDueDate: scope.firstDueDate, reference: scope.reference, description: descriptionOf(scope) };
}
export function finalPlanPricing(application: any, input: any, standardDeposit: number, actor: { id: string; role?: string }) {
  if(mainCarApplication(application)){assertMainCarPrice(application.mainCarSnapshot,input);return {depositAmount:application.mainCarSnapshot.depositAmount,acceptancePricing:undefined};}
  if(application.luxuryPackageSnapshot){assertLuxuryPricing(application.luxuryPackageSnapshot,input);return {depositAmount:LUXURY_DEPOSIT,acceptancePricing:undefined};}
  if (!input.pricingMode || input.pricingMode === 'STANDARD') {
    ensure(input.depositAmount === undefined || input.depositAmount === standardDeposit, 409, 'DEPOSIT_POLICY', '押金必须按当前人工核验档位和月费计算');
    return { depositAmount: standardDeposit, acceptancePricing: undefined };
  }
  ensure(modeSchema.safeParse(input.pricingMode).success, 400, 'PRICING_MODE', '报价方式无效');
  ensure(actor.role === 'ADMIN', 403, 'ACCEPTANCE_PRICE_ROLE', '本单验收报价仅限管理员发布');
  const scope = configuredScope();
  ensure(scope && sameApplication(application, scope) && input.pricingMode === modeOf(scope), 409, 'ACCEPTANCE_PRICE_SCOPE', '本申请尚未配置对应的有效验收报价授权');
  ensure(matchesPrice({ ...input, depositAmount: input.depositAmount ?? amountOf(scope) }, scope), 409, 'ACCEPTANCE_PRICE_MISMATCH', '验收报价金额、12期租期及日期须与本单授权一致');
  return { depositAmount: amountOf(scope), acceptancePricing: snapshotSchema.parse({ ruleVersion: modeOf(scope), scope, scopeHash: hash(scope), standardDepositAmount: standardDeposit, authorizedBy: actor.id, authorizedAt: new Date().toISOString() }) };
}
function storedSnapshot(final: any) {
  const parsed = snapshotSchema.safeParse(final.acceptancePricing);
  ensure(parsed.success, 409, 'ACCEPTANCE_PRICE_SNAPSHOT', '验收报价授权记录不完整');
  const snapshot = parsed.data;
  // Parse before hashing: PostgreSQL JSONB may reorder object keys.
  ensure(snapshot.ruleVersion === modeOf(snapshot.scope) && snapshot.scopeHash === hash(snapshot.scope) && matchesPrice(final, snapshot.scope), 409, 'ACCEPTANCE_PRICE_MISMATCH', '验收报价金额、期限或授权范围已变化');
  return snapshot;
}
export function assertFinalPricing(application: any, final: any, standardDeposit: number) {
  if(application.businessKind==='LUXURY_BLIND_BOX'){assertBlindBoxCandidatePricing(application,final);return;}
  if(mainCarApplication(application)){assertMainCarPrice(application.mainCarSnapshot,final);ensure(final.depositAmount===application.mainCarSnapshot.depositAmount&&final.mainCarSnapshot?.snapshotHash===application.mainCarSnapshot.snapshotHash,409,'MAINCAR_PRICE_CHANGED','最终方案主驾来源不符');return;}
  if(application.luxuryPackageSnapshot){assertPackageSnapshot(final.luxuryPackageSnapshot);assertLuxuryPricing(application.luxuryPackageSnapshot,final);ensure(final.depositAmount===LUXURY_DEPOSIT&&final.luxuryPackageSnapshot?.snapshotHash===application.luxuryPackageSnapshot.snapshotHash,409,'LUXURY_FIXED_PRICE','最终方案套餐快照或固定押金已变化');return;}
  if (final.acceptancePricing == null) { ensure(final.depositAmount === standardDeposit, 409, 'CREDIT_REVIEW_REQUIRED', '押金规则已更新，请重新确认最终方案'); return; }
  const snapshot = storedSnapshot(final), current = configuredScope();
  ensure(current && sameApplication(application, current) && sameApplication(application, snapshot.scope) && hash(current) === snapshot.scopeHash && snapshot.standardDepositAmount === standardDeposit, 409, 'ACCEPTANCE_PRICE_SCOPE', '验收授权或信用核验已变化，请重新核对最终方案');
}
export function acceptancePricingDescription(final: any): string {
  if (final?.acceptancePricing == null) return '';
  return descriptionOf(storedSnapshot(final).scope);
}
