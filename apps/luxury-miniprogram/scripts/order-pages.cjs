// Only the generated luxury copy uses these alternate entry points.
function once(source,anchor,replacement) {
  if(source.split(anchor).length!==2)throw Error('Shared order page changed: '+anchor);
  return source.replace(anchor,replacement);
}
function patchRecord(script,template) {
  script=once(script,'this.setData({ type: options.type',`this.setData({
      settlementFirst: options.type==='orders'&&options.section==='settlement'&&/^MC[0-9]{8}[A-F0-9]{16}$/.test(options.id||''),
      type: options.type`);
  script=once(script,'Page({',"Page({\n ...require('../../utils/segmented-order-page').methods,");
  script=once(script,'const empty = { change: null, order: null, contract: null };',"const empty = { change: null, order: null, contract: null, ...await require('../../utils/segmented-order-page').readSegmentedOrder(record,this.data.id) };if(luxuryOwner!==services.luxurySubscriptionOwner?.())throw Error('登录账户已变化，请重新读取。');");
  const read=name=>require('node:fs').readFileSync(require('node:path').join(__dirname,name),'utf8');
  const segmented=once(read('segmented-order.wxml'),'<!-- customer-charges -->',read('customer-charges.wxml'));
  template=once(template,'<block wx:if="{{order.available}}">',segmented+'<block wx:if="{{order.available}}">');
  script="const {safeOrderRecord,scopedLists,validOrderRelated}=require('../../utils/luxury-order');\n"+script;
  script=once(script,'if (!item || item.url !== expected)','if (!validOrderRelated(this.data.record?.id,group,id,item))');
  script=once(script,'const record = await services.getRecord(this.data.type, this.data.id, {kind:this.data.changeKind});',`
      if(scopedLists.includes(this.data.type))throw Error('请从我的订单查看本单合同、账单和交接记录。');
      const raw = await services.getRecord(this.data.type, this.data.id, {kind:this.data.changeKind});
      const record = this.data.type==='orders'?safeOrderRecord(raw,this.data.id):raw;`);
  script=once(script,"const readStamp=this.data.type==='bills'?services.renewalSessionStamp():null;","const luxuryOwner=services.luxurySubscriptionOwner?.();const readStamp=this.data.type==='bills'?services.renewalSessionStamp():null;");
  script=once(script,"clearOnError: ['record', 'change', 'order', 'contract']","clearOnError: ['record', 'change', 'order', 'contract', 'luxurySubscription', 'luxuryUsage', 'luxuryFinance', 'luxuryPending', 'luxuryFinancePending', 'luxuryCancelReason', 'luxuryReturnReason', 'luxuryReturnDate', 'luxuryStartDate', 'luxuryResponsibilities', 'luxuryResponsibilityError', 'luxuryAccountName', 'luxuryAccountNumber', 'luxuryAccountAccepted', 'luxuryCharges', 'luxuryRecoveries', 'luxuryChargePending', 'luxuryChargeReasons', 'luxurySettlementReasons', 'luxuryChargesError', 'luxuryRecoveriesError', 'luxuryChargeActionError', 'luxuryChargesOpen']");
  const buttons=/<button\b[^>]*bindtap="(?:openOrderUsage|openOrderChanges)"[^>]*>[^<]*<\/button>/g;
  if((template.match(buttons)||[]).length!==5)throw Error('Shared monthly order tool buttons changed');
  template=template.replace(buttons,'').replace('<view class="order-tools"></view>','');
  return {script,template};
}
function patchRecords(script,template) {
  script="const {readScopedOrder,scopedLists}=require('../../utils/luxury-order');\n"+script;
  script=once(script,"const type = options.type || 'orders';",`const type = options.type || 'orders';
    if(scopedLists.includes(type)){
      this.orderId=options.orderId||'';
      this.setData({type,scoped:true,scopedOrder:null,title:'订单服务'});
      wx.setNavigationBarTitle({title:'订单服务'});return;
    }`);
  script=once(script,"  reload() {",`  openScopedOrder(){
    const id=this.data.scopedOrder?.id;
    if(id)go('/pages/record/index?type=orders&id='+encodeURIComponent(id));
  },
  openOrders(){go('/pages/records/index?type=orders');},
  reload() {
    if(this.data.scoped){
      this.setData({scopedOrder:null});
      return load(this,async()=>({scopedOrder:await readScopedOrder(services,this.orderId)}),{clearOnError:['scopedOrder']});
    }`);
  template=`<view wx:if="{{scoped}}" class="page"><view wx:if="{{loading}}" class="empty">正在读取订单…</view>
    <view wx:elif="{{error}}" class="empty">{{error}}<button class="secondary" bindtap="reload">重新读取</button><button class="secondary" bindtap="openOrders">我的订单</button></view>
    <view wx:elif="{{scopedOrder}}" class="card"><view class="section-title">{{scopedOrder.title}}</view><view>本单的订阅条款、账单与交接安排可在订单详情查看。</view><button class="primary" bindtap="openScopedOrder">查看订单</button></view></view>
  <block wx:else>`+template+'</block>';
  return {script,template};
}
function patchPrivacy(script){return once(script,'  return cleared;',`  for(const key of ['luxurySubscription','luxuryUsage','luxuryFinance','luxuryPending','luxuryFinancePending','luxuryCharges','luxuryRecoveries','luxuryChargePending'])if(Object.prototype.hasOwnProperty.call(page.data,key))cleared[key]=null;
  for(const key of ['luxuryResponsibilities','segmentedSubscriptions'])if(Object.prototype.hasOwnProperty.call(page.data,key))cleared[key]=[];
  for(const key of ['luxuryAccountName','luxuryAccountNumber','luxuryCancelReason','luxuryReturnReason','luxuryReturnDate','luxuryStartDate','luxuryResponsibilityError','luxuryFinanceError','luxuryActionError','luxuryChargesError','luxuryRecoveriesError','luxuryChargeActionError'])if(Object.prototype.hasOwnProperty.call(page.data,key))cleared[key]='';
  for(const key of ['luxuryChargeReasons','luxurySettlementReasons'])if(Object.prototype.hasOwnProperty.call(page.data,key))cleared[key]={};
  if(Object.prototype.hasOwnProperty.call(page.data,'luxuryChargesOpen'))cleared.luxuryChargesOpen=false;
  if(Object.prototype.hasOwnProperty.call(page.data,'luxuryAccountAccepted'))cleared.luxuryAccountAccepted=false;
  return cleared;`);}
