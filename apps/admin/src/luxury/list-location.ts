import {useEffect,useState} from 'react';

// Filters are part of the history entry. Updating them must not create
// navigation entries or reset a workbench which is still mounted.
export function useListField<T extends string>(field:string,fallback:T,allowed?:readonly T[],enabled=true){
 const read=()=>{
  const raw=new URLSearchParams(window.location.hash.split('?')[1]).get(field);
  return enabled&&raw&&(!allowed||allowed.includes(raw as T))?raw as T:fallback;
 };
 const [value,setValue]=useState<T>(read);
 useEffect(()=>{
  if(!enabled)return;
  const restore=()=>setValue(read());
  window.addEventListener('hashchange',restore);
  return ()=>window.removeEventListener('hashchange',restore);
 },[field,enabled]);
 const update=(next:T)=>{
  setValue(next);
  if(!enabled)return;
  const [path,query]=window.location.hash.split('?'),params=new URLSearchParams(query);
  if(next===fallback||!next)params.delete(field);else params.set(field,next);
  window.history.replaceState(window.history.state,'',path+(params.size?'?'+params:''));
 };
 return [value,update] as const;
}
