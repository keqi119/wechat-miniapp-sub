const service=require('../../../services/index');
const {loadSession,sameLoadSession,go,confirm}=require('../../../utils/page');
const disclosure=require('../../../services/luxury-notice');
const {today,fees,yuan,vehicle,fresh,validError}=require('../common')({loadSession,sameLoadSession});

const clear={notice:false,sharing:false,credit:'',canPlace:false};
const empty={...clear,items:[],selected:'',car:null,terms:null,fee:null,preview:null,ownerOpen:false};
function pendingView(body,id){
  const period=/^\d{4}-\d{2}-\d{2}$/.test(body?.requestedStartDate)&&[3,6,12].includes(body?.subscriptionMonths);
  return {pending:!!body,pendingPeriod:period?body.requestedStartDate+' 起租 · '+body.subscriptionMonths+' 个月':'',
    pendingElsewhere:!!body&&body.offerVersionId!==id};
}
const initial={...empty,model:'',months:0,options:[],today:today(),day:today(),pending:false,pendingPeriod:'',pendingElsewhere:false,loading:false,busy:false,login:false,error:''};
Page({
  data:{...initial},
  onLoad(o){this._id=o.id;this._requested=Number(o.months);this._seq=0;},
  onShow(){
    const now=today();
    if(!sameLoadSession(this._session,loadSession()))this.reset();
    if(!this._session.token||this.data.busy)return;
    if(!this._offer||this.data.day<now||this.data.today!==now)return this.reload();
  },
  reset(){
    this._seq++;this._session=loadSession();
    this._offer=this._view=this._docs=null;
    this.setData({...initial,day:today(),today:today(),login:!this._session.token});
  },
  onUnload(){this._gone=true;this._seq++;},
  login(){go('/pages/profile/index');},
  orders(){go('/pages/direct/order/index');},
  async reload(){
    if(this.data.busy)return;
    if(!sameLoadSession(this._session,loadSession()))this.reset();
    if(!this._session.token)return;
    const prior=service.pendingMainCarOrder();
    if(prior){this.setData({...empty,...pendingView(prior,this._id),loading:false,error:''});return;}
    const seq=++this._seq;
    const now=today(),day=this.data.day>=now?this.data.day:now;
    this.setData({...empty,day,today:now,pending:false,loading:true,error:''});
    try{
      const offer=await service.getMainCarOffer(this._id);
      if(!fresh(this,seq))return;
      if(!offer.directOrder)throw Error('订阅方案已更新，请返回车型页重新选择。');
      const options=offer.termPrices.map(v=>({months:v.months,price:fees({monthlyFen:v.monthlyFeeAmount,depositFen:v.depositAmount,totalFen:v.monthlyFeeAmount+v.depositAmount}).monthly}));
      this._offer=offer;
      this.setData({model:offer.modelText,options});
      return this.query(day,this.data.months||this._requested);
    }catch(e){this.failed(e,seq);}
  },
  failed(e,seq){
    if(fresh(this,seq)&&validError(this,e))this.setData({busy:false,loading:false,error:e.message||'暂时无法读取，请稍后再试。',...pendingView(service.pendingMainCarOrder(),this._id)});
  },
  pickDate(e){return this.query(e.detail.value,this.data.months);},
  pickMonths(e){return this.query(this.data.day,Number(e.currentTarget.dataset.months));},
  async query(day,months){
    if(this.data.busy||!this._offer||!fresh(this,this._seq))return;
    this._view=this._docs=null;
    const seq=++this._seq;
    this.setData({...empty,loading:true,day,months,error:''});
    try{
      if(day<today()||![3,6,12].includes(months))throw Error('请重新选择订阅周期和期望起租日。');
      const view=await service.mainCarVehicles(this._offer,months,day);
      if(!fresh(this,seq))return;
      if(view.canSubmit){
        const [notice,credit]=await Promise.all([disclosure.getNotice(service),disclosure.getNotice(service,disclosure.creditType)]);
        if(!fresh(this,seq))return;
        const match=(doc,ref)=>doc&&ref&&doc.id===ref.id&&doc.version===ref.version&&
          doc.title===ref.title&&!!ref.contentHash&&doc.contentHash===ref.contentHash;
        if(!match(notice,view.notice)||!match(credit,view.credit))throw Error('须知或核验说明已更新，请重新读取。');
        this._docs={notice,credit};
      }
      this._view=view;
      const items=view.items.map(v=>({...vehicle(v),coverage:v.insurance?.lines.map(line=>line.insurer+' · '+line.kinds.join('、')).join('\n')})),
        car=items.length===1?items[0]:null;
      const {notice,credit,reviewHours,signingHours,blockers,canSubmit}=view;
      this.setData({loading:false,fee:fees(view.fees),items,terms:{notice,credit,reviewHours,signingHours,blockers,canSubmit,
        coveragePeriod:view.coveragePeriod||'',signingClosed:view.transactionsEnabled===false,
          km:view.firstMonthKm,extra:Number.isSafeInteger(view.excessKmFen)?yuan(view.excessKmFen):'',
          minimum:Number.isSafeInteger(view.minimumFeeFen)?yuan(view.minimumFeeFen):''},
        selected:car?.id||'',car});
    }catch(e){this.failed(e,seq);}
  },
  choose(e){
    if(this.data.busy||!fresh(this,this._seq))return;
    const car=this.data.items.find(v=>v.id===e.currentTarget.dataset.id);
    if(car&&car.id!==this.data.selected)this.setData({...clear,car,selected:car.id,ownerOpen:false});
  },
  photo(e){
    const {id,url}=e.currentTarget.dataset,urls=this.data.items.find(v=>v.id===id)?.photos;
    if(urls?.includes(url))wx.previewImage({current:url,urls});
  },
  read(e){
    const kind=e.currentTarget.dataset.kind;
    if(this.data.busy||!fresh(this,this._seq))return;
    if(kind==='owner')return this.setData({ownerOpen:!this.data.ownerOpen});
    if(this._docs?.[kind])go(disclosure.reader(service,this._docs[kind],kind==='credit'?disclosure.creditType:undefined));
  },
  change(data){
    if(this.data.busy||!fresh(this,this._seq))return;
    const s={...this.data,...data};
    this.setData({...data,canPlace:!!(this._docs&&s.selected&&s.terms?.canSubmit&&s.notice&&s.sharing&&s.credit)});
  },
  toggle(e){
    const k=e.currentTarget.dataset.key;
    if(k==='notice'||k==='sharing')this.change({[k]:!this.data[k]});
  },
  creditChoice(e){
    const v=e.currentTarget.dataset.decision;
    if(['ACCEPT','DECLINE'].includes(v))this.change({credit:v});
  },
  async place(){
    const s=this.data,seq=this._seq;
    if(s.busy||s.loading||!fresh(this,seq)||(!s.pending&&!s.canPlace))return;
    this.setData({busy:true,error:''});
    try{
      if(s.pending&&(!await confirm('核对上次提交',[s.pendingElsewhere?'这是此前选择的另一款车型或版本。':'',s.pendingPeriod,'使用上次确认的车辆和费用核对。若未送达，将继续提交原订单。'].filter(Boolean).join('\n'))||!fresh(this,seq))){
        if(fresh(this,seq))this.setData({busy:false});return;
      }
      const r=s.pending?await service.retryMainCarOrder():await service.placeMainCarOrder(this._offer,this._view,s.selected,{notice:s.notice,sharing:s.sharing,credit:s.credit});
      if(!fresh(this,seq))return;
      this.setData({...clear,pending:false});
      wx.redirectTo({url:'/pages/direct/order/index?id='+encodeURIComponent(r.id),fail:()=>{
        if(fresh(this,seq))this.setData({busy:false,...empty,error:'订单已提交，请到「主驾订单」查看。'});
      }});
    }catch(e){
      if(fresh(this,seq))this.setData(clear);
      this.failed(e,seq);
    }
  }
});
