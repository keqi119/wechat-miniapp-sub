const LEGACY_APP_ID='wxb5115e5a5f70f1b1';
const registered=require('../registered-app.json');
function validateConfig({appId=process.env.LUXURY_MINIPROGRAM_APP_ID??registered.appId,apiBase=process.env.LUXURY_MINIPROGRAM_API_BASE||'https://api.evsub.ndacar.com'}={}){
 if(!/^wx[0-9a-f]{16}$/.test(appId||'')||appId===LEGACY_APP_ID||appId!==registered.appId)throw Error('LUXURY_MINIPROGRAM_APP_ID must match the registered luxury application.');
 if(apiBase!=='https://api.evsub.ndacar.com')throw Error('Luxury production must use the approved independent HTTPS API.');
 return {mode:'api',appId,apiBase,storageKey:'luxury-subscription:'+appId+':customer-session:v1',requestTimeout:15000,customerServiceTelephone:require('../../miniprogram/src/config.js').customerServiceTelephone};
}
module.exports={validateConfig};
