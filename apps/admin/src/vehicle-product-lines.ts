export type ProductLine='STANDARD_SUBSCRIPTION'|'LUXURY_MAINCAR';
type VersionSource={businessKind?:string;status?:string;vehicleIds?:string[];modelDefinitionIds?:string[]};
export function vehicleProductLine(version:VersionSource):ProductLine|'UNCLASSIFIED'{return version.businessKind==='STANDARD_SUBSCRIPTION'||version.businessKind==='LUXURY_MAINCAR'?version.businessKind:'UNCLASSIFIED';}
export function vehicleProductVersions<T extends VersionSource>(versions:T[],line:ProductLine,vehicle:{id:string;modelDefinitionId?:string|null}|undefined):T[]{
 return versions.filter(version=>vehicle&&version.status==='PUBLISHED'&&vehicleProductLine(version)===line&&(version.vehicleIds?.includes(vehicle.id)||!!vehicle.modelDefinitionId&&version.modelDefinitionIds?.includes(vehicle.modelDefinitionId)));
}
