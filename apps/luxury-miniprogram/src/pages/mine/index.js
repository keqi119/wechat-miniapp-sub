const service=require('../../services/index');
const {go}=require('../../utils/page');
const {navigation}=require('../../utils/tab-navigation');

Page({
  data:{authenticated:false,profile:{}},
  onShow(){
    navigation.onShow(this,3);
    const context=service.getContext();
    this.setData({authenticated:context.authenticated,profile:context.profile||{}});
  },
  onHide(){navigation.onHide(this);},
  onUnload(){navigation.onHide(this);},
  openProfile(){go('/pages/profile/index');},
  openMainCar(){go('/pages/maincar-progress/index');},
  openBlindBox(){go('/pages/blind-box-progress/index');},
  openProgress(){go('/pages/luxury-progress/index');},
  openOrders(){go('/pages/records/index?type=orders');},
  openContracts(){go('/pages/records/index?type=contracts');},
  openBills(){go('/pages/records/index?type=bills');},
  openPoints(){go('/pages/points/index');},
  openSettings(){go('/pages/settings/index');},
});
