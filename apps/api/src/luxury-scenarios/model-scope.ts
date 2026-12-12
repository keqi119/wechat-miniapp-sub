import {ensure} from '../common/errors';
import type {MainCarSnapshot} from '../luxury-maincar/policy';

/** Undefined is reserved for historical orders. A configured empty list never falls back to the shared catalogue. */
export function selectSceneOfferModels(allowed:string[]|undefined,offer:MainCarSnapshot):MainCarSnapshot|null{
 if(allowed===undefined)return offer;
 const models=offer.models.filter(model=>allowed.includes(model.id)&&offer.modelDefinitionIds.includes(model.id));
 if(!models.length)return null;
 const years=models.map(model=>model.modelYear??offer.yearMin);
 return {...offer,models,modelDefinitionIds:models.map(model=>model.id),yearMin:Math.min(...years),yearMax:Math.max(...years)};
}

export function requireSceneOfferModels(allowed:string[]|undefined,offer:MainCarSnapshot,vehicleModelId?:string){
 const selected=selectSceneOfferModels(allowed,offer);
 ensure(selected&&(vehicleModelId===undefined||selected.modelDefinitionIds.includes(vehicleModelId)),409,'SCENE_MODEL_NOT_ALLOWED','此场景车型不在本订单约定的可换用范围内');
 return selected;
}
