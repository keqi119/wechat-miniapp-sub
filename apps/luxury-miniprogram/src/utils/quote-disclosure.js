const insurance=[
 ['insuranceDetails','保险说明'],
 ['insuranceReference','保险材料索引'],
 ['explanationReference','条款说明记录'],
];
const commercial=[
 ['platformContact','平台联系方式'],
 ['collectionChannel','收款渠道'],
 ['refundPayer','退款付款方'],
 ...insurance,
];
// The disclosure belongs to this exact quote. Reading it never records a receipt.
function quoteDisclosure(source,required,main=false){
 if(source==null&&!required)return null;
 const rows=(main?commercial:insurance).map(([key,label])=>{
  const value=typeof source?.[key]==='string'?source[key].trim():'';
  return {key,label,value};
 });
 const missing=rows.filter(row=>!row.value).map(row=>row.label);
 return {rows,complete:!missing.length,blocker:missing.length?'本版披露缺少'+missing.join('、')+'，请联系平台补齐并重新报价。':''};
}
function publicTerms(disclosure){
 const terms={};
 for(const row of disclosure.rows)terms[row.key]=row.value;
 return terms;
}
function requiresMainCarDisclosure(edition){
 return edition==='R4'||edition==='R7'||edition==='R8';
}
module.exports={quoteDisclosure,publicTerms,requiresMainCarDisclosure};
