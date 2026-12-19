// Keep the electric client's source unchanged. Fail the build if a shared label
// has moved or now owns a draw code so that neither side silently overrides it.
const labels={
 BLIND_BOX_TERMINATION:'提前解除补偿',BLIND_BOX_MINIMUM:'最低承诺补差',
 BLIND_BOX_RETENTION_RENT:'原车留用租金',BLIND_BOX_ROTATION_OVERDUE:'轮换超期费',
 BLIND_BOX_DESIGNATION_PREPAY:'指定换车预付',BLIND_BOX_DESIGNATION_LATE:'指定车迟还附加费',
};
function patchDrawBills(source){
 const anchor="EXTRA_FEE:'附加费用'";
 if(source.split(anchor).length!==2||Object.keys(labels).some(k=>source.includes(k)))throw Error('Shared bill labels changed');
 return source.replace(anchor,JSON.stringify(labels).slice(1,-1)+','+anchor);
}
module.exports={patchDrawBills};
