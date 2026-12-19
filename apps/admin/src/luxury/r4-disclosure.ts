export function requiresMainCarDisclosure(edition:unknown){
 return edition==='R4'||edition==='R7'||edition==='R8';
}
export const r4InsuranceFields=[
 {key:'insuranceDetails',label:'实际保险保障与限制'},
 {key:'insuranceReference',label:'保险披露材料编号'},
 {key:'explanationReference',label:'重点条款说明及接收记录编号'},
] as const;
export const r4PlanFields=[
 {key:'platformContact',label:'平台联系人及联系渠道'},
 {key:'collectionChannel',label:'约定收款渠道'},
 {key:'refundPayer',label:'约定退款主体'},
 ...r4InsuranceFields,
] as const;
export function readR4Disclosure(values:Record<string,unknown>,main=false){
 return Object.fromEntries((main?r4PlanFields:r4InsuranceFields).map(({key,label})=>{
  const raw=values[key],value=typeof raw==='string'?raw.trim():'';
  if(!value||value.length>500)throw Error(label+'请填写 1 至 500 字');
  if(/[【】{}\u0000-\u0008]|_{3,}/.test(value))throw Error(label+'请使用真实资料，移除模板占位符');
  return [key,value];
 }));
}
export function savedR4Text(value:unknown){
 return typeof value==='string'?value.trim():'';
}
