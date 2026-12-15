const service=require('../../services/index');
const {go,confirm}=require('../../utils/page');
const {selection,readList,readOptions,readRecord,line}=require('./model');

const clear={recentPause:null,flex:false,paymentReview:false,followup:null,current:null,pending:null,items:[],quote:null,chosen:null,date:'',time:'',days:3,
 outboundLocation:'',returnLocation:'',same:false,problem:'',message:'',error:'',ok:'',history:false,
 loading:false,busy:false,checking:false,failed:false,unknown:false};
const periods=Array.from({length:12},(_,i)=>(i+3)+' 天');
Page({
 data:{...clear,periods,loading:true},
 onLoad(options){this.orderId=options?.orderId;this.seq=0;},
 onShow(){this.visible=true;return this.reload();},
 stopExpiry(){
  if(this.expiry!=null)clearTimeout(this.expiry);
  this.expiry=null;
 },
 scheduleExpiry(state){
  const p=state.pending,seq=this.seq;
  if(!p?.held||p.booked)return;
  const delay=Date.parse(p.expiresAt)-Date.parse(state.checkedAt);
  this.expiry=setTimeout(()=>{
   if(!this.visible||seq!==this.seq||!this.current(seq))return;
   if(this.data.busy){this.setData({pending:{...p,held:false,note:'预留需重新核对，请刷新本单。'}});return;}
   return this.reload();
  },Math.min(2147483000,Math.max(100,delay+100)));
 },
 onHide(){
  this.stopExpiry();
  ++this.seq;this.visible=false;this.identity=null;this.command=null;this.state=null;
  this.setData({...clear,loading:true});
 },
 onUnload(){this.onHide();},
 current(seq=this.seq){
  if(!this.visible||this.seq!==seq||!this.identity)return false;
  if(service.blindBoxRequestOwner()===this.identity)return true;
  this.identity=null;this.command=null;this.state=null;++this.seq;
  this.setData({...clear,failed:true,signIn:!service.blindBoxRequestOwner(),message:'登录账户已变化，请重新读取。'});
  return false;
 },
 reload(){
  if(this.data.busy)return;
  return this.load('');
 },
 async load(ok){
  this.stopExpiry();
  const seq=++this.seq,owner=service.blindBoxRequestOwner();
  this.identity=owner;this.command=null;this.state=null;
  this.setData({...clear,loading:true,ok});
  if(!owner||!this.orderId){this.setData({loading:false,failed:true,message:owner?'请从用车订单进入。':'登录后可查看本单换车安排。',signIn:!owner});return;}
  try{
   const raw=await service.designationRequest(this.orderId);
   if(!this.current(seq))return;
   const state=readList(raw,this.orderId);
   this.state=state;
   this.scheduleExpiry(state);
   this.setData({...state,...(state.current?selection(state):{}),loading:false,signIn:false});
  }catch(e){
   if(this.visible&&this.seq===seq)this.setData({loading:false,failed:true,message:e.message||'读取失败，请重试。',signIn:!service.blindBoxRequestOwner()});
  }
 },
 review(){
  const p=this.data.pending;
  if(this.data.busy||!this.current()||!p?.held||p.booked||!p.offerId)return;
  go('/exchange/review/index?orderId='+this.orderId+'&designationId='+p.id+'&offerId='+p.offerId);
 },
 recovery(e){
  if(this.data.busy||!this.current())return;
  const {id,request}=e.currentTarget.dataset;
  const item=[this.data.pending,...this.data.items].find(r=>r?.id===request);
  if(id&&item?.progress?.returnId===id)
   go('/pages/blind-box-allocation/index?orderId='+encodeURIComponent(this.orderId)+'&allocationId='+encodeURIComponent(id)+'&returnOf='+encodeURIComponent(request));
 },
 handover(e){
  if(this.data.busy||!this.current())return;
  const {id,request}=e.currentTarget.dataset;
  const row=[this.data.pending,...this.data.items].find(r=>r?.id===request);
  if(row?.progress?.steps.some(s=>s.id===id))go('/pages/handover/index?id='+encodeURIComponent(id));
 },
 settlement(e){
  if(this.data.busy||!this.current())return;
  const r=[this.data.pending,...this.data.items].find(x=>x?.id===e.currentTarget.dataset.id);
  if(r?.settlement)go('/exchange/settlement/index?orderId='+this.orderId+'&designationId='+r.id);
 },
 signIn(){go('/pages/profile/index');},
 months(e){
  const row=e?.currentTarget?.dataset?.request;
  if(this.data.busy||!this.current()||!this.data.flex)return;
  if(row?!this.data.items.some(i=>i.id===row&&i.progress?.paused):!this.data.pending?.booked)return;
  go('/exchange/months/index?orderId='+encodeURIComponent(this.orderId));
 },
 history(){if(this.current())this.setData({history:!this.data.history});},
 change(e){
  if(!this.current()||!this.data.current||this.data.busy||this.data.unknown)return;
  const key=e.currentTarget.dataset.field;
  if(!['date','time','days'].includes(key))return;
  const {date,time,days}=this.data;
  ++this.seq;this.command=null;
  this.setData({quote:null,chosen:null,checking:false,error:'',ok:''});
  try{
   const value=key==='days'?Number(e.detail.value)+3:e.detail.value;
   this.setData(selection(this.state,{date,time,days,[key]:value}));
  }catch(err){this.setData({problem:err.message});}
 },
 async lookup(){
  const d=this.data;
  if(!this.current()||!d.current||d.problem||d.busy||d.checking||d.unknown)return;
  const seq=++this.seq,input={custodyId:d.current.custodyId,startsAt:d.startsAt,days:d.days};
  this.command=null;this.setData({checking:true,quote:null,chosen:null,error:'',ok:''});
  try{
   const response=await service.designationRequest(this.orderId,'options',input);
   if(this.current(seq))this.setData({quote:readOptions(response,this.orderId,input)});
  }catch(e){if(this.current(seq))this.setData({error:e.message||'暂时无法查询档期。'});}
  finally{if(this.current(seq))this.setData({checking:false});}
 },
 choose(e){
  if(!this.current()||this.data.busy||this.data.unknown)return;
  const chosen=this.data.quote?.items.find(v=>v.modelId===e.currentTarget.dataset.id);
  if(chosen){this.command=null;this.setData({chosen,error:''});}
 },
 location(e){
  const field=e.currentTarget.dataset.field;
  if(!this.current()||!['outboundLocation','returnLocation'].includes(field)||this.data.busy||this.data.unknown)return;
  this.command=null;this.setData({[field]:e.detail.value,error:''});
 },
 samePlace(){
  if(!this.current()||this.data.busy||this.data.unknown)return;
  this.command=null;this.setData({same:!this.data.same,error:''});
 },
 async send(){
  const d=this.data,seq=this.seq;
  if(!this.current()||d.busy||!d.current||!d.chosen||!d.quote||d.problem||d.pending)return;
  const out=d.outboundLocation.trim(),back=d.same?out:d.returnLocation.trim();
  if(!line(out,160)||!line(back,160)){this.setData({error:'请填写换出和归还地点。'});return;}
  const {modelId,availabilityHash}=d.chosen;
  this.setData({busy:true,error:'',ok:''});
  try{
   if(!this.command){
    if(!await confirm('提交指定换车申请？',d.chosen.label+' · '+d.days+' 天，预计 ¥'+d.quote.subtotal+'，运输费另计。提交后等待确认，暂不锁车或付款。')||!this.current(seq))return;
    this.command={custodyId:d.current.custodyId,startsAt:d.startsAt,days:d.days,modelId,availabilityHash,
     outboundLocation:out,returnLocation:back,idempotencyKey:'designation-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2)};
   }
   const raw=await service.designationRequest(this.orderId,'submit',this.command);
   if(!this.current(seq))return;
   const pending=readRecord(raw,this.orderId);
   if(pending.held||pending.status!=='REQUESTED')return await this.load('已更新本单换车安排。');
   if(raw.modelId!==modelId||raw.custodyId!==d.current.custodyId||raw.startsAt!==d.startsAt||raw.days!==d.days||
     raw.outboundLocation!==out||raw.returnLocation!==back)throw Error('申请结果待核对');
   this.command=null;
   this.setData({...clear,pending,items:d.items,ok:'已提交申请，等待平台确认。'});
  }catch(e){
   if(!this.current(seq))return;
   if(e.statusCode>=400&&e.statusCode<500&&![408,429].includes(e.statusCode)){
    this.command=null;this.setData({unknown:false,quote:null,chosen:null,error:e.message||'未提交，请重新查询。'});
   }else this.setData({unknown:true,error:'尚未确认是否提交成功，可原样重试或刷新本单。'});
  }finally{if(this.current(seq))this.setData({busy:false});}
 },
 async cancel(){
  const seq=this.seq,pending=this.data.pending;
  if(!this.current()||this.data.busy||!pending||pending.booked)return;
  this.setData({busy:true,error:'',ok:''});
  try{
   if(!await confirm('撤回换车申请？','平台确认前撤回不收费。')||!this.current(seq))return;
   const row=await service.designationRequest(this.orderId,'cancel',{id:pending.id,revision:pending.revision});
   if(!this.current(seq))return;
   if(row?.id!==pending.id||row?.orderId!==this.orderId||row?.status!=='CANCELLED')throw Error('撤回结果待核对，请刷新。');
   await this.load('已撤回，未收取费用。');
  }catch(e){if(this.current(seq))this.setData({error:e.message||'请刷新核对申请状态。'});}
  finally{if(this.current(seq))this.setData({busy:false});}
 },
});
