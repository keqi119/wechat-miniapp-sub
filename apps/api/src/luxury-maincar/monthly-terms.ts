import {monthlyTermMonths} from './monthly-version';

// This wording and its SHA are frozen alongside the selected tariff. Future changes need a new version.
export function monthlyTermsText(months:number){
 const selected=monthlyTermMonths(months);
 return [
  '主驾订阅月付特别约定（第 1 版）',
  '本单订阅周期为 '+selected+' 个月，合计 '+selected*30+' 天。每个订阅月为累计实际用车 30 天，每天按 24 小时计算。首次实际交车时启动订阅，自该时点起 12 个月内使用。暂停不延长有效期。',
  '订阅费按签约月费逐月预付。首次交车前支付首月订阅费和合同载明的履约保证金，后续每个订阅月开始前预付当月订阅费。客户无须事先确定单次连续用车时长。',
  '客户申请暂停，平台同意并实际收回车辆后暂停计时。单次用车无整月限制。暂停期间保留履约保证金及未用时长，恢复后从已付余额继续使用。暂停与恢复不重新计收当月租金，也不重置当月里程。主驾和场景换用里程合并累计，未用里程不跨订阅月结转。',
  '届满时未用时长自动作废。最低付费承诺为 3 个月。正常届满时，已付及已列应收订阅费不足 3 个月的，仅补列差额。已付费用不重复收取，未启用且超过最低承诺的月份不再补收。保证金依约统一结算，提前解除等其他情形依相应条款处理。',
  '本特别约定为本单合同及配套文件组成部分。关于起算、单次用车时长、预付、暂停、恢复、里程周期及届满补收的约定如有不一致，以本特别约定为准。'
 ].join('\n');
}
