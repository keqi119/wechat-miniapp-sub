/** JSON original-file references coexist with legacy fileIds without changing stored historical versions. */
export const simpleCooperationFileWhere=(fileId:string)=>({OR:[{fileIds:{has:fileId}},{electronicTerms:{path:['sourceFiles'],array_contains:[{fileId}]}}]});
