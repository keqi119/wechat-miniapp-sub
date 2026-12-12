export const allocationDocumentLabels={
 BLIND_BOX_ALLOCATION:{role:'allocation',code:'B02'},
 BLIND_BOX_CROSS_ALLOCATION:{role:'allocation',code:'B02'},
 BLIND_BOX_CROSS_LESSOR:{role:'crossLessor',code:'B03'},
} as const;
export type AllocationDocumentKind=keyof typeof allocationDocumentLabels;
export const allocationDocumentKind=(kind:unknown):kind is AllocationDocumentKind=>
 typeof kind==='string'&&Object.hasOwn(allocationDocumentLabels,kind);
export const isFourPartyAllocation=(kind:unknown)=>kind==='BLIND_BOX_CROSS_ALLOCATION'||kind==='BLIND_BOX_CROSS_LESSOR';
export function allocationDocumentKinds(originalLessorId:string,actualLessorId:string):AllocationDocumentKind[]{
 return originalLessorId===actualLessorId?['BLIND_BOX_ALLOCATION']:['BLIND_BOX_CROSS_ALLOCATION','BLIND_BOX_CROSS_LESSOR'];
}
