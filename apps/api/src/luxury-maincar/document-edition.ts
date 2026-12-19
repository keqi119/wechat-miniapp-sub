// The six template types are stable across editions. Persist the exact edition
// on new snapshots and never infer it from which templates happen to be live.
export type MainCarEdition='R4'|'R7'|'R8';
export function hasMainCarBundle(value:unknown):value is MainCarEdition{
 return value==='R4'||value==='R7'||value==='R8';
}
