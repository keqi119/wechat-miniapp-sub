import PDFDocument from 'pdfkit';
import {ensure} from '../common/errors';
import {useCjkFont} from '../contract/pdf-font';
import {buildConfirmationForms,selectConfirmationForm} from './confirmation-model';

export async function renderConfirmationForm(view:ReturnType<typeof buildConfirmationForms>,formId:string,expectedSourceHash:string,fontPath=process.env.CONTRACT_CJK_FONT_PATH):Promise<Buffer>{
 const form=selectConfirmationForm(view,formId,expectedSourceHash);ensure(fontPath,503,'CONFIRMATION_FONT_REQUIRED','当前未配置中文文书字体，请联系管理员');
 const doc=new PDFDocument({size:'A4',margins:{top:44,bottom:48,left:48,right:48},bufferPages:true,info:{Title:form.title+'（自动填表资料）',Author:'宁达订阅运营中台'}}),chunks:Buffer[]=[];
 const finished=new Promise<Buffer>((resolve,reject)=>{doc.on('data',(chunk:Buffer)=>chunks.push(chunk));doc.on('end',()=>resolve(Buffer.concat(chunks)));doc.on('error',reject);});
 useCjkFont(doc,fontPath);const width=doc.page.width-96;
 doc.fontSize(19).fillColor('#172033').text(form.title,{width,align:'center'}).moveDown(.5);
 doc.fontSize(10).fillColor('#555555').text(`${view.templateVersion} · ${form.instanceLabel} · ${form.missingCount?'有待补齐资料':'资料齐备'}`,{width,align:'center'}).moveDown(.6);
 doc.fontSize(9).fillColor('#8A4B18').text(view.notice,{width,lineGap:3}).moveDown(.7);
 doc.fontSize(9).fillColor('#555555').text(`订单编号：${view.orderId}\n生成时间：${new Date(view.generatedAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})}`,{width,lineGap:3}).moveDown(.3);doc.fontSize(7).text('资料版本：'+view.sourceHash,{width}).moveDown(.6);
 for(let index=0;index<form.rows.length;index++){
  const row=form.rows[index];if(doc.y>doc.page.height-145)doc.addPage();
  doc.fontSize(11).fillColor('#172033').text(`${index+1}. ${row.label}`,{width,paragraphGap:5});
  doc.fontSize(10).text(row.value,{width,lineGap:4,paragraphGap:5});
  if(row.missingHint)doc.fontSize(9).fillColor('#8A4B18').text('待核对：'+row.missingHint,{width,lineGap:3,paragraphGap:4});
  doc.fontSize(8).fillColor('#666666').text('来源：'+row.source,{width,lineGap:2,paragraphGap:10});
 }
 const range=doc.bufferedPageRange();for(let i=range.start;i<range.start+range.count;i++){doc.switchToPage(i);const margin=doc.page.margins.bottom;doc.page.margins.bottom=0;doc.fontSize(7).fillColor('#666666').text(`自动填表资料 · 未签署 | 第 ${i+1}/${range.count} 页 | 来源 ${view.sourceHash.slice(0,20)}`,48,doc.page.height-27,{width,align:'center',lineBreak:false});doc.page.margins.bottom=margin;}
 doc.end();return finished;
}
