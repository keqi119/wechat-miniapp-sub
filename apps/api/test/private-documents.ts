import {statSync} from 'node:fs';

const files={
 drawFlex:'../src/luxury-blindbox/r5-texts.json',
 launch:'../src/luxury-blindbox/approved-launch.json',
 maincar:'../src/luxury-maincar/r4-texts.json',
 maincarR7:'../src/luxury-maincar/r7-texts.json',
 maincarR8:'../src/luxury-maincar/r8-texts.json',
 orderNotice:'../src/luxury-maincar/order-notice-r8.json',
 blindbox:'../src/luxury-blindbox/r4-texts.json',
 legacy:'../../../docs/legal/drafts/luxury-20261124/subscription-template.json',
 v03:'../../../docs/legal/drafts/luxury-maincar-segmented-20261203/review-documents.json',
 v04:'../../../docs/legal/drafts/luxury-maincar-v04-20261203/review-documents.json',
 cooperation:'../../../docs/legal/drafts/ninda/simple-vehicle-cooperation-v1.txt',
} as const;
export type DocumentGroup=keyof typeof files;

// Only an absent file may skip a dependent test. Invalid files still hit the
// production loader, including its exact release hash and required keys.
export function missingDocuments(...groups:DocumentGroup[]){
 const missing=groups.filter(group=>!statSync(new URL(files[group],import.meta.url),{throwIfNoEntry:false}));
 if(!missing.length)return false;
 const reason='Missing private document fixtures: '+missing.join(', ')+'. Run npm run test:private with the approved files.';
 if(process.env.REQUIRE_PRIVATE_DOCUMENTS==='1')throw Error(reason);
 return reason;
}
