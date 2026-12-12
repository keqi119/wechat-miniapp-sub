const count=(v:unknown)=>Number.isSafeInteger(v)&&Number(v)>=0;
export const responsibilityAmounts={originalRentAmount:'原租金',rentReductionAmount:'核定减记租金',commitmentCreditAmount:'减免中计入最低付费承诺',retainedRentAmount:'核定保留租金',compensationAmount:'应付客户补偿'};
export function readResponsibility(v:any,orderId:string,segmentId:string){
 if(v?.orderId!==orderId||v.segmentId!==segmentId||!count(v.revision)||!/^[a-f0-9]{64}$/.test(v.sourceHash)||!['PROVIDER_FAULT','LEGAL_TERMINATION'].includes(v.reason)||!Number.isFinite(Date.parse(v.actualDeliveryAt))||!Number.isFinite(Date.parse(v.actualReturnAt))||!count(v.startedMonths)||!Array.isArray(v.bills)||v.bills.some((b:any)=>!b.id||!count(b.amount)||!count(b.sequence)))throw Error('本段实际归还责任来源待核对');
 const s=v.settlement;if(s&&(s.orderId!==orderId||s.segmentId!==segmentId||!s.id||!count(s.revision)||!/^[a-f0-9]{64}$/.test(s.sourceHash)||!s.amounts||!count(s.amounts.chargedMonths)||Object.keys(responsibilityAmounts).some(k=>!count(s.amounts[k]))))throw Error('本段责任核定金额或来源不完整');return v;
}
export function buildResponsibility(source:any,v:Record<string,any>){
 if(!count(v.chargedMonths)||v.chargedMonths>source.startedMonths||!count(v.compensationAmount)||typeof v.basis!=='string'||v.basis.trim().length<10||v.basis.trim().length>3000||!Array.isArray(v.evidenceFileIds)||!v.evidenceFileIds.length||source.reason==='LEGAL_TERMINATION'&&!v.terminationId)throw Error('请逐项填写计费月数、补偿、责任依据与所需解除来源，不得省略核定');
 const eligible=new Set([...source.bills].sort((a:any,b:any)=>a.sequence-b.sequence).slice(0,v.chargedMonths).map((b:any)=>b.id));
 const reductions=source.bills.map((bill:any)=>{const amount=v['reduction_'+bill.id],commitmentCreditAmount=v['credit_'+bill.id];if(!count(amount)||amount>bill.amount)throw Error('请显式核定每张账单减记金额，零元也须填写');if(!count(commitmentCreditAmount)||commitmentCreditAmount>amount||!eligible.has(bill.id)&&commitmentCreditAmount!==0)throw Error('请显式核定减免中计入最低付费承诺的金额；未计费月份应为零，不得高于本次减免');return {billId:bill.id,amount,commitmentCreditAmount};});
 return {sourceHash:source.sourceHash,chargedMonths:v.chargedMonths,compensationAmount:v.compensationAmount,basis:v.basis.trim(),evidenceFileIds:v.evidenceFileIds,...(source.reason==='LEGAL_TERMINATION'?{terminationId:v.terminationId}:{}),reductions};
}
