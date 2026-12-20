const service=require('../../../services/index');
const {loadSession,sameLoadSession,go,confirm}=require('../../../utils/page');
const disclosure=require('../../../services/luxury-notice');
const {stamp,fresh,validError}=require('../common')({loadSession,sameLoadSession});
const initial={items:[],page:1,more:false,loading:false,busy:false,login:false,error:'',feedback:'',readTitle:''};
function card(row){
  return {...row,date:stamp(row.createdAt),state:{ACCEPT:'已授权',DECLINE:'未授权',WITHDRAW:'已撤回'}[row.creditDecision],
    accepted:stamp(row.acceptedAt,true),withdrawn:stamp(row.withdrawnAt,true)};
}
Page({
  data:{...initial},
  onLoad(){this._seq=0;},
  onUnload(){this._gone=true;this._seq++;this._doc=null;},
  reset(){
    this._seq++;this._session=null;this._doc=null;
    this.setData({...initial,login:true});
  },
  onShow(){
    if(!service.getContext().authenticated)return this.reset();
    const session=loadSession();
    if(!sameLoadSession(this._session,session)){
      this._doc=null;this._session=session;
      this.setData({...initial});
    }
    if(!this.data.busy)return this.reload();
  },
  profile(){go('/pages/profile/index');},
  next(){if(this.data.more)return this.load(this.data.page+1);},
  previous(){if(this.data.page>1)return this.load(this.data.page-1);},
  reload(){return this.load(this.data.page);},
  async load(page){
    if(this.data.busy||!fresh(this,this._seq))return;
    const seq=++this._seq;
    this.setData({loading:true,error:'',items:[],more:false});
    try{
      const result=await service.getCreditAuthorizations(page);
      if(!fresh(this,seq))return;
      this.setData({items:result.items.map(card),page:result.page,more:page*15<result.total,loading:false});
    }catch(e){
      if(fresh(this,seq)&&validError(this,e))this.setData({error:'授权记录未能读取，请重试。',loading:false});
    }
  },
  async read(){
    const seq=this._seq;
    if(this.data.busy||this.data.loading||!fresh(this,seq))return;
    this._doc=null;this.setData({busy:true,feedback:'',readTitle:''});
    try{
      const doc=await disclosure.getNotice(service,disclosure.creditType);
      if(!fresh(this,seq))return;
      const path=disclosure.reader(service,doc,disclosure.creditType);
      this._doc=doc;this.setData({readTitle:doc.title});go(path);
    }catch(e){
      if(fresh(this,seq)&&validError(this,e))this.setData({feedback:'说明暂不可用，已有授权仍可撤回。'});
    }finally{if(fresh(this,seq))this.setData({busy:false});}
  },
  async change(event){
    const seq=this._seq;
    if(this.data.busy||this.data.loading||!fresh(this,seq))return;
    const row=this.data.items.find(item=>item.id===event.currentTarget.dataset.id);
    if(!row)return;
    const withdraw=row.creditDecision==='ACCEPT',doc=this._doc;
    if(!withdraw&&(!row.canAuthorize||!doc))return;
    this.setData({busy:true,feedback:''});
    let refresh=false;
    try{
      const title=withdraw?'撤回本单授权':'单独同意本单信用核验';
      const message=withdraw?'撤回后，平台将停止依据本次授权进行新的信用核验。订单、保证金和已完成的核验记录保留。':
        '我已阅读《'+doc.title+'》，同意仅为本单进行人工信用核验。保证金不变。';
      if(!await confirm(title,row.model+' · 订单尾号 '+row.id.slice(-6)+'\n'+message)||!fresh(this,seq))return;
      const credit=withdraw?{...row.credit,decision:'WITHDRAW'}:{documentId:doc.id,version:doc.version,decision:'ACCEPT'};
      refresh=true;
      await service.updateMainCarOrder(row,'credit',{credit});
      if(fresh(this,seq))this.setData({feedback:withdraw?'本单信用核验授权已撤回。':'已记录本单授权。'});
    }catch(e){
      if(fresh(this,seq)&&validError(this,e))this.setData({feedback:'授权变更结果待核实，请核对最新记录。'});
    }finally{
      if(fresh(this,seq)){
        this.setData({busy:false});
        if(refresh)await this.reload();
      }
    }
  },
});
