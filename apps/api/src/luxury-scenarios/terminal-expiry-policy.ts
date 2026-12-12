export function isVerifiedNormalExpiry(custody:any,end:Date|null){
 if(!custody||!end)return false;
 if(custody.kind==='SCENE_RETURN')return custody.naturalExpiryAt instanceof Date&&+custody.naturalExpiryAt===+end&&+end<=Date.now();
 return custody.receivedAt>=end;
}

export function terminationAmountCase(pin:any,custody:any,record:any){
 if(!record||custody?.kind!=='SCENE_RETURN'||custody.terminalBasis!=='SCENE_REPLACEMENT_NATURAL_EXPIRY'||pin?.scope!=='ACTUAL_SERVICE'||record.facts.some((f:any)=>f.kind==='EFFECTIVE'))return record;
 const end=new Date(pin.periods.at(-1).endDate+'T00:00:00+08:00');
 return isVerifiedNormalExpiry(custody,end)?null:record;
}
