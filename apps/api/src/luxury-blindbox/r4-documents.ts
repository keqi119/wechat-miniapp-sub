import {privateRelease,releaseReader} from '../common/private-release';
import {blindBoxDocumentTypes} from './package-documents';
import {hash} from '../common/data';

export const blindBoxR4RuleVersion='BLIND_BOX_R4' as const;
const texts=privateRelease(Object.keys(blindBoxDocumentTypes) as Role[],
 'c212d25f0dd7abf1ff980b50ea2b4b8f755b96c1020877e0e9606a7c3513c4ba',releaseReader(__dirname));
export const blindBoxR4Texts=texts;
type Role=keyof typeof blindBoxDocumentTypes;
type TextSource={title:string;content:string};

export function matchesBlindBoxR4Document(role:Role,source:TextSource){
 const expected=texts[role];
 return source.title===expected.title&&source.content===expected.content;
}

/** Document-version hashes include the DB version. DOCX hashes identify the source release separately. */
export function matchesBlindBoxR4Ref(role:Role,ref:{type:string;version:number;contentHash:string}|undefined){
 if(!ref||ref.type!==blindBoxDocumentTypes[role])return false;
 const {title,content}=texts[role];
 return ref.contentHash===hash({type:ref.type,version:ref.version,title,content});
}