function patchContractPlan(script,template,service){
  service=once(service,'const value={orderId,kind,title:',"const value={orderId,kind,settlementSourcePurpose:kind==='termination'&&raw.settlementSource&&raw.settlementSourcePurpose==='SCENE_UNPERFORMED_REFUND'?'SCENE_UNPERFORMED_REFUND':null,title:");
  template=once(template,'<view class="section-title">实际还车结算</view>',`<view class="section-title">{{view.settlementSourcePurpose === 'SCENE_UNPERFORMED_REFUND' ? '场景未履行期间退费核对' : '实际还车结算'}}</view>`);
  template=once(template,'<view class="field">实际收车：',`<view wx:if="{{view.settlementSourcePurpose === 'SCENE_UNPERFORMED_REFUND'}}" class="muted">本次核对仅处理场景未履行期间退费；年度整体结算、保证金冲抵及退补须在本订单年度结算中另行确认。</view><view class="field">实际收车：`);
  template=once(template,'我已核对本次实际还车及结算金额。',`{{view.settlementSourcePurpose === 'SCENE_UNPERFORMED_REFUND' ? '我已核对本次场景未履行期间退费事实及金额。' : '我已核对本次实际还车及结算金额。'}}`);
  script=once(script,"'确认实际结算金额？'","(view.settlementSourcePurpose==='SCENE_UNPERFORMED_REFUND'?'确认场景未履行期间退费？':'确认实际结算金额？')");
  script=once(script,"'将保存本次实际还车和逐期金额的核对意见，资金仍由财务核实办理。'","(view.settlementSourcePurpose==='SCENE_UNPERFORMED_REFUND'?'将保存本次场景未履行期间退费的核对意见；年度整体结算须另行确认，资金由财务核实办理。':'将保存本次实际还车和逐期金额的核对意见，资金仍由财务核实办理。')");
  return {script,template,service};
}
function patchElectronicContracts(script,template){
  const customerDocuments={
    BLIND_BOX_ALLOCATION:'B02 配车确认单',BLIND_BOX_CROSS_ALLOCATION:'B02 跨出租方配车确认单',BLIND_BOX_CROSS_LESSOR:'B03 跨出租方确认单',
    BLIND_BOX_CROSS_RETENTION:'B04 原车留用确认单',BLIND_BOX_DESIGNATED:'B04 指定换用确认单',BLIND_BOX_CROSS_DESIGNATED:'B04 指定换用确认单',BLIND_BOX_DESIGNATED_LESSOR:'B03 指定换用跨出租方确认单'
  };
  script=once(script,'const CUSTOMER_KINDS=[',"const CUSTOMER_KINDS=["+JSON.stringify(Object.keys(customerDocuments)).slice(1,-1)+",");
  script=once(script,'const KINDS = {','const KINDS = {'+JSON.stringify(customerDocuments).slice(1,-1)+',');
  template=once(template,"item.role === 'OWNER' ? '出租方' : '宁达'","item.role === 'OWNER' ? '出租方' : item.role === 'ACTUAL_OWNER' ? '实际出租方' : '宁达'");
  script=once(script,"const {go} = require('../../utils/page');",
    "const {go} = require('../../utils/page');\nconst {isBlindBoxSigningTask}=require('../../services/blind-box-requests');");
  script=once(script,"this.selectedId=options.taskId || '';",
    "this.selectedId=options.taskId || '';this.blindBoxRequestId=typeof options.blindBoxRequestId==='string'?options.blindBoxRequestId:'';");
  script=once(script,'      const list=await services.getElectronicDocuments({orderId:this.orderId,page:this.data.page});',`      if(this.blindBoxRequestId){
        const request=await services.getBlindBoxRequest(this.blindBoxRequestId);
        if(!this.current(ticket))return;
        if(request.status!=='CONFIRMED'||request.orderId!==this.orderId)throw Error('电子合同与盲盒申请来源不一致。');
      }
      const list=await services.getElectronicDocuments({orderId:this.orderId,page:this.data.page});`);
  script=once(script,"      const orderId=this.orderId || task?.orderId;",`      if(this.blindBoxRequestId&&task&&!isBlindBoxSigningTask(task,this.orderId))throw Error('本份合同与盲盒首单来源不一致。');
      if(this.blindBoxRequestId)list.items=list.items.filter(row=>isBlindBoxSigningTask(row,this.orderId));
      const orderId=this.orderId || task?.orderId;`);
  script=once(script,"title:KINDS[row.kind] || '电子协议'","title:row.archive?.sourceKind==='BLIND_BOX_RETENTION'?'B04 原车留用确认单':row.archive?.sourceKind==='BLIND_BOX_SUBSCRIPTION'?'盲盒订阅协议':KINDS[row.kind] || '电子协议'");
  script=once(script, "  openOrder() { const id=this.orderId || this.data.task?.orderId;",`  openOrder() {
    const kind=this.data.task?.kind;
    if(this.orderId&&Object.hasOwn(KINDS,kind)&&kind.startsWith('BLIND_BOX_')){
      const page=kind.includes('DESIGNATED')?'/exchange/request/index':'/pages/blind-box-allocation/index';
      go(page+'?orderId='+encodeURIComponent(this.orderId));return;
    }
    if(this.blindBoxRequestId||this.data.task?.archive?.sourceKind==='BLIND_BOX_SUBSCRIPTION'){
      go('/pages/blind-box-progress/index'+(this.blindBoxRequestId?'?id='+encodeURIComponent(this.blindBoxRequestId):''));return;
    }
    const id=this.orderId || this.data.task?.orderId;`);
  script=once(script,'this.setData({signHelp,items:list.items.map(view),','this.setData({blindBox:!!this.blindBoxRequestId||task?.archive?.sourceKind===\'BLIND_BOX_SUBSCRIPTION\',signHelp,items:list.items.map(view),');
  template=once(template,'>返回原订单</button>',">{{blindBox ? '返回盲盒申请' : '返回原订单'}}</button>");
  template=once(template,'我已完整阅读本版本原文，核对合同各方、车辆、期限与金额，愿以客户本人身份签署。',
    "{{blindBox ? '我已完整阅读本版本原文，核对合同各方、约定车池、期限与金额，愿以客户本人身份签署。' : '我已完整阅读本版本原文，核对合同各方、车辆、期限与金额，愿以客户本人身份签署。'}}");
  return {script,template};
}
module.exports={patchRecord,patchRecords,patchPrivacy,patchContractPlan,patchElectronicContracts};
