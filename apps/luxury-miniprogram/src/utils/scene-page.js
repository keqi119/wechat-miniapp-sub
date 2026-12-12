const api=require('../services/index');
const {load,go,confirm,loadSession,sameLoadSession}=require('./page');
function current(p,stamp){return !p._disposed&&sameLoadSession(stamp,loadSession());}
function sync(p){
 const stamp=loadSession();
 if(!sameLoadSession(p._owner,stamp)){
  p._owner=stamp;p._previewSeq=(p._previewSeq||0)+1;
  p.setData({...p.clean(),error:'',formError:'',busy:false,authenticated:!!stamp.token});
 }
 return stamp;
}
function loadScene(p,reader){
 sync(p);
 return load(p,async()=>{
  const result=await reader();return {...result,formError:''};
 }).finally(()=>{if(!p._disposed&&!sameLoadSession(p._owner,loadSession())){const next=sync(p);p.setData({error:next.token?'账户已切换，请重新读取。':'登录已失效，请重新登录。',authRequired:!next.token});}});
}
async function act(p,fn){
 const stamp=sync(p);
 if(p.data.busy||!stamp.token)return;
 p.setData({busy:true,formError:''});
 try{await fn(()=>current(p,stamp));}
 catch(e){if(current(p,stamp))p.setData({formError:e.message,pending:api.scenePending(p.key)});}
 finally{if(!p._disposed){
  if(!current(p,stamp)){const next=sync(p);p.setData({error:next.token?'账户已切换，请重新读取。':'登录已失效，请重新登录。',authRequired:!next.token});}
  p.setData({busy:false});
 }}
}
async function send(p,spec,caption,validate){
 return act(p,async live=>{
  if(caption&&!await confirm('请核对本次操作',caption))return;
  if(!live())return;
  if(validate)validate();
  const row=await api.sceneCommand(p.key,spec);
  if(!live())return;
  p.setData({pending:null});await p.afterWrite(row);
 });
}
function openScene(s){if(s)go('/pages/scene-order/index?id='+encodeURIComponent(s.id)+'&orderId='+encodeURIComponent(s.orderId));}
module.exports={api,loadScene,go,act,send,openScene,sync,current};
