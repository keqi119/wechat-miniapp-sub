import {blindBoxDocumentRoles, type BlindBoxPackageConfiguration} from './package-policy';

// Counts describe persisted selections only. Eligibility, signatures and
// available stock are checked separately against current sources in detail.
export function drawDraftSelection(config:BlindBoxPackageConfiguration,template:readonly {reference:number}[]){
 const rows=config.poolRows;
 // An older draft may include additional designated-only models outside the template.
 const chosen=new Map(config.poolMappings.map(row=>[row.reference,row.modelId]));
 const extra=new Set(config.designatedModelIds);
 for(const {reference} of template)extra.delete(chosen.get(reference)??'');
 return {
  selectedYears:rows?rows.filter(r=>!!r.modelId).length:template.filter(r=>chosen.has(r.reference)).length+extra.size,
  totalYears:rows?.length??(template.length+extra.size),
  selectedDocuments:blindBoxDocumentRoles.filter(role=>!!config.documents[role]).length,
  requiredDocuments:blindBoxDocumentRoles.length,
 };
}

export function drawEntryGates(env:NodeJS.ProcessEnv=process.env){
 return {
  catalog:env.LUXURY_BLIND_BOX_CATALOG_ENABLED==='true',
  transactions:env.LUXURY_BLIND_BOX_TRANSACTIONS_ENABLED==='true',
 };
}
