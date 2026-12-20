module.exports=({loadSession,sameLoadSession})=>{
const today=()=>new Date(Date.now()+28800000).toISOString().slice(0,10);
function stamp(value,seconds=false) {
  if(!value||!Number.isFinite(Date.parse(value)))return '';
  return new Date(Date.parse(value)+28800000).toISOString().slice(0,seconds?19:16).replace('T',' ');
}
function yuan(n) {
  return '¥'+Math.floor(n/100).toString().replace(/\B(?=(\d{3})+(?!\d))/g,',')+'.'+String(n%100).padStart(2,'0');
}
function fees({monthlyFen,depositFen,totalFen}) {
  return {monthly:yuan(monthlyFen),deposit:yuan(depositFen),total:yuan(totalFen)};
}
function vehicle(v){
  return {...v,title:v.brand+' '+v.model,odometer:Number.isSafeInteger(v.mileageKm)?v.mileageKm.toLocaleString('en-US')+' 公里':'待核实'};
}
function fresh(page,seq){
  if(page._gone||page._seq!==seq)return false;
  if(!sameLoadSession(page._session,loadSession())){page.reset();return false;}
  return true;
}
function validError(page,error) {
  if(error?.statusCode===401||['AUTH_REQUIRED','SESSION_EXPIRED','UNAUTHORIZED','SESSION_CHANGED'].includes(error?.code)){
    page.reset();return false;
  }
  return true;
}
return {today,stamp,fees,yuan,vehicle,fresh,validError};
};
