const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function check(ok){if(!ok)throw Error('结算来源或所选明细已变化，请重新核对。');}
const kinds={LATE_SURCHARGE:'延迟归还附加费',CONTINUED_UPGRADE:'继续使用升级费',OCCUPIED_RENT:'占用车辆租金',TEMPORARY_COMPENSATION:'临时代步补偿',TEMPORARY_PRICE_DIFFERENCE:'临代车型差额',NO_VEHICLE_COMPENSATION:'无车期间补偿',NO_VEHICLE_SERVICE_REMISSION:'无车期间服务费减免',UNPERFORMED_SERVICE_REDUCTION:'未履行期间服务费退减'};
const facts={TERMINATION_EXIT:'订阅终止已核实',TEMPORARY_OFFER:'临时代步方案',TEMPORARY_ACCEPTED:'已接受临代方案',TEMPORARY_DECLINED:'已谢绝临代方案',TEMPORARY_DELIVERY:'临代实车已交付',READY_NOTICE:'备车通知',CUSTOMER_DEFERRED:'本人已请求推迟交接',RESPONSIBILITY:'责任区间已记录',EXIT_REQUESTED:'已申请退出',NATURAL_EXPIRY:'订阅自然到期'};
const states={DUE:'待退款',PERFORMED:'退款已核验',DEADLINE_PASSED_REVIEW:'期限已过，待复核',CALENDAR_REQUIRED:'办理日历待核对',RECONCILIATION_REQUIRED:'资金待对账',REVIEWED:'已复核',CUSTOMER_CONFIRMED:'客户回应已记录',EXECUTED:'已记账',RESERVED:'待办理',RECORDED:'转账记录待核验',UNKNOWN:'转账结果待查',FAILED:'转账失败',CONFIRMED:'已核验',PAID:'已核验支付',CANCELLED:'已撤销',OPEN:'待办理',PARTIAL:'部分已完成',COMPLETED:'已完成',PENDING:'待办理'};
function caseView(c,s,money,when){
 check(c.id===s.fulfillmentCaseId&&c.bookingId===s.id&&c.orderId===s.orderId&&Number.isSafeInteger(c.revision)&&Array.isArray(c.facts)&&Array.isArray(c.settlements));
 const ends=c.facts.filter(f=>f.kind==='TERMINATION_EXIT');
 if(s.effectiveReturnDisposition==='TERMINATED'){
  const p=s.terminationProof,f=ends[0];
  check(ends.length===1&&p&&f.id===p.factId&&f.sourceHash===p.factHash&&digest(f.sourceHash)&&f.terminationId===p.terminationId&&f.effectiveAt===p.effectiveAt);
 }else check(ends.length===0);
 return {...c,facts:c.facts.map(f=>{check(f.id&&digest(f.sourceHash)&&Array.isArray(f.availableActions));return {...f,title:f.title||c.facts.find(o=>o.kind==='TEMPORARY_OFFER'&&o.id===f.offerId)?.title||'',label:facts[f.kind]||f.kind,atText:f.notifiedAt||f.effectiveAt?when(f.notifiedAt||f.effectiveAt):'',period:f.startAt?when(f.startAt)+' 至 '+(f.endAt?when(f.endAt):'持续中'):'',monthlyText:f.monthlyFen!=null?money(f.monthlyFen):'',
 canDefer:f.kind==='READY_NOTICE'&&f.availableActions.includes('defer-handover'),canRespond:f.kind==='TEMPORARY_OFFER'&&f.availableActions.includes('temporary-response')};}),
 settlements:c.settlements.map(r=>{check(r.caseId===c.id&&r.id&&digest(r.sourceHash)&&Number.isSafeInteger(r.revision)&&Array.isArray(r.availableActions)&&Array.isArray(r.calculation?.lines));
 return {...r,statusText:states[r.status]||r.status,canRespond:r.availableActions.includes('respond')&&r.availableActions.includes('recovery-preview'),canExit:r.availableActions.includes('exit-request'),netText:money(r.calculation.netFen),roundingText:money(r.calculation.roundingAdjustmentFen),
 lines:r.calculation.lines.map(l=>{check(l.key&&/^-?\d+$/.test(l.numerator)&&/^[1-9]\d*$/.test(l.denominator));return {...l,label:kinds[l.kind]||l.kind,amountText:money(l.displayFen),period:when(l.startAt)+' 至 '+when(l.endAt),disputed:r.disputedLineKeys.includes(l.key)};})};})};
}
function financeView(f,s,money,when){
 check(f.settlementId===s.id&&f.sourceHash===s.sourceHash&&f.revision===s.revision&&Array.isArray(f.payouts)&&Array.isArray(f.refunds)&&Array.isArray(f.lines));
 return {deadlineText:f.deadline?.dueAt?when(f.deadline.dueAt):f.deadline?'工作日日历待核对':'',payouts:f.payouts.map(p=>{check(p.id&&Number.isInteger(p.revision)&&(!p.maskedAccount||/^\*{4}\d{4}$/.test(p.maskedAccount)));return {id:p.id,revision:p.revision,amountText:money(p.amount),cancelText:money(p.cancelledAmount),statusText:states[p.status]||p.status,maskedAccount:p.maskedAccount,paidText:p.paidAt?when(p.paidAt):'',canBind:p.availableActions?.includes('bindAccount')===true,blockers:(p.blockers||[]).map(k=>({ELECTRONIC_IDENTITY_REQUIRED:'本人实名信息待核验',PAYOUT_ACCOUNT_REQUIRED:'待登记本人收款账户',PAYOUT_ORIGINAL_RESULT_REQUIRED:'原转账结果待核验'}[k]||k))};}),
 refunds:f.refunds.map(r=>({id:r.id,statusText:states[r.status]||r.status,amountText:money(r.amount),completedText:money(r.completedAmount),remainingText:money(r.remainingAmount),dueText:r.dueAt?when(r.dueAt):'',requiresReview:r.requiresRefundSourceReview})),
 lines:f.lines.map(l=>({id:l.id,label:kinds[l.kind]||l.kind,amountText:money(l.amount),reversed:l.direction===-1,credits:l.credits.map(v=>({id:v.id,amountText:money(v.amount),releasedText:money(v.releasedAmount)})),releasedCredits:l.releasedCredits.map(v=>({id:v.id,creditId:v.creditId,amountText:money(v.amount)})),
 cancelledPayouts:l.cancelledPayouts.map(v=>({payoutId:v.payoutId,amountText:money(v.amount)})),
 adjustments:l.adjustments.map(v=>{check([1,-1].includes(v.direction));return {id:v.id,billId:v.billId,amountText:money(v.amount),directionText:v.direction===-1?'恢复账单应付':'减少账单应付'};})}))};
}
function recoveryView(p,s,keys,owner,money){
 check(p.customerId===owner&&p.sourceHash===s.sourceHash&&digest(p.recoveryHash)&&Number.isSafeInteger(p.totalAmountFen)&&p.totalAmountFen>=0&&Array.isArray(p.recoveryLines));
 return {settlementId:s.id,sourceHash:p.sourceHash,revision:s.revision,disputedLineKeys:keys.slice(),recoveryHash:p.recoveryHash,totalAmountFen:p.totalAmountFen,amountText:money(p.totalAmountFen),lines:p.recoveryLines.map(l=>({id:l.originalLineId,amountText:money(l.amount)}))};
}
function settlementDecision(s,keys,p,accepted){
 check(s?.availableActions.includes('respond')&&p?.settlementId===s.id&&p.revision===s.revision&&digest(p.sourceHash)&&p.sourceHash===s.sourceHash&&JSON.stringify(keys)===JSON.stringify(p.disputedLineKeys)&&new Set(keys).size===keys.length&&keys.every(k=>s.calculation.lines.some(l=>l.key===k)));
 check(Number.isSafeInteger(p.totalAmountFen)&&p.totalAmountFen>=0&&digest(p.recoveryHash)&&(!p.totalAmountFen||accepted===true));
 return {revision:s.revision,sourceHash:s.sourceHash,decision:keys.length?'DISPUTED':'ACCEPTED',disputedLineKeys:keys,...(p.totalAmountFen?{acceptedRecoveryHash:p.recoveryHash}:{})};
}
module.exports={caseView,financeView,recoveryView,settlementDecision};
