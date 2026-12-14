import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {privateRelease} from '../common/private-release';
import {ensure} from '../common/errors';
import {hash} from '../common/data';
import {blindBoxDocumentTypes,drawFlexDocumentTypes} from './package-documents';
import {blindBoxR4RuleVersion,blindBoxR4Texts} from './r4-documents';
import {flexRule} from './flex-policy';

type Role=keyof typeof blindBoxDocumentTypes;
type Ref={type:string;version:number;contentHash:string};
type Source={title:string;content:string};
const roles=Object.keys(drawFlexDocumentTypes) as Role[];
export const blindBoxR5Texts=privateRelease<Role|'notice'>([...roles,'notice'],
 'd9f6985238bae9fa933318107ab517664d0607e83eef350e60bce076ace562e1',()=>readFileSync(join(__dirname,'r5-texts.json'),'utf8'),'R5');

export const drawRules=[blindBoxR4RuleVersion,flexRule] as const;
export function isDrawRule(rule:unknown):rule is typeof drawRules[number]{
 return rule===blindBoxR4RuleVersion||rule===flexRule;
}

export function drawRelease(rule:string){
 ensure(isDrawRule(rule),409,'DRAW_RELEASE','订阅规则版本无法核实');
 const types=rule===flexRule?drawFlexDocumentTypes:blindBoxDocumentTypes;
 const texts=rule===flexRule?blindBoxR5Texts:blindBoxR4Texts;
 return {
  types,texts,rule,
  matches(role:Role,doc:Source){
   const expected=texts[role];
   return expected.title===doc.title&&expected.content===doc.content;
  },
  matchesRef(role:Role,ref:Ref|undefined){
   if(!ref||ref.type!==types[role])return false;
   const {title,content}=texts[role];
   return ref.contentHash===hash({type:ref.type,version:ref.version,title,content});
  },
 };
}

export function releaseByType(role:Role,type:unknown){
 return type===drawFlexDocumentTypes[role]?drawRelease(flexRule):
  type===blindBoxDocumentTypes[role]?drawRelease(blindBoxR4RuleVersion):null;
}
