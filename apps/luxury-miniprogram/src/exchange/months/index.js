const service=require('../../services/index');
const {go,confirm}=require('../../utils/page');
const {maturityView,calendar,markRead,nextMonth,checkedBill,pauseView,resumeView,selectPause}=require('./model');
const empty={sheet:null,sheetError:'',asking:false,objection:'',hasNote:false,sheetExpanded:false,openNotice:'',marking:'',noticeError:'',resume:null,resumeError:'',resumeInvalid:false,placeMissing:false,place:'',pause:null,pauseError:'',pauseInvalid:false,advance:null,busy:false,advanceError:'',view:null,openMonth:0,error:'',login:false};
Page({
 data:{...empty,loading:true},
 onLoad(query){this.orderId=query?.orderId;this.focusPause=query?.mode==='pause';this.serial=0;},
 onShow(){this.visible=true;return this.reload();},
 onHide(){this.proposal=null;this.resumeIntent=null;this.pauseIntent=null;this.intent=null;this.visible=false;this.serial++;this.owner=null;this.setData({...empty,loading:true});},
 onUnload(){this.proposal=null;this.visible=false;this.serial++;this.owner=null;},
 current(){
  if(this.owner&&this.owner===service.blindBoxRequestOwner())return true;
  this.owner=null;
  this.setData({...empty,loading:false,login:!service.blindBoxRequestOwner(),error:'登录账户已变化，请重新读取。'});
  return false;
 },
 async reload(){
  if(!this.visible)return;
  const seq=++this.serial,owner=service.blindBoxRequestOwner();
  this.proposal=null;this.resumeIntent=null;this.pauseIntent=null;this.intent=null;this.owner=owner;
  if(!owner){this.setData({...empty,loading:false,login:true,error:'登录后可查看本单用车记录。'});return;}
  if(!this.orderId){this.setData({...empty,loading:false,error:'请从抽卡与轮换进入本单。'});return;}
  this.setData({...empty,loading:true});
  const active=()=>this.visible&&seq===this.serial&&this.current();
  try{
   const response=await service.getDrawServiceMonths(this.orderId);
   if(!active())return;
   const view=calendar(response);
   this.setData({view,loading:false,openMonth:view.focus,openNotice:view.historyOnly?'':view.reminders?.find(row=>!row.read)?.id||''});
   await Promise.all([view.flex&&['EXPIRED','USED','TERMINATED','PAUSED','RETURNED'].includes(view.state)?this.loadSheet(response,active):null,
    view.needsAdvance?this.loadAdvance(view,active):null,
    view.flex&&['ACTIVE','PAUSED','RETURNED'].includes(view.state)?this.loadPause(active):null,
    view.flex&&view.state==='PAUSED'?this.loadResume(active):null]);
  }catch(e){
   if(!active())return;
   this.setData({...empty,loading:false,error:e?.statusCode===404?'未找到这笔用车记录，请返回订单核对。':'暂时无法核对用车记录，请重新读取或联系运营。'});
  }
 },
 async loadSheet(row,active){
  try{
   const response=await service.drawMaturity(this.orderId);
   if(!active())return;
   const sheet=maturityView(row,response);
   if(sheet.state==='WAITING'&&['PAUSED','RETURNED'].includes(row.balance.state))return;
   this.proposal=sheet.accept?{revision:response.revision,sourceHash:response.sourceHash,row}:null;
   this.setData({sheet,sheetExpanded:sheet.accept});
  }catch(e){
   if(active())this.setData({sheetError:'结算依据暂时无法核对，请重新读取。'});
  }
 },
 showMaturityBill(){
  if(!this.visible||this.data.busy||!this.current())return;
  const s=this.data.sheet;
  if(!s?.posted||!s.hasDue||!s.billId)return;
  go('/pages/record/index?type=bills&id='+encodeURIComponent(s.billId));
 },
 toggleSheet(){if(!this.data.busy&&this.current()&&this.data.sheet?.ready)this.setData({sheetExpanded:!this.data.sheetExpanded});},
 toggleObjection(){if(!this.data.busy&&this.current()&&this.data.sheet?.accept)this.setData({asking:!this.data.asking});},
 inputObjection(e){
  if(!this.current()||this.data.busy||!this.data.sheet?.accept)return;
  const objection=e.detail.value;
  this.setData({objection,hasNote:!!objection.trim()});
 },
 objectSheet(){return this.replySheet('OBJECT');},
 acceptSheet(){return this.replySheet(this.data.sheet?.exit?'ACCEPT_EXIT':'ACCEPT');},
 async replySheet(action){
  const s=this.data.sheet,p=this.proposal;
  if(!this.visible||this.data.busy||!s?.accept||!p||!this.current())return;
  const accept=action==='ACCEPT'||action==='ACCEPT_EXIT',note=this.data.objection.trim(),seq=this.serial;
  if(accept&&this.data.asking||!accept&&(!note||note.length>800))return;
  const active=()=>this.visible&&seq===this.serial&&this.current();
  this.setData({busy:true,sheetError:''});
  try{
   const title=accept?(s.exit?'确认解除整笔订阅？':'确认本单结算明细？'):'提交异议？';
   const body=accept&&s.exit?'剩余 '+s.ended+' 将终止，不能再恢复。解除补偿 '+s.charge+(s.lastMonth?'，应退订阅费 '+s.rentRefund+'，末月额度 '+s.lastMonth.allowance+' 公里，超出部分另计':'')+'，应退保证金 '+s.refund+'。本次不会自动收付款。':accept?'应补订阅费 '+s.charge+'，其中保证金冲抵 '+s.use+'。'+
    (s.hasDue?'还需补交 '+s.due:'拟退保证金 '+s.refund)+'。本次不会付款。':'运营将按你的说明重新核对，当前明细暂停确认。';
   if(!await confirm(title,body)||!active())return;
   const result=await service.drawMaturity(this.orderId,{action,revision:p.revision,sourceHash:p.sourceHash,
    idempotencyKey:'dm-'+p.sourceHash.slice(0,40)+'-'+action,...(accept?{confirmed:true}:{note})});
   if(!active())return;
   const next=maturityView(p.row,result);
   if(result.revision!==p.revision+1||next.state!==(accept?'ACCEPTED':'OBJECTED')||
     JSON.stringify(next.detail)!==JSON.stringify(s.detail)||JSON.stringify(next.lastMonth)!==JSON.stringify(s.lastMonth)||s.note!==next.note||!accept&&next.customerNote!==note)throw Error('changed');
   this.proposal=null;
   if(accept&&s.exit)return this.reload();
   this.setData({sheet:next,asking:false,objection:'',hasNote:false,sheetExpanded:false});
  }catch(e){
   if(!active())return;
   this.proposal=null;
   this.setData({sheet:null,sheetError:'未能核实处理结果，请重新读取最新明细后核对。'});
  }finally{if(active())this.setData({busy:false});}
 },
 toggleReminder(event){
  if(!this.visible||this.data.marking||!this.current())return;
  const id=event.currentTarget.dataset.id;
  if(!this.data.view?.reminders?.some(row=>row.id===id))return;
  this.setData({openNotice:this.data.openNotice===id?'':id,noticeError:''});
 },
 async markReminder(event){
  if(!this.visible||this.data.marking||this.data.busy||!this.current())return;
  const id=event.currentTarget.dataset.id,seq=this.serial;
  if(!this.data.view?.reminders?.some(row=>row.id===id&&!row.read))return;
  const active=()=>this.visible&&seq===this.serial&&this.current();
  this.setData({marking:id,noticeError:''});
  try{
   const at=await service.readDrawExpiry(id,this.orderId);
   if(active())this.setData({view:markRead(this.data.view,id,at)});
  }catch{
   if(active())this.setData({noticeError:'已读状态暂时无法核对，请稍后重试。'});
  }finally{if(active())this.setData({marking:''});}
 },
 async loadResume(active){
  try{
   const raw=await service.drawResume(this.orderId);
   if(!active())return;
   const resume=resumeView(raw,this.data.view);
   this.resumeIntent=raw;
   this.setData({resume});
  }catch(e){
   if(active())this.setData({resumeError:'恢复预约暂时无法核对，请更新用车记录。'});
  }
 },
 pickResume(event){
  const d=this.data.resume;
  if(!this.visible||this.data.busy||!d?.request||!this.current())return;
  const name=event.currentTarget.dataset.field,value=event.detail?.value;
  if(name==='location'){
   this.setData({place:String(value||'').slice(0,120),placeMissing:false});
   return;
  }
  try{
   const resume=name==='scarce'&&d.canSwitch?resumeView(this.resumeIntent,this.data.view,!d.scarce):
    selectPause(d,name,value);
   this.setData({resume,resumeInvalid:false,resumeError:''});
  }catch(e){
   this.setData({resumeInvalid:true,resumeError:'请选择可预约的交车时间。'});
  }
 },
 async changeResume(event){
  if(!this.visible||this.data.busy||!this.current()||!this.resumeIntent||!this.data.resume)return;
  const d=this.data.resume,info=this.resumeIntent,action=event.currentTarget?.dataset?.action,request=action==='REQUEST';
  if(request?(!d.request||this.data.resumeInvalid):(action!=='WITHDRAW'||!d.withdraw))return;
  const location=this.data.place.trim(),seq=this.serial;
  if(request&&!location){this.setData({placeMissing:true});return;}
  const active=()=>this.visible&&seq===this.serial&&this.current();
  this.setData({busy:true,resumeError:''});
  try{
   if(!await confirm(request?'申请恢复用车？':'撤回恢复预约？',request?
    '希望在 '+d.scheduled+'（北京时间）于'+location+'接车。平台核实车源后可免费首抽，实际交付后继续计时。':
    '本次申请将撤回，订阅仍处于暂停中，有效期不变。')||!active())return;
   const command={action,revision:info.revision,sourceHash:info.sourceHash,
    idempotencyKey:'dr-'+info.sourceHash.slice(0,30)+'-'+(request?d.selectedAt:'withdraw')};
   if(request)Object.assign(command,{plannedAt:d.selectedAt,location,scarce:d.scarce});
   const result=await service.drawResume(this.orderId,command);
   if(!active())return;
   if(result.revision!==info.revision+1||(request?result.state!=='REQUESTED':result.state==='REQUESTED'))throw Error();
   const resume=resumeView(result,this.data.view);
   this.resumeIntent=result;
   this.setData({resume,place:'',placeMissing:false,resumeInvalid:false});
  }catch(e){
   if(active()){
    this.resumeIntent=null;
    this.setData({resume:null,resumeError:'请先更新用车记录，核对最新预约及剩余时长。'});
   }
  }finally{if(active())this.setData({busy:false});}
 },
 openResume(){
  const d=this.data.resume;
  if(!this.visible||this.data.busy||!this.current()||d?.state!=='APPROVED'||d.closed||!d.allocationId)return;
  go('/pages/blind-box-allocation/index?orderId='+encodeURIComponent(this.orderId)+'&allocationId='+encodeURIComponent(d.allocationId)+'&resume=1');
 },
 async loadPause(active){
  try{
   const response=await service.drawPause(this.orderId);
   if(!active())return;
   const pause=pauseView(response);
   this.pauseIntent=response;
   this.setData({pause});
   if(this.focusPause&&typeof wx!=='undefined'&&typeof wx.pageScrollTo==='function'){
    this.focusPause=false;
    wx.nextTick(()=>{if(active())wx.pageScrollTo({selector:'#plan-pause',duration:240,offsetTop:-12});});
   }
  }catch(e){
   if(active())this.setData({pause:null,pauseError:'暂停安排暂时无法核对，请更新用车记录。'});
  }
 },
 pickPause(event){
  const current=this.data.pause;
  if(!this.visible||this.data.busy||!this.current()||!current?.request)return;
  try{
   const pause=selectPause(current,event.currentTarget.dataset.field,event.detail?.value);
   this.setData({pause,pauseError:'',pauseInvalid:false});
  }catch(e){
   this.setData({pauseError:'请选择可预约时段内的交还时间。',pauseInvalid:true});
  }
 },
 async changePause(event){
  if(!this.visible||this.data.busy||!this.current()||!this.pauseIntent||!this.data.pause)return;
  const intent=this.pauseIntent,pause=this.data.pause,seq=this.serial,action=event.currentTarget?.dataset?.action;
  const request=action==='REQUEST';
  if(request?(!pause.request||this.data.pauseInvalid):(action!=='WITHDRAW'||!pause.withdraw))return;
  const active=()=>this.visible&&seq===this.serial&&this.current();
  this.setData({busy:true,pauseError:''});
  try{
   if(!await confirm(request?'预约暂停用车？':'撤回暂停申请？',request?
     '计划于 '+pause.scheduled+'（北京时间）交还。平台同意并实际收车后才暂停，至少暂停 7 天。本次免费。':
     '撤回后将继续累计实际用车时间，请按原有安排用车。')||!active())return;
   const command={action,sourceHash:intent.sourceHash,revision:intent.revision,
    idempotencyKey:'dp-'+intent.sourceHash.slice(0,28)+'-'+(request?pause.selectedAt:'withdraw')};
   if(request)command.plannedAt=pause.selectedAt;
   const result=await service.drawPause(this.orderId,command);
   if(!active())return;
   if(result.revision!==intent.revision+1||result.state!==(request?'REQUESTED':'WITHDRAWN'))throw Error();
   this.pauseIntent=result;
   this.setData({pause:pauseView(result),pauseInvalid:false});
  }catch(e){
   if(active()){
    this.pauseIntent=null;
    this.setData({pause:null,pauseError:'请更新用车记录，核对暂停状态后再操作。'});
   }
  }finally{if(active())this.setData({busy:false});}
 },
 async loadAdvance(view,active){
  try{
   const raw=await service.drawAdvance(this.orderId);
   if(!active())return;
   const advance=nextMonth(view,raw);
   this.intent=raw;
   this.setData({advance});
  }catch(e){
   if(active())this.setData({advance:null,advanceError:'续月安排暂时无法核对，请重新读取。'});
  }
 },
 async renew(){
  if(!this.visible||this.data.busy||!this.current()||!this.data.advance?.enabled||!this.intent)return;
  const seq=this.serial,info=this.intent,action=this.data.advance;
  const active=()=>this.visible&&seq===this.serial&&this.current();
  this.setData({busy:true,advanceError:''});
  try{
   if(!action.due){
    go('/pages/record/index?type=bills&id='+encodeURIComponent(info.billId));
    return;
   }
   if(!await confirm('确认续用第 '+action.sequence+' 个月？','本次订阅费 '+action.price+'，含 30 天。确认后可在账单页核对并付款。')||!active())return;
   const command={sourceHash:info.sourceHash,sequence:info.sequence,idempotencyKey:'draw-month-'+info.sourceHash.slice(0,32)};
   const answer=await service.drawAdvance(this.orderId,command);
   if(!active())return;
   const id=checkedBill(info,answer);
   this.intent=null;
   go('/pages/record/index?type=bills&id='+encodeURIComponent(id));
  }catch(e){
   if(active()){
    this.intent=null;
    this.setData({advance:null,advanceError:'请重新读取本月账单状态，确认后再继续。'});
   }
  }finally{if(active())this.setData({busy:false});}
 },
 toggleMonth(event){
  const n=Number(event?.currentTarget?.dataset?.month);
  if(this.visible&&this.current()&&this.data.view?.months.some(m=>m.month===n)){
   this.setData({openMonth:this.data.openMonth===n?0:n});
  }
 },
 backToUse(){go('/pages/use/index');},
 signIn(){go('/pages/profile/index');}
});
