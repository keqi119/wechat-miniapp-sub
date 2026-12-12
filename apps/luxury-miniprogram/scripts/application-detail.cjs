// Patch only the generated copy. Anchors fail closed if the shared page changes.
function replaceOnce(text,anchor,replacement){if(text.split(anchor).length!==2)throw Error('Shared application detail changed; review luxury action overlay: '+anchor);return text.replace(anchor,replacement);}
function patchApplicationDetail(script,template){
 script=replaceOnce(script,"go('/pages/catalog/index');","go('/pages/home/index');");
 script=script.replace(/\r\n/g,'\n');template=template.replace(/\r\n/g,'\n');
 script="const {applicationActionView}=require('../../utils/luxury-application');\n"+script;
 script=replaceOnce(script,'this.applicationId = options.id;', 'this.applicationId = options.id; this.mainCarRequestId = options.mainCarRequestId;');
 script=replaceOnce(script,'const application=await service.getApplication(this.applicationId);',`const raw=await service.getApplication(this.applicationId);
      const mainCar=raw.businessKind==='LUXURY_MAINCAR'||['LUXURY_MAINCAR_QUARTER_V1','LUXURY_MAINCAR_MONTHLY_V1'].includes(raw.finalPlan?.usagePolicyVersion);
      const application=this.mainCarRequestId?require('../../utils/maincar').pairedApplication(raw,await service.getMainCarRequest(this.mainCarRequestId)):applicationActionView(mainCar?{...raw,mainCar:true,orderReadiness:{ready:false,blockers:[{code:'PAIR_REQUIRED',message:'请从主驾申请进度重新核对本单方案。'}]}}:raw);`);
 template=template.replace("application.finalPlan.contractMode === 'ELECTRONIC'}}\" class=\"notice\">基础月费", "application.finalPlan.contractMode === 'ELECTRONIC' && !application.mainCar}}\" class=\"notice\">基础月费");
 template=template.replaceAll('月里程与加购、退订规则','用车里程及退订规则').replaceAll('月里程用量及加购、退订规则','用车里程及退订规则').replaceAll('月里程用量规则','用车里程规则').replaceAll('月里程及退订规则','用车里程及退订规则');
 script=replaceOnce(script,"  async act(action) {\n    if (this.data.busy) return;", "  async act(action) {\n    if (this.data.busy) return;\n    if(action==='confirm'){const state=applicationActionView(this.data.application);if(!state?.canConfirmFinalPlan){await this.actionFeedback('当前不能确认建单',state?.orderBlockers?.map(item=>item.message).join('；')||'当前方案暂不可确认，请刷新申请或联系运营。',true);return;}}" );
 template=template.replaceAll("wx:if=\"{{application.status === 'AWAITING_CONFIRMATION'}}\"",'wx:if="{{application.canConfirmFinalPlan}}"');
 template=template.replace("application.status === 'AWAITING_CONFIRMATION' ? '阅读并确认'", "application.canConfirmFinalPlan ? '阅读并确认'");
 template=replaceOnce(template,'<view wx:if="{{application.finalPlan}}" class="card plan-overview">','<view wx:for="{{application.orderBlockers}}" wx:key="code" class="notice">{{item.message}}</view>\n    <view wx:if="{{application.finalPlan}}" class="card plan-overview">\n      <view wx:if="{{application.sceneScopeText}}" class="notice">允许换用车型 · {{application.sceneScopeText}}</view>');
 template=replaceOnce(template,'<button class="primary" bindtap="confirmPlan"','<button wx:if="{{application.canConfirmFinalPlan}}" class="primary" bindtap="confirmPlan"');
 template=replaceOnce(template,"application.status === 'AWAITING_CONFIRMATION' && application.finalPlan && showRejectForm",'application.canRejectFinalPlan && showRejectForm');
 template=replaceOnce(template,'<button class="text-button" bindtap="beginReject" disabled="{{busy}}">{{showRejectForm', '<button wx:if="{{application.canRejectFinalPlan}}" class="text-button" bindtap="beginReject" disabled="{{busy}}">{{showRejectForm');
 template=replaceOnce(template,'<view class="section-title">完整方案与条款</view>',
  '<view class="section-title">完整方案与条款</view><view wx:if="{{application.disclosure}}" class="notice">请在下方方案中核对收退款安排、保险材料与条款说明。</view>');
 template=replaceOnce(template,'<view class="section-title">逐单商业约定</view>',
  `<block wx:if="{{application.disclosure}}">
        <view class="section-title">本单收退款与保险说明</view>
        <view wx:for="{{application.disclosure.rows}}" wx:key="key" class="plan-notes">
          <view class="muted">{{item.label}}</view><text selectable="true" style="word-break:break-all">{{item.value || '待补充'}}</text>
        </view>
        <view class="muted">查看本页或确认方案不代表实际收到保险材料，请在交接时另行核对。</view>
      </block><view class="section-title">逐单商业约定</view>`);
 return {script,template};
}
module.exports={patchApplicationDetail};
