type VehicleLabel={title:string;brand:string;model:string};
type ModelLabel={brand:string;name:string;modelYear?:number|null};
const compact=(value:string)=>value.replace(/\s+/g,'').toLowerCase();

/** Only regenerate recognisable model labels. Fleet nicknames are independent of the model title. */
export function currentVehicleLabel(vehicle:VehicleLabel,definition?:ModelLabel|null){
 const {title,brand,model}=vehicle;
 if(!definition?.brand||!definition.name)return {title,brand,model};
 const next={brand:definition.brand,model:definition.name};
 if(!title||!brand||!model)return {...next,title};
 const match=title.trim().match(/^((?:19|20|21)\d{2}\s*款\s*)?(.*)$/u);
 if(!match)return {...next,title};
 const body=compact(match[2]);
 const prefixed=body===compact(brand+model);
 if(!prefixed&&body!==compact(model))return {...next,title};
 const year=match[1]&&definition.modelYear?definition.modelYear+'款 ':match[1]||'';
 if(brand===next.brand&&model===next.model&&(!match[1]||!definition.modelYear||parseInt(match[1],10)===definition.modelYear))
  return {...next,title};
 return {...next,title:year+(prefixed?next.brand+' ':'')+next.model};
}
