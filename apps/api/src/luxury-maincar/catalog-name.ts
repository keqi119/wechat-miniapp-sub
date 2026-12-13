import type {ModelSource} from './policy';

// A documented spelling correction, never a general fuzzy match on make/model text.
export function catalogName(model:ModelSource){
 return (model.brand==='法拉利'||model.brand==='Ferrari')&&model.name==='Portorfino'?'Portofino':model.name;
}
export function sameCatalogModel(current:ModelSource|undefined,frozen:ModelSource){
 return !!current&&!!frozen.id&&current.id===frozen.id&&current.brand===frozen.brand&&
  current.modelYear===frozen.modelYear&&catalogName(current)===catalogName(frozen);
}
export function retainFrozenSpelling(models:ModelSource[],saved:unknown){
 if(!Array.isArray(saved))return models;
 return models.map(model=>{
  const original=saved.find(entry=>entry&&entry.id===model.id);
  if(original?.name==='Portorfino'&&model.name==='Portofino'&&sameCatalogModel(model,original))
   return {...model,name:original.name};
  return model;
 });
}
