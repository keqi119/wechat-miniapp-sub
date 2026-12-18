import PDFDocument from 'pdfkit';
import {useCjkFont} from '../contract/pdf-font';
import {ensure} from '../common/errors';
import {NINDA_PLATFORM_LEGAL_ENTITY} from '../common/platform-legal-entity';
import type {SignerRole} from './types';
import type {ElectronicPosition} from './provider';

// Only printable data crosses the worker boundary. Do not import the database,
// provider, application configuration or a complete signing snapshot here.
export type PrivateLayout={
 title:string;number:string;version:number;body:string;usageAppendix?:string;
 signers:{name?:string|null;role:SignerRole;subjectType?:string;label:string;details:string}[];
 sections:{title:string;rows:{label:string;value:string}[]}[];
 attachments:{title:string;body:string}[];
};
type StructuredLayout={
 attach:(doc:PDFKit.PDFDocument)=>void;
 draw?:(doc:PDFKit.PDFDocument,width:number,prose:(s:string)=>void)=>void;
 signatureNotes:string[];
 virtualNotice?:string;
};

export async function layoutPrivatePdf(model:PrivateLayout,fontPath?:string,structured?:StructuredLayout){
 ensure(fontPath,503,'CJK_FONT_REQUIRED','电子协议中文字体未配置');
 const doc=new PDFDocument({size:'A4',margins:{top:48,bottom:48,left:48,right:48},bufferPages:true,info:{Title:model.title,Author:NINDA_PLATFORM_LEGAL_ENTITY}}),chunks:Buffer[]=[];
 const ready=new Promise<Buffer>((resolve,reject)=>{doc.on('data',(c:Buffer)=>chunks.push(c));doc.on('end',()=>resolve(Buffer.concat(chunks)));doc.on('error',reject);});
 useCjkFont(doc,fontPath);const width=doc.page.width-96;let page=0;doc.on('pageAdded',()=>page++);
 structured?.attach(doc);
 const heading=(title:string)=>{if(doc.y>doc.page.height-140)doc.addPage();doc.fontSize(12).fillColor('#1f2937').text(title,{width,paragraphGap:8}).moveDown(.2);};
 const prose=(content:string)=>{
  const lines=content.split(/\r?\n/);for(let i=0;i<lines.length;i++){
   const line=lines[i].trim();if(!line){doc.moveDown(.35);continue;}
   const isHeading=/^(?:#{1,6}\s|第[一二三四五六七八九十百0-9]+条|[一二三四五六七八九十]+[、\s])/.test(line),text=line.replace(/^#{1,6}\s+/,''),size=isHeading?12:10;
   doc.fontSize(size);const height=doc.heightOfString(text,{width,lineGap:4});
   const next=isHeading?lines.slice(i+1).find(v=>v.trim())||'':'';
   const reserve=isHeading?height+Math.min(110,doc.fontSize(10).heightOfString(next,{width,lineGap:4}))+15:Math.min(height,doc.page.height-120);
   if(doc.y+reserve>doc.page.height-48)doc.addPage();
   doc.fontSize(size).fillColor('#222222').text(text,{width,lineGap:4,paragraphGap:isHeading?7:5});
  }
 };
 if(structured?.draw)structured.draw(doc,width,prose);
 else{
 doc.fontSize(19).text(model.title,{align:'center',width}).moveDown(.6).fontSize(9).fillColor('#555555').text(`协议编号：${model.number}    文件版本：${model.version}`,{width,align:'center'}).moveDown(1);
 heading('当事人信息');for(const signer of model.signers)doc.fontSize(10).fillColor('#222222').text(`${signer.label}：${signer.details}`,{width,lineGap:4,paragraphGap:7});
 for(const section of model.sections){heading(section.title);for(const row of section.rows)doc.fontSize(10).fillColor('#222222').text(`${row.label}：${row.value}`,{width,lineGap:4,paragraphGap:7});}
 heading('协议正文');prose(model.body);
 for(const attachment of model.attachments){
  doc.addPage();heading(attachment.title);prose(attachment.body);
 }
 if(model.usageAppendix){heading('里程使用规则附件');prose(model.usageAppendix);}
 }
 // A dedicated page guarantees three large, non-overlapping, fully visible seal areas.
 doc.addPage();heading('电子签署页');doc.fontSize(9).fillColor('#555555').text('本签署页与前述正文及明细构成完整协议。各方核对全文后，通过本人实名账号签署；企业自动用印须具备有效授权。',{width,lineGap:4}).moveDown(1);
 for(const note of structured?.signatureNotes??[])prose(note);
 const positions:Partial<Record<SignerRole,ElectronicPosition[]>>={};
 for(const signer of model.signers){
  const height=signer.subjectType==='ENTERPRISE'?150:90;const y=doc.y;
  if(y+height+48>doc.page.height-48)doc.addPage();
  const top=doc.y;doc.fontSize(10).fillColor('#222222').text(`${signer.label}：${signer.name}`,48,top,{width,lineGap:3});
  const boxY=doc.y+8,boxX=doc.page.width-48-190;
  doc.lineWidth(.5).strokeColor('#cbd5e1').rect(boxX,boxY,190,height).stroke();doc.fontSize(9).fillColor('#777777').text(signer.subjectType==='ENTERPRISE'?'企业电子签章':'本人电子签名',48,boxY+12,{width:width-215});
  positions[signer.role]=[{pagenum:page,x:Math.round((boxX+95)/doc.page.width*800*100)/100,y:Math.round((boxY+height/2)/doc.page.height*1131*100)/100}];doc.y=boxY+height+20;
 }
 const range=doc.bufferedPageRange();ensure(range.count<=100,409,'ELECTRONIC_DOCUMENT_TOO_LONG','电子协议页数过多，请核对明细');
 for(let i=0;i<range.count;i++){doc.switchToPage(i);doc.page.margins.bottom=0;if(structured?.virtualNotice)doc.fontSize(8).fillColor('#8b1a1a').text(structured.virtualNotice,48,doc.page.height-42,{width,align:'center',lineBreak:false});doc.fontSize(7).fillColor('#777777').text(`${model.number} · 第 ${i+1} / ${range.count} 页 · 版本 ${model.version}`,48,doc.page.height-27,{width,align:'center',lineBreak:false});}
 doc.end();const buffer=await ready;ensure(buffer.length<=20*1024*1024,409,'ELECTRONIC_DOCUMENT_TOO_LARGE','电子协议超过渠道文件大小限制');return{buffer,positions,pageCount:range.count};
}
