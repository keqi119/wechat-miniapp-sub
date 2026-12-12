function fail(message,code){return Object.assign(new Error(message),{code});}
function identifier(value){if(typeof value!=='string'||!value.trim()||value.length>200)throw fail('业务编号无效，请重新进入。','VALIDATION');return encodeURIComponent(value);}
function createTransport(config,platform){
 const actual=platform.getAccountInfoSync?.()?.miniProgram?.appId;
 if(actual&&actual!==config.appId)throw fail('当前小程序身份与独立入口配置不一致。','APP_ID_MISMATCH');
 function bind(options){
  if(!options.url?.startsWith(config.apiBase+'/api/'))throw fail('请求地址不属于独立平台。','CONFIG');
  const auth=/\/customer\/auth\/(wechat|sms\/login|wechat\/bind)$/.test(options.url);
  return {...options,header:{...options.header,'X-Miniapp-Appid':config.appId},...(auth?{data:{...options.data,appId:config.appId}}:{})};
 }
 return {request:options=>platform.request(bind(options)),uploadFile:options=>platform.uploadFile(bind(options)),downloadFile:options=>platform.downloadFile(bind(options))};
}
function packageView(row){
 if(!row?.id||![row.monthlyFeeAmount,row.depositAmount,row.months].every(Number.isSafeInteger)||row.monthlyFeeAmount<0||row.depositAmount<0||row.months<1)throw fail('套餐费用暂不可读取，请稍后刷新。','RESPONSE');
 const money=n=>'¥'+(n/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
 return {...row,monthlyFeeText:money(row.monthlyFeeAmount),depositText:money(row.depositAmount),vehicles:(row.vehicles||[]).map(v=>({...v})),mileageText:row.mileagePolicy?`每 ${row.mileagePolicy.quarterMonths} 个月 ${row.mileagePolicy.quarterAllowanceKm} 公里，不跨季度结转`:'里程条款以最终方案为准'};
}
function applicationPayload(input){
 identifier(input?.packageVersionId);
 if(input.preferencesNonbindingAccepted!==true)throw fail('请确认车型意向不构成车辆预订。','CONSENT_REQUIRED');
 if(!Array.isArray(input.preferredVehicleIds)||input.preferredVehicleIds.length>5||new Set(input.preferredVehicleIds).size!==input.preferredVehicleIds.length)throw fail('最多选择 5 个车型意向。','VALIDATION');
 input.preferredVehicleIds.forEach(identifier);
 if(!Array.isArray(input.consents)||!input.consents.length||input.consents.some(c=>!c.documentId||!Number.isInteger(c.version)||c.version<1))throw fail('请阅读并同意当前申请说明。','CONSENT_REQUIRED');
 return {packageVersionId:input.packageVersionId,preferredVehicleIds:[...input.preferredVehicleIds],preferencesNonbindingAccepted:true,consents:input.consents.map(c=>({documentId:c.documentId,version:c.version}))};
}
function createLuxuryApi(config,request,platform){
 const pendingKey=config.storageKey+':luxury-application';let pending=null;
 const session=()=>{const s=platform.getStorageSync(config.storageKey);return s?.token&&Date.parse(s.expiresAt)>Date.now()?s:null;};
 function currentPending(){const s=session();pending=pending||platform.getStorageSync(pendingKey);if(pending&&(!s||pending.owner!==s.token)){pending=null;platform.removeStorageSync(pendingKey);}return pending;}
 const cancelRunning=new Set();
 const cancellationKey=id=>config.storageKey+':luxury-cancel:'+identifier(id);
 function cancellation(id){const key=cancellationKey(id),value=platform.getStorageSync(key);if(value&&value.owner!==session()?.token){platform.removeStorageSync(key);return null;}return value||null;}
 async function call(method,path,data,auth=true){
  const s=auth?session():null;if(auth&&!s)throw fail('请先登录并完善资料。','AUTH_REQUIRED');
  return new Promise((resolve,reject)=>request({url:config.apiBase+'/api'+path,method,data,timeout:config.requestTimeout||15000,header:{Accept:'application/json','Content-Type':'application/json','X-Miniapp-Appid':config.appId,...(s?{Authorization:'Bearer '+s.token}:{})},success(response){
   if(s&&session()?.token!==s.token)return reject(fail('登录账户已变化，请重新读取。','SESSION_CHANGED'));
   if(response.statusCode>=200&&response.statusCode<300)return resolve(response.data);
   if(response.statusCode===401){platform.removeStorageSync(config.storageKey);pending=null;platform.removeStorageSync(pendingKey);}
   reject(Object.assign(fail(response.data?.error?.message||'读取失败，请刷新后重试。',response.data?.error?.code||'REQUEST_FAILED'),{statusCode:response.statusCode}));
  },fail(){reject(fail('网络连接中断，请按原申请重试。','NETWORK'));}}));
 }
 return {
  getLuxuryPackages:async(page=1)=>{const r=await call('GET','/public/luxury/packages',{page,pageSize:20},false);if(!Array.isArray(r?.items))throw fail('套餐列表响应无效。','RESPONSE');return {...r,items:r.items.map(packageView)};},
  getLuxuryPackage:async id=>packageView(await call('GET','/public/luxury/packages/'+identifier(id),undefined,false)),
  getLuxuryApplications:(page=1)=>call('GET','/customer/luxury/applications',{page,pageSize:20}),
  async getLuxuryApplication(id){const result=await call('GET','/customer/luxury/applications/'+identifier(id));if(result?.id!==id)throw fail('申请响应不匹配，请重新读取。','RESPONSE');const command=cancellation(id);if(command){if(result.status==='CANCELLED')platform.removeStorageSync(cancellationKey(id));else if(command.phase==='readback')throw fail('取消结果已保存，最新状态尚未核实，请重新读取。','RESPONSE');}return result;},
  getLuxuryCancellation(id){const value=cancellation(id);return value?{phase:value.phase,reason:value.body.reason,revision:value.body.revision}:null;},
  async cancelLuxuryApplication(id,input){
   if(cancelRunning.has(id))throw fail('取消请求处理中，请稍候。','BUSY');
   const s=session();if(!s)throw fail('请先登录。','AUTH_REQUIRED');const key=cancellationKey(id);let command=cancellation(id);
   if(!command){if(!Number.isInteger(input?.revision)||input.revision<0||typeof input.reason!=='string'||!input.reason.trim()||input.reason.trim().length>1000)throw fail('请填写取消原因，并重新核对当前申请版本。','VALIDATION');command={owner:s.token,phase:'unknown',body:{revision:input.revision,reason:input.reason.trim(),idempotencyKey:'luxury-cancel-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2)}};platform.setStorageSync(key,command);}
   if(command.phase==='readback')return command.receipt;
   cancelRunning.add(id);
   try{const result=await call('POST','/customer/luxury/applications/'+identifier(id)+'/cancel',command.body);if(result?.id!==id||result.status!=='CANCELLED')throw fail('取消响应尚未核实，请按原请求重试。','RESPONSE');command={...command,phase:'readback',receipt:result};platform.setStorageSync(key,command);return result;}
   catch(error){if(error.code==='SESSION_CHANGED'||error.statusCode>=400&&error.statusCode<500&&![408,429].includes(error.statusCode))platform.removeStorageSync(key);throw error;}
   finally{cancelRunning.delete(id);}
  },
  hasPendingLuxuryApplication:()=>!!currentPending(),
  async submitLuxuryApplication(input){
   const s=session();if(!s)throw fail('请先登录。','AUTH_REQUIRED');
   if(!currentPending()){pending={owner:s.token,body:{...applicationPayload(input),idempotencyKey:'luxury-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2)}};platform.setStorageSync(pendingKey,pending);}
   try{const result=await call('POST','/customer/luxury/applications',pending.body);if(!result?.id)throw fail('提交响应无法确认，请按原申请重试。','RESPONSE');pending=null;platform.removeStorageSync(pendingKey);return result;}
   catch(error){if(error.code==='SESSION_CHANGED'||error.statusCode>=400&&error.statusCode<500&&![408,429].includes(error.statusCode)){pending=null;platform.removeStorageSync(pendingKey);}throw error;}
  },
 };
}
module.exports={createTransport,createLuxuryApi,applicationPayload,packageView};
