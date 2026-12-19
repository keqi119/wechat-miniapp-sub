import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {hash} from './data';
import {ensure} from './errors';

type Text={code:string;title:string;content:string;docxSha256:string};
export const releaseReader=(directory:string,file:'r4-texts.json'|'r7-texts.json'|'r8-texts.json'='r4-texts.json')=>()=>readFileSync(join(directory,file),'utf8');

// Public builds may omit business documents. Validate the entire private release
// on first use, before exposing a single entry to any signing or publishing flow.
export function privateRelease<K extends string>(keys:readonly K[],digest:string,read:()=>string,version:'R4'|'R5'|'R7'|'R8'='R4'){
 let verified:Record<K,Text>|undefined;
 function load(key:K){
  if(!verified){
   let data:Record<K,Text>|undefined;
   try{data=JSON.parse(read());}catch{/* Keep contents and filesystem paths out of the error. */}
   ensure(data&&hash(data)===digest&&keys.every(k=>data[k]?.content&&data[k]?.docxSha256),
    409,`LUXURY_${version}_UNAVAILABLE`,`本环境缺少完整的核定文书或版本不符，请先核对 ${version} 文件包`);
   for(const role of keys)Object.freeze(data[role]);
   verified=data;
  }
  return verified[key];
 }
 const files={} as Record<K,Text>;
 for(const key of keys)Object.defineProperty(files,key,{enumerable:true,get:()=>load(key)});
 return Object.freeze(files);
}
