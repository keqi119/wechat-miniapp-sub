// A missing or temporarily unavailable capsule must not interrupt page loading.
function syncDriveInset(){
 const device=typeof wx==='undefined'?{}:wx;
 let status=20,bottom=0;
 try{
  const height=device.getWindowInfo?.()?.statusBarHeight;
  if(Number.isFinite(height)&&height>0)status=height;
 }catch(_){}
 try{
  const edge=device.getMenuButtonBoundingClientRect?.()?.bottom;
  if(Number.isFinite(edge)&&edge>0)bottom=edge;
 }catch(_){}
 const driveTop=Math.max(status+44,bottom+8);
 if(this.data.driveTop!==driveTop)this.setData({driveTop});
}
module.exports={syncDriveInset};
