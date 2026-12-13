const {create}=require('./api');
const {confirm,go}=require('../../utils/page');
const api=create(require('../../config'),wx);
const clear={row:null,loading:false,busy:false,problem:'',notice:'',login:false,showHistory:false,choices:[],note:'',editor:'',retry:false};
Page({
 data:{...clear,loading:true},
 onLoad(o){this.scope={orderId:o?.orderId,designationId:o?.designationId};this.seq=0;},
 onShow(){this.visible=true;return this.reload();},
 onHide(){
  ++this.seq;this.visible=false;this.identity=null;this.rows=[];this.token=null;
  this.setData({...clear,loading:true});
 },
 onUnload(){this.onHide();},
 fresh(n){
  if(!this.visible||n!==this.seq)return false;
  if(this.identity&&this.identity===api.owner())return true;
  ++this.seq;this.rows=[];this.token=null;
  this.setData({...clear,problem:'登录状态已变化，请重新读取。',login:!api.owner()});return false;
 },
 async reload(notice=''){
  if(this.data.busy)return;
  const n=++this.seq;
  this.identity=api.owner();this.token=null;this.rows=[];
  this.setData({...clear,loading:true,notice:typeof notice==='string'?notice:''});
  if(!this.identity){this.setData({loading:false,login:true,problem:'请登录后查看本次结算。'});return;}
  try{
   const list=await api.load(this.scope);
   if(!this.fresh(n))return;
   this.rows=list;
   const row=list.find(r=>r.paymentId===this.selected)||list[0];
   this.selected=row.paymentId;
   this.setData({row,loading:false,choices:list.map((r,i)=>({id:r.paymentId,label:'收款 '+(i+1)+' · '+r.stageText}))});
  }catch(e){if(this.fresh(n))this.setData({problem:e.message||'读取失败，请重试。',loading:false});}
 },
 choose(e){
  if(this.data.busy||!this.fresh(this.seq))return;
  const row=this.rows.find(r=>r.paymentId===e.currentTarget.dataset.id);
  if(!row||this.selected===row.paymentId)return;
  this.selected=row.paymentId;this.token=null;
  this.setData({...clear,row,choices:this.data.choices});
 },
 login(){go('/pages/profile/index');},
 history(){if(this.fresh(this.seq))this.setData({showHistory:!this.data.showHistory});},
 edit(e){
  if(this.data.busy||!this.fresh(this.seq))return;
  const editor=e.currentTarget.dataset.kind||'';
  this.token=null;this.setData({editor,note:'',retry:false,problem:'',notice:''});
 },
 type(e){if(!this.data.busy&&!this.data.retry&&this.fresh(this.seq))this.setData({note:e.detail.value});},
 async send(){
  const {row,editor,note,busy}=this.data,n=this.seq;
  if(busy||!this.fresh(n)||!row||!editor)return;
  if(!note.trim()){this.setData({problem:editor==='request'?'请填写取消原因。':'请填写你的意见。'});return;}
  this.setData({busy:true,problem:''});
  try{
   if(!this.token){
    if(editor==='request'&&!await confirm('申请取消本次预约？','此次只申请取消指定换车。平台核实后释放车辆，订阅继续。'))return;
    if(!this.fresh(n))return;
    this.token='b07-'+Date.now()+'-'+Math.random().toString(36).slice(2);
   }
   await api.send(this.scope,row,editor,note,this.token,this.identity);
   if(!this.fresh(n))return;
   this.setData({busy:false});
   return this.reload(editor==='request'?'已提交取消申请，等待平台核实交车情况。':'意见已记录，可在办理记录中查看。');
  }catch(e){
   if(!this.fresh(n))return;
   const retry=!e.statusCode||e.statusCode>=500;
   if(!retry)this.token=null;
   this.setData({problem:e.message||'提交结果待核对，请刷新。',retry});
  }finally{if(this.fresh(n))this.setData({busy:false});}
 },
 lateBill(){
  const id=this.data.row?.late?.billId;
  if(id&&!this.data.busy&&this.fresh(this.seq))go('/pages/record/index?type=bills&id='+encodeURIComponent(id));
 },
 points(){
  if(!this.data.busy&&this.fresh(this.seq)&&this.data.row?.performance)go('/pages/points/index');
 },
 handover(e){
  if(this.data.busy||!this.fresh(this.seq))return;
  const id=e.currentTarget.dataset.id,p=this.data.row?.performance;
  if(id&&p&&(id===p.deliveryId||id===p.returnId))go('/pages/handover/index?id='+encodeURIComponent(id));
 },
 async open(e){
  const n=this.seq;
  if(!this.fresh(n)||this.data.busy)return;
  this.setData({busy:true,problem:''});
  try{await api.open(this.scope,this.data.row,e.currentTarget.dataset.id,this.identity);}
  catch(e){if(this.fresh(n))this.setData({problem:e.message||'暂时无法打开。'});}
  finally{if(this.fresh(n))this.setData({busy:false});}
 }
});
