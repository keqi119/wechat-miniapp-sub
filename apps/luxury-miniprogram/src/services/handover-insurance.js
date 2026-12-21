// Each check belongs to one customer, one handover manifest and one set of policies.
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const stamp=h=>[h.customerId,h.orderId,h.id,h.revision,h.manifestHash,h.onlineRecord.insurance.hash].join('/');
function beijing(instant){
 const t=Date.parse(instant);
 return Number.isFinite(t)?new Date(t+28800000).toISOString().slice(0,19).replace('T',' '):'';
}
function state(h,previous){
 const data=h?.onlineRecord?.insurance;
 if(data==null)return null;
 const ref=stamp(h),unchanged=previous?.ref===ref;
 const seen=new Set(unchanged?previous.seen:[]),keys=new Set();
 const blocked={ref,seen:[],received:false,blocked:true};
 if(h.confirmationMode!=='ONLINE_RECORD'||!h.orderId||!digest(data.hash)||!digest(h.manifestHash)||
   !beijing(h.actualAt)||Date.parse(h.actualAt)!==Date.parse(data.actualAt)||!Array.isArray(data.policies)||!data.policies.length)return blocked;
 const policies=[];
 for(const p of data.policies){
  if(!p?.insurer||!p.number||!Array.isArray(p.kinds)||!p.kinds.length||!beijing(p.startAt)||!beijing(p.endAt)||
    !Array.isArray(p.files)||!p.files.length||!Array.isArray(p.items))return blocked;
  const files=[];
  for(const f of p.files){
   if(!digest(f?.key)||keys.has(f.key)||!['application/pdf','image/jpeg','image/png'].includes(f.mimeType))return blocked;
   keys.add(f.key);
   files.push({key:f.key,label:(f.mimeType==='application/pdf'?'保单 PDF':'保单图片')+(p.files.length>1?' '+(files.length+1):''),opened:seen.has(f.key)});
  }
  policies.push({key:files[0].key,kinds:p.kinds.join('、'),insurer:p.insurer,number:p.number,version:p.version,
   start:beijing(p.startAt),end:beijing(p.endAt),terms:p.terms,files,
   items:p.items.map(item=>({label:item.label,terms:item.terms,deductible:item.deductible,
    limit:Number.isSafeInteger(item.amount)?'¥'+(item.amount/100).toFixed(2):''}))});
 }
 const receipt=h.onlineConfirmation;
 const confirmed=receipt?.insuranceReceived===true&&receipt.insuranceHash===data.hash?beijing(receipt.confirmedAt):'';
 const opened=[...keys].filter(k=>seen.has(k));
 return {ref,policies,total:keys.size,count:opened.length,seen:opened,confirmed,vin:data.vinTail,changed:data.changed===true,
  archived:['SUPERSEDED','OBJECTION_SUBMITTED'].includes(h.status),
  received:h.status==='PUBLISHED'&&unchanged&&previous.received===true&&opened.length===keys.size};
}
function methods(services,toastError){
 return {
  async openPolicy(e){
   const {handover:h,insurance:i,loading,busy,error}=this.data,key=e.currentTarget.dataset.key;
   if(!h||!i||i.blocked||i.archived||loading||busy||error||this._openingPolicy)return;
   const file=h.onlineRecord.insurance.policies.flatMap(p=>p.files).find(f=>f.key===key);
   if(!file||i.ref!==stamp(h))return;
   this._openingPolicy=true;
   try{
    await services.openHandoverPolicy(h,file);
    if(this._disposed||this.disposed||this.data.insurance?.ref!==i.ref||this.data.error)return;
    const next=state(this.data.handover,{...this.data.insurance,seen:[...i.seen,key]});
    this.setData({insurance:next});
   }catch(err){
    if(this.data.insurance?.ref===i.ref&&!this.disposed&&!this._disposed){
     if(err.statusCode===409)await this.reload();
     toastError(err);
    }
   }finally{this._openingPolicy=false;}
  },
  receivePolicies(e){
   const {insurance:i,loading,error,busy,submitted,canRespond,decision}=this.data;
   if(!i||loading||error||busy||submitted||!canRespond||decision!=='confirm'||i.blocked)return;
   const received=i.count===i.total&&e.detail.value.includes('received');
   this.setData({insurance:{...i,received},accepted:false});
  }
 };
}
function binding(data){
 return data.decision==='confirm'&&data.insurance?.received&&data.insurance.ref===stamp(data.handover)?
  {insuranceHash:data.handover.onlineRecord.insurance.hash,insuranceReceived:true}:{};
}
module.exports={state,methods,binding};
