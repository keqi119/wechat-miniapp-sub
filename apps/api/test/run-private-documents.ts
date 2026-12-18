import {spawnSync} from 'node:child_process';
import {missingDocuments,type DocumentGroup} from './private-documents';

const suites={
 maincarR7:['maincar-release-private','maincar-r4','maincar-first-order-db','maincar-customer-closure-db','maincar-customer-exit-db'],
 drawFlex:['luxury-blindbox-r5-release'],
 launch:['luxury-blindbox-launch','luxury-blindbox-package-controller'],
 maincar:['maincar-monthly-journey-db','maincar-r4','maincar-segmented-product','luxury-daily-rent-journey-db','luxury-points-financial-sources-db'],
 blindbox:['allocation-signing','initial-db','initial-policy','initial-signing','package-db','package-policy','r4-contract','r4-fields','r4-registration','retention-policy'].map(name=>'luxury-blindbox-'+name),
 legacy:['luxury-contract'],
 v03:['luxury-v04-template-drafts','luxury-v04-legal-http-db'],
 v04:['luxury-v04-template-drafts','luxury-v04-legal-http-db'],
 cooperation:['cooperation-dispatch'],
} satisfies Record<DocumentGroup,string[]>;

// This command is strict: the public skip path cannot satisfy private CI.
// It never enables database tests or changes the configured database.
const groups=process.argv.slice(2);
if(!groups.length)groups.push(...Object.keys(suites));
if(groups.some(group=>!Object.hasOwn(suites,group)))throw Error('Expected groups: '+Object.keys(suites).join(', '));
if(groups.includes('v03')||groups.includes('v04'))groups.push('v03','v04');
if(groups.includes('blindbox'))groups.push('launch');
if(groups.includes('maincarR7')||groups.includes('maincar'))groups.push('maincar','maincarR7');
const selected=[...new Set(groups)] as DocumentGroup[];
const missing=missingDocuments(...selected);
if(missing){
 console.error(missing);
 process.exitCode=1;
}else{
 const files=[...new Set(selected.flatMap(group=>suites[group]))].map(name=>'test/'+name+'.test.ts');
 const result=spawnSync(process.execPath,['--import','tsx','--test','--test-concurrency=1',...files],{
  stdio:'inherit',env:{...process.env,REQUIRE_PRIVATE_DOCUMENTS:'1',TSX_DISABLE_CACHE:'1'},
 });
 if(result.error)throw result.error;
 process.exitCode=result.status??1;
}
