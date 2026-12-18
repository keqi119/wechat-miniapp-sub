const { createMainCarOrdersApi } = require('./maincar-orders');
const config = require('../config');
const { createApi } = require('./api');
const { createTransport, createLuxuryApi } = require('./luxury');
const { createMainCarApi } = require('./maincar');
const {createSubscriptionApi}=require('./subscriptions');
const {createCustomerChargesApi}=require('./customer-charges');
const {createResponsibilityApi}=require('./responsibility');
const {createSceneApi}=require('./scenes');
const {createLuxuryPointsApi}=require('./points');
const {createBlindBoxCatalogueApi}=require('./blind-box-catalogue');
const {createBlindBoxRequestApi}=require('./blind-box-requests');
const {createBlindBoxAllocationApi}=require('./blind-box-allocations');
const {createBlindBoxRetentionApi}=require('./blind-box-retention');
const {createDisclosureApi}=require('./blind-box-disclosure');
if (config.mode !== 'api' || !config.appId) throw Error('独立小程序真实 API 配置缺失。');
const transport = createTransport(config,wx);
const platform = Object.create(wx);
// Device wx APIs use inherited setters that can replace the original API.
// Define adapter methods as own properties so native wx stays untouched.
Object.defineProperties(platform, {
  uploadFile: { value: transport.uploadFile, enumerable: true, configurable: true, writable: true },
  downloadFile: { value: transport.downloadFile, enumerable: true, configurable: true, writable: true },
  removeStorageSync: { value: key => {
    if (key === config.storageKey) clearJournals(key);
    wx.removeStorageSync(key);
  }, enumerable: true, configurable: true, writable: true },
  setStorageSync: { value: (key,value) => {
    if (key === config.storageKey) {
      const old = wx.getStorageSync(key);
      if (old?.token !== value?.token || old?.customer?.id !== value?.customer?.id) clearJournals(key);
    }
    wx.setStorageSync(key,value);
  }, enumerable: true, configurable: true, writable: true }
});
const scenes=createSceneApi(config,transport.request,platform);
const responsibility=createResponsibilityApi(config,transport.request,platform);
function clearJournals(key){
  scenes.clearSceneSecrets();
  responsibility.clearResponsibilitySecrets();
  wx.removeStorageSync(key+':maincar');
  wx.removeStorageSync(key+':main-orders');
  wx.removeStorageSync(key+':scenes');
  wx.removeStorageSync(key+':subscriptions');
  wx.removeStorageSync(key+':customer-charges');
  wx.removeStorageSync(key+':responsibility');
  wx.removeStorageSync(key+':blind-box-requests');
  wx.removeStorageSync(key+':blind-box-allocations');
}
module.exports = {
  ...scenes,
  ...responsibility,
  ...createSubscriptionApi(config,transport.request,platform),
  ...createCustomerChargesApi(config,transport.request,platform),
  ...createLuxuryPointsApi(config,transport.request,platform),
  ...createBlindBoxCatalogueApi(config,transport.request,platform),
  ...createBlindBoxRequestApi(config,transport.request,platform),
  ...createBlindBoxAllocationApi(config,transport.request,platform),
  ...createBlindBoxRetentionApi(config,transport.request,platform),
  ...createDisclosureApi(config,transport.request,platform),
  ...createApi(config,transport.request,platform),
  ...createLuxuryApi(config,transport.request,platform),
  ...createMainCarOrdersApi(config,transport.request,platform),
  ...createMainCarApi(config,transport.request,platform)
};
