const {duration}=require('../../../services/subscriptions');
const service=require('../../../services/index');
const {go,loadSession,sameLoadSession,confirm}=require('../../../utils/page');
const disclosure=require('../../../services/luxury-notice');
const {fees,yuan,stamp,vehicle,fresh,validError}=require('../common')({loadSession,sameLoadSession});
const initial={order:null,items:[],note:'',login:false,error:'',feedback:'',busy:false,checkingOrder:false,loading:true,more:false,creditTitle:''};
function balance(usage){
  if(!usage)return null;
  const {remainingMs,prepaidRemainingMs,validUntil,nextDueAt,asOf}=usage;
  const until=stamp(validUntil,true),due=stamp(nextDueAt,true),at=stamp(asOf,true);
  if(![remainingMs,prepaidRemainingMs].every(n=>Number.isSafeInteger(n)&&n>=0)||
      prepaidRemainingMs>remainingMs||!at||!until||nextDueAt!=null&&!due)return null;
  return {remaining:duration(remainingMs),prepaid:duration(prepaidRemainingMs),until,due,at};
}
function sceneAccess(r){
  if(!r?.id||r.id!==r.orderId||!stamp(r.activeSince)||!['ACTIVE','PAUSED','SETTLING','COMPLETED'].includes(r.phase))return '';
  return r.phase==='ACTIVE'&&(!r.usage||r.usage.status==='ACTIVE'&&!r.usage.requestedReturnDate)?'BOOK':'HISTORY';
}
function refundView(row){
 const p=row.refundProgress;
 if(!p||!['SETTLING','COMPLETED'].includes(row.phase))return null;
 const {rent,deposit,remainingFen,depositAppliedFen}=p;
 if(!row.id||row.id!==row.orderId||p.orderId!==row.id||
   !['MATURITY','VOLUNTARY_TERMINATION','PROVIDER_TERMINATION','CUSTOMER_BREACH'].includes(p.kind)||
   ![rent?.dueFen,rent?.refundedFen,deposit?.dueFen,deposit?.refundedFen,depositAppliedFen,remainingFen]
    .every(n=>Number.isSafeInteger(n)&&n>=0)||rent.refundedFen>rent.dueFen||deposit.refundedFen>deposit.dueFen)return null;
 const total=rent.dueFen+deposit.dueFen,returned=rent.refundedFen+deposit.refundedFen;
 if(!Number.isSafeInteger(total)||total-returned!==remainingFen||row.phase==='COMPLETED'&&remainingFen>0)return null;
 const state=!total?'NO_REFUND':!remainingFen?'REFUNDED':returned?'PARTIAL':'PENDING';
 if(state!==p.state)return null;
 const label={NO_REFUND:'本次无退款',PENDING:'退款待核实',PARTIAL:'部分已退',REFUNDED:'退款已核实'}[state];
 return {label,rentDue:yuan(rent.dueFen),rentReturned:yuan(rent.refundedFen),
  depositDue:yuan(deposit.dueFen),depositReturned:yuan(deposit.refundedFen),
  applied:yuan(depositAppliedFen),remaining:yuan(remainingFen)};
}
function view(r){
  const refund=refundView(r),refundIssue=!!r.refundProgress&&!refund&&['SETTLING','COMPLETED'].includes(r.phase);
  const review=['PENDING_REVIEW','NEEDS_INFO'].includes(r.phase);
  const signing=r.phase==='PENDING_SIGNATURE',reserved=review||signing;
  const canSign=signing&&r.signingReady===true&&(!r.signingStep||['CUSTOMER','RESUME'].includes(r.signingStep));
  const canCancel=review||signing&&(r.canCancel===true||(!r.signingStep&&r.canCancel===undefined));
  const d=r.delivery;
  const canConfirmHandover=r.phase==='CONFIRM_HANDOVER'&&!!d?.handoverId&&
    (!d.status||d.status==='PUBLISHED'&&Number.isSafeInteger(d.revision)&&d.revision>0);
  const subscription=['ACTIVE','PAUSED'].includes(r.phase);
  const settlement=['PAUSED','SETTLING'].includes(r.phase)&&['CUSTOMER','PLATFORM','REVIEW','DISPUTED'].includes(r.settlementStep);
  const focusSettlement=settlement||!!r.refundProgress&&['SETTLING','COMPLETED'].includes(r.phase);
  const accountLabel=focusSettlement?'查看本单结算明细':subscription?'本单用车与账单':'账单与履约记录';
  return {...r,refund,refundIssue,accountLabel,focusSettlement,next:refundIssue?'请重新核对本单结算记录':r.next,sceneAction:sceneAccess(r),balance:balance(r.usage),review,reserved,canSign,canCancel,canConfirmHandover,fee:fees(r.fees),vehicle:vehicle(r.vehicle),
    deadline:reserved?stamp(r.expiresAt):'',created:stamp(r.createdAt),deliveryTime:stamp(d?.actualAt,true),
    customerConfirmationTime:stamp(d?.customerConfirmedAt,true),activationTime:d?.resumed?'':stamp(r.confirmedAt,true),
    start:stamp(r.activeSince,true),subscription,
    terminal:!refundIssue&&['CANCELLED','EXPIRED','REJECTED','COMPLETED'].includes(r.phase)};
}
Page({
  data:{...initial},
  onLoad(o){this._id=o.id||'';this._seq=0;},
  onShow(){
    this._visible=true;
    if(!sameLoadSession(this._session,loadSession()))this.reset();
    if(this._session.token&&!this.data.busy)return this.reload();
  },
  onHide(){this._visible=false;clearTimeout(this._timer);},
  onUnload(){this._gone=true;this.onHide();},
  reset(){
    this._seq++;clearTimeout(this._timer);this._session=loadSession();this._credit=null;
    this.setData({...initial,loading:false,login:!this._session.token});
  },
  schedule(){
    clearTimeout(this._timer);
    if(this._visible&&this._id&&!this.data.order?.terminal&&!this.data.login){
      this._timer=setTimeout(()=>{if(this._visible&&!this.data.busy)this.reload();},12000);
    }
  },
  reload(){return this.load(1);},
  nextPage(){if(this.data.more&&!this.data.loading)return this.load(this._page+1);},
  async load(n){
    if(this.data.busy||this._gone)return;
    if(!sameLoadSession(this._session,loadSession()))this.reset();
    if(!this._session.token)return;
    const seq=++this._seq;
    this.setData({loading:!this.data.order,error:'',checkingOrder:!!this.data.order});
    try{
      if(!this._id){
        const list=await service.getMainCarOrders(n);
        if(!fresh(this,seq))return;
        const items=[...(n===1?[]:this.data.items),...list.items.map(view)];
        this._page=n;
        this.setData({items,more:n*15<list.total,loading:false});return;
      }
      const r=await service.getMainCarOrder(this._id);
      if(!fresh(this,seq))return;
      const order=view(r);
      const changed=order.phase!==this.data.order?.phase||order.revision!==this.data.order?.revision||
        order.signingStep!==this.data.order?.signingStep||order.delivery?.handoverId!==this.data.order?.delivery?.handoverId||
        order.delivery?.revision!==this.data.order?.delivery?.revision||order.delivery?.status!==this.data.order?.delivery?.status;
      if(changed)this._credit=null;
      this.setData({order,loading:false,checkingOrder:false,...(order.phase!=='NEEDS_INFO'?{note:''}:{}),
        ...(changed?{feedback:'',creditTitle:''}:{})});
    }catch(e){
      if(fresh(this,seq)&&validError(this,e))this.setData({error:e.message||'暂时无法读取订单。',loading:false,checkingOrder:false});
    }finally{if(seq===this._seq)this.schedule();}
  },
  open(e){go('/pages/direct/order/index?id='+encodeURIComponent(e.currentTarget.dataset.id));},
  profile(){go('/pages/profile/index');},
  old(){go('/pages/maincar-progress/index');},
  browse(){go('/pages/home/index');},
  openScenes(){
    const r=this.data.order;
    if(!this._visible||this.data.busy||this.data.loading||this.data.checkingOrder||this.data.error||!fresh(this,this._seq))return;
    if(sceneAccess(r)&&r.id===this._id)go('/pages/scene-booking/index?from=maincar&orderId='+encodeURIComponent(this._id));
  },
  accounts(){
    const r=this.data.order;
    if(!this._visible||this.data.busy||this.data.checkingOrder||this.data.error||!fresh(this,this._seq))return;
    if(this._id&&r?.orderId===this._id&&r.id===this._id&&!r.reserved&&r.phase!=='PENDING_PAYMENT')
      go('/pages/record/index?type=orders&id='+encodeURIComponent(this._id)+(r.focusSettlement?'&section=settlement':''));
  },
  sign(){
    const r=this.data.order;
    if(r?.canSign&&!this.data.busy&&!this.data.checkingOrder&&!this.data.error&&fresh(this,this._seq))go('/pages/electronic-contracts/index?orderId='+encodeURIComponent(this._id));
  },
  checkHandover(){
    const r=this.data.order;
    if(this._visible&&r?.canConfirmHandover&&!this.data.busy&&!this.data.checkingOrder&&!this.data.error&&fresh(this,this._seq))go('/pages/handover/index?id='+encodeURIComponent(r.delivery.handoverId));
  },
  noteInput(e){this.setData({note:e.detail.value});},
  async run(fn){
    const row=this.data.order;
    if(!row||this.data.busy||!fresh(this,this._seq))return;
    const seq=++this._seq;
    clearTimeout(this._timer);this.setData({busy:true,feedback:''});
    try{
      const feedback=await fn(row,()=>fresh(this,seq));
      if(fresh(this,seq))this.setData({feedback:feedback||''});
    }catch(e){
      if(fresh(this,seq)&&validError(this,e))this.setData({feedback:e.message||'操作结果待确认，请核对订单进度。'});
    }finally{
      if(fresh(this,seq)){
        this.setData({busy:false});
        await this.reload();
      }
    }
  },
  supplement(){
    const note=this.data.note.trim();
    if(!note)return this.setData({feedback:'请说明已补充的资料。'});
    if(this.data.order?.phase==='NEEDS_INFO')return this.run(async r=>{
      await service.updateMainCarOrder(r,'resubmit',{note});
    });
  },
  cancel(){
    if(this.data.order?.canCancel&&!this.data.checkingOrder&&!this.data.error)return this.run(async(r,valid)=>{
      if(await confirm('取消本单','取消后会释放车辆预留。进入签约的订单须先核实合同撤回结果。')&&valid())
        await service.updateMainCarOrder(r,'cancel');
    });
  },
  async readCredit(){
    const seq=this._seq;
    try{
      const doc=await disclosure.getNotice(service,disclosure.creditType);
      if(!fresh(this,seq)||!this.data.order?.review)return;
      if(!doc)throw Error('信用核验说明暂不可用。');
      this._credit=doc;this.setData({creditTitle:doc.title});
      go(disclosure.reader(service,doc,disclosure.creditType));
    }catch(e){if(fresh(this,seq)&&validError(this,e))this.setData({feedback:e.message});}
  },
  changeCredit(){
    if(!this.data.order?.review)return;
    return this.run(async(r,valid)=>{
      const withdraw=r.creditDecision==='ACCEPT',doc=this._credit;
      if(!withdraw&&!doc)return '请先阅读信用核验说明。';
      if(!await confirm(withdraw?'撤回授权':'单独同意信用核验',withdraw?'撤回本单的信用核验授权，保证金不变。':'我已阅读《'+doc.title+'》，同意按说明单独进行信用核验。保证金不变。')||!valid())return;
      const credit=withdraw?{...r.credit,decision:'WITHDRAW'}:{documentId:doc.id,version:doc.version,decision:'ACCEPT'};
      await service.updateMainCarOrder(r,'credit',{credit});
    });
  },
  pay(){
    if(this.data.order?.phase!=='PENDING_PAYMENT')return;
    return this.run(async(r,valid)=>{
      if(!await confirm('支付首期 '+r.fee.total,'首月订阅费 '+r.fee.monthly+'，履约保证金 '+r.fee.deposit+'。两项分别入账。')||!valid())return;
      const event=await service.payMainCarInitial(r);
      if(event.status==='SUCCEEDED')return '正在核对交付条件。';
      return event.outcome==='CANCELLED'?'已退出微信支付，请以订单状态为准。':'款项核对中，请勿重复支付。';
    });
  }
});
