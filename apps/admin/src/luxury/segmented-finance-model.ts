export const settlementKinds={MATURITY:'年度届满结算',VOLUNTARY_TERMINATION:'整体自愿提前解除',PROVIDER_TERMINATION:'出租方原因或依法解除',MINIMUM_FULFILLED:'最低时长履行完毕结算',CUSTOMER_BREACH:'严重违约解除结算'};
export const settlementAmounts={minimumShortfallAmount:'最低承诺尚未付足',existingDebtAmount:'既有未清债务',compensationAmount:'提前解除补偿',chargeAmount:'本次应收',depositAppliedAmount:'拟用保证金冲抵',additionalPaymentAmount:'另需补收',refundAmount:'应退保证金余额'};
const count=(v:unknown)=>Number.isSafeInteger(v)&&Number(v)>=0;
export const earlyAmounts={serviceFeeFen:'服务费',upgradeFen:'按实际天数核定升级费',transportFen:'实际履行运输费',totalFen:'核定场景费用',reductionAmount:'原账单减记金额'};
export function readEarlyFinance(v:any,orderId:string,bookingId:string){
 if(v?.orderId!==orderId||v.bookingId!==bookingId||!count(v.revision)||!/^[a-f0-9]{64}$/.test(v.sourceHash)||!v.confirmed||!['confirmedDays','dailyUpgradeFen','confirmedTransportFen','confirmedTotalFen','actualStartAt','actualReturnAt'].every(k=>count(v.confirmed[k])))throw Error('场景实际归还来源与本单不一致');
 const s=v.settlement;if(s&&(s.orderId!==orderId||s.bookingId!==bookingId||!s.id||!count(s.revision)||!/^[a-f0-9]{64}$/.test(s.sourceHash)||!s.amounts||!Object.keys(earlyAmounts).every(k=>count(s.amounts[k]))||!count(s.amounts.chargedDays)))throw Error('场景费用核定来源不完整');return v;
}
export function readSubscriptionFinance(value:any,orderId:string){
 if(value?.orderId!==orderId||!value.financials||!['paidRentAmount','paidMonths','minimumUnpaidMonths','minimumShortfallAmount','depositAvailableAmount'].every(k=>count(value.financials[k]))||!Array.isArray(value.settlements)||!Array.isArray(value.previewBlockers))throw Error('本单资金核对资料不完整，请重新读取');
 for(const s of value.settlements)if(s.orderId!==orderId||!s.id||!count(s.revision)||!/^[a-f0-9]{64}$/.test(s.sourceHash)||!s.amounts||Object.keys(settlementAmounts).some(k=>k==='existingDebtAmount'?s.amounts[k]!==undefined&&!count(s.amounts[k]):!count(s.amounts[k])))throw Error('结算金额或来源与本单不一致，请重新读取');
 return value;
}
