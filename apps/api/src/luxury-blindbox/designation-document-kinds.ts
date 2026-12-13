export const designationLabels={
 BLIND_BOX_DESIGNATED_RETURN:{role:'return',code:'B05',cross:false},
 BLIND_BOX_DESIGNATED:{role:'designated',code:'B04',cross:false},
 BLIND_BOX_CROSS_DESIGNATED:{role:'designated',code:'B04',cross:true},
 BLIND_BOX_DESIGNATED_LESSOR:{role:'crossLessor',code:'B03',cross:true},
} as const;
export type DesignationKind=keyof typeof designationLabels;
export function designationKind(kind:unknown):kind is DesignationKind{
 return typeof kind==='string'&&Object.hasOwn(designationLabels,kind);
}
export const crossDesignation=(kind:unknown)=>designationKind(kind)&&designationLabels[kind].cross;
export function designationKinds(cross:boolean,returning=false):DesignationKind[]{
 const kinds:DesignationKind[]=cross?['BLIND_BOX_CROSS_DESIGNATED','BLIND_BOX_DESIGNATED_LESSOR']:['BLIND_BOX_DESIGNATED'];
 if(returning)kinds.push('BLIND_BOX_DESIGNATED_RETURN');
 return kinds;
}
export const designationSubject='BLIND_BOX_DESIGNATION_SIGNING';
