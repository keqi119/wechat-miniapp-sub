const {syncDriveInset}=require('../../utils/drive');
const service=require('../../services/index');
const {go}=require('../../utils/page');

Page({
  onLoad:syncDriveInset,onResize:syncDriveInset,
  data:{authenticated:false,profile:{}},
  onShow(){
    const {authenticated,profile}=service.getContext();
    const mobile=String(profile?.mobile||'').replace(/(\d{3})\d+(\d{4})$/,'$1****$2');
    this.setData({authenticated,profile:authenticated?{name:profile?.name||'',mobile}:{}});
  },
  openProfile(){go('/pages/profile/index');},
  openMainCar(){go('/pages/direct/order/index');},
  openBlindBox(){go('/pages/blind-box-progress/index');},
  openProgress(){go('/pages/luxury-progress/index');},
  openOrders(){go('/pages/records/index?type=orders');},
  openContracts(){go('/pages/records/index?type=contracts');},
  openBills(){go('/pages/records/index?type=bills');},
  openPoints(){go('/pages/points/index');},
  openPrivacy(){go('/pages/direct/privacy/index');},
  openSettings(){go('/pages/settings/index');},
});
