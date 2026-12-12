const service=require('../../services/index');
const {go,confirm}=require('../../utils/page');

const cleared={rows:[],current:null,candidates:null,pending:null,message:'',error:'',listError:false};
Page({
  data:{...cleared,loading:true,busy:false,authenticated:false},
  onLoad(options){this.orderId=options?.orderId;this.sequence=0;},
  onShow(){this.visible=true;return this.reload();},
  onHide(){this.visible=false;this.sequence++;this.setData({...cleared,loading:true,busy:false});},
  onUnload(){this.onHide();},
  isCurrent(sequence,owner){return this.visible && sequence===this.sequence && owner===service.blindBoxRequestOwner();},
  openProfile(){go('/pages/profile/index');},
  openDisclosure(){
    const row=this.data.current;
    if(this.loadedOwner && this.loadedOwner===service.blindBoxRequestOwner() && row?.selected && row.ruleVersionId==='BLIND_BOX_R4')
      go('/pages/blind-box-disclosure/index?orderId='+encodeURIComponent(this.orderId)+'&allocationId='+encodeURIComponent(row.id));
  },
  openRetention(){
    if(this.loadedOwner===service.blindBoxRequestOwner()&&this.data.current?.ruleVersionId==='BLIND_BOX_R4')
      go('/pages/blind-box-retention/index?orderId='+encodeURIComponent(this.orderId));
  },
  openHandover(event){
    const id=event.currentTarget.dataset.id,owner=service.blindBoxRequestOwner();
    if(owner&&owner===this.loadedOwner&&this.data.current?.handovers?.some(proof=>proof.id===id))
      go('/pages/handover/index?id='+encodeURIComponent(id));
  },
  openDocument(event){
    const id=event.currentTarget.dataset.id,owner=service.blindBoxRequestOwner();
    if(owner&&owner===this.loadedOwner&&this.data.current?.documents?.some(doc=>doc.id===id))
      go('/pages/electronic-contracts/index?orderId='+encodeURIComponent(this.orderId)+'&taskId='+encodeURIComponent(id));
  },
  async reload(event,preferred) {
    if(this.sending)return;
    const sequence=++this.sequence,owner=service.blindBoxRequestOwner();
    this.loadedOwner=null;
    const selected=preferred||this.data.current?.id;
    this.setData({...cleared,loading:!!owner,authenticated:!!owner,busy:false});
    if(!owner)return;
    try{
      const rows=await service.getBlindBoxAllocations(this.orderId);
      if(!this.isCurrent(sequence,owner))return;
      this.loadedOwner=owner;
      const current=rows.find(row=>row.id===selected)||rows.find(row=>['READY','DRAWN'].includes(row.status))||rows[0]||null;
      const pending=current?service.blindBoxAllocationPending(current.id):null;
      this.setData({rows,current,pending,loading:false});
      if(current?.status==='READY'&&!pending)await this.showCandidates('FIRST');
    }catch(error){
      if(this.isCurrent(sequence,owner))this.setData({listError:true,error:error.message,loading:false});
    }
  },
  select(event){
    const id=event.currentTarget.dataset.id;
    if(!this.data.busy&&!this.sending&&id!==this.data.current?.id&&this.data.rows.some(row=>row.id===id))return this.reload(null,id);
  },
  async showCandidates(round){
    const current=this.data.current,sequence=++this.sequence,owner=service.blindBoxRequestOwner();
    if(!this.visible||!current||!owner||this.sending||this.data.pending)return;
    if(this.loadedOwner!==owner)return this.reload();
    this.setData({busy:true,error:'',message:'',candidates:null});
    try{
      const candidates=await service.blindBoxCandidates(current.id,round);
      if(!this.isCurrent(sequence,owner))return;
      if(candidates.revision!==current.revision)throw Error('配车记录已更新，请刷新本单。');
      this.setData({candidates});
    }catch(error){if(this.isCurrent(sequence,owner))this.setData({error:error.message});}
    finally{if(this.isCurrent(sequence,owner))this.setData({busy:false});}
  },
  redrawCandidates(){if(this.data.current?.status==='DRAWN'&&this.data.current.redrawCount===0&&!this.data.busy)return this.showCandidates('REDRAW');},
  acknowledge(){return this.perform('acknowledge-rotation');},
  draw(){return this.perform('draw');},
  confirmCar(){return this.perform('confirm');},
  retry(){const cmd=this.data.pending;if(cmd)return this.perform(cmd.action,true);},
  async perform(action,retry=false){
    const {current,candidates,pending}=this.data,owner=service.blindBoxRequestOwner(),sequence=this.sequence;
    if(this.loadedOwner!==owner)return this.reload();
    if(!this.isCurrent(sequence,owner)||!current||!owner||this.sending||this.data.busy||this.data.loading)return;
    let input;
    if(retry){if(pending?.action!==action)return;}
    else{
      if(pending)return;
      if(action==='confirm'){
        if(current.status!=='DRAWN'||!current.selected)return;
        input={allocationId:current.id,revision:current.revision};
      }else{
        if(!candidates?.items.length||candidates.revision!==current.revision||candidates.allocationId!==current.id)return;
        const first=candidates.round==='FIRST';
        if(first?current.status!=='READY':current.status!=='DRAWN'||current.redrawCount!==0)return;
        if(action==='acknowledge-rotation'&&(!first||current.kind!=='ROTATION'||current.receivedText))return;
        if(action==='draw'&&current.kind==='ROTATION'&&!current.receivedText)return;
        input=candidates;
      }
    }
    this.sending=true;
    this.setData({busy:true,error:'',message:''});
    let succeeded=false,feedback='';
    try{
      if(action==='confirm'&&!retry&&current.ruleVersionId==='BLIND_BOX_R4'){
        const disclosure=await service.getAllocationDisclosure(this.orderId,current.id);
        if(!this.isCurrent(sequence,owner))return;
        if(!disclosure.receiptText){this.openDisclosure();return;}
      }
      const prompt=action==='confirm'?'确认后将按本车型安排实际交接，本次配车无法再重抽。':
        action==='acknowledge-rotation'?'确认已看到本次轮换时间、地点及候选。本次签收仅记录通知到达时间。':
        candidates?.round==='REDRAW'?'成功后扣 1 积分，本单只能重抽一次。':'按当前披露的车型、年款及概率免费抽取一次。';
      if(!retry&&(!await confirm(action==='acknowledge-rotation'?'签收轮换通知':action==='confirm'?'确认车辆':'抽取车型',prompt)||!this.isCurrent(sequence,owner)))return;
      const result=await service.blindBoxAllocationAction(current.id,action,input);
      if(!this.isCurrent(sequence,owner))return;
      succeeded=true;
      feedback=action==='draw'?'已抽中 '+result.modelLabel+' '+result.modelYear+' 款。':action==='confirm'?'车辆已确认，请按约办理实际交接。':
        result.timely?'轮换通知已签收。':'已记录实际签收时间。此次通知距离轮换截止不足 72 小时。';
    }catch(error){
      if(this.isCurrent(sequence,owner))this.setData({error:error.message,candidates:null,pending:service.blindBoxAllocationPending(current.id)});
    }finally{
      this.sending=false;
      if(this.isCurrent(sequence,owner)){
        this.setData({busy:false});
        if(succeeded){await this.reload(null,current.id);if(this.visible && owner===service.blindBoxRequestOwner()&&this.data.current?.id===current.id)this.setData({message:feedback});}
      }else if(this.visible){await this.reload();}
    }
  },
});
