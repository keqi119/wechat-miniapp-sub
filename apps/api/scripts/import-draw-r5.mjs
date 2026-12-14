// Only the approved, locally supplied release may materialize the ignored private file.
// No network, database, production publishing or signing.
import {createHash} from 'node:crypto';
import {existsSync,readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';
const root=resolve(process.argv[2]||'.');
const read=path=>readFileSync(join(root,path));
const digest=data=>createHash('sha256').update(data).digest('hex');
const manifest=read('SHA256清单.json');
assert.ok(digest(manifest)==='4913c276128d46cc8cfecd0422a4c031803df9e337513792c967d7a198bb7c5f','R5 manifest mismatch');
const checks=new Map(JSON.parse(manifest).map(entry=>[entry.path,entry.sha256]));
function verified(path){
 const raw=read(path);
 assert.ok(digest(raw)===checks.get(path),'R5 source digest mismatch');
 return raw.toString('utf8').replace(/^\uFEFF/,'');
}
const {documents,version}=JSON.parse(verified('交付清单.json'));
assert.equal(version,'R5');
const release={};
for(const [i,role] of ['subscription','allocation','crossLessor','designated','return','drawRules','settlement','handoverRules','notice'].entries()){
 const code=role==='notice'?'N01':'B0'+(i+1);
 const doc=documents.find(row=>row.id===code);
 const docxSha256=digest(read(doc.relative_path));
 assert.ok(doc.sha256===docxSha256&&docxSha256===checks.get(doc.relative_path),'R5 DOCX mismatch');
 const raw=verified('05_系统导入/'+code+(role==='notice'?'_文本.txt':'_合同文本.txt'));
 const content=role==='notice'?raw.trim():raw.split(/\r?\n/).filter(line=>line.trim()).map(line=>line.split('\t').join(' ｜ ')).join('\n');
 assert.ok(content.startsWith(doc.title)&&!content.includes('V1.9-R4'),'Invalid title or version');
 release[role]={code,title:doc.title,content,docxSha256};
}
assert.equal(release.subscription.content.match(/【/g).length,38);
const filename=new URL('../src/luxury-blindbox/r5-texts.json',import.meta.url);
const data=JSON.stringify(release);
if(existsSync(filename))assert.ok(readFileSync(filename,'utf8')===data,'Existing R5 release differs');
else writeFileSync(filename,data,{flag:'wx',mode:0o600});
console.log('R5',Object.keys(release).length,digest(data));
