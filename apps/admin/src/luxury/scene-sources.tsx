import {useCallback} from 'react';
import {directory,useRead} from './workspace';
import {carLabel,offersPath,type Car} from './models';
import {type Row} from './scene-models';
export function useDirectory<T>(path:string,permission:string){
 return useRead(useCallback(()=>directory<T>(path,permission),[path,permission]));
}
export function usePublishedOffers(){return useDirectory<Row>(offersPath+'?status=PUBLISHED','luxury.read');}
export function latestOffers(rows:Row[]){
 const versions=new Map<string,Row>();
 for(const r of rows){const key=r.offerId||r.id;if(!versions.has(key)||versions.get(key)!.version<r.version)versions.set(key,r);}
 return [...versions.values()].filter(v=>v.status==='PUBLISHED');
}
export const offerOptions=(rows:Row[])=>latestOffers(rows).map(o=>({value:o.id,label:o.title+' · v'+o.version}));
export type SceneCar=Car&{status:string;catalogPublished?:boolean;reservedOrderId?:string;holdId?:string};
export const carOptions=(cars:SceneCar[])=>cars.filter(v=>v.vin&&!v.virtualAcceptanceScopeId).map(v=>({value:v.id,label:carLabel(v)}));
