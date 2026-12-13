// One finger, one axis, one adjacent tab. Coordinates are in logical pixels.
function swipe(event){
 const origin=event?.touches?.length===1?event.touches[0]:null;
 let active=!!origin,axis=0;
 const cancel=()=>{active=false;};
 function track(point){
  if(!active||!point||point.identifier!==origin.identifier)return cancel();
  const dx=point.clientX-origin.clientX,dy=Math.abs(point.clientY-origin.clientY);
  const x=Math.abs(dx);
  if(!Number.isFinite(x+dy))return cancel();
  if(Math.max(x,dy)>=12){
   if(x<dy*1.55 || (axis && dx*axis<0))return cancel();
   if(!axis)axis=Math.sign(dx);
  }
  return x>=44 && x>=dy*1.55 ? -Math.sign(dx) : 0;
 }
 return {
  move(e){if(e.touches?.length!==1)cancel();else track(e.touches[0]);},
  cancel,
  end(e){
   const step=!e.touches?.length && e.changedTouches?.length===1 && track(e.changedTouches[0]);
   cancel();return step||0;
  },
 };
}
module.exports={swipe};
