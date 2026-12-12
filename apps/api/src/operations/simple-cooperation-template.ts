import {ensure} from '../common/errors';

export const simpleCooperationDocumentType='ELECTRONIC_SIMPLE_COOPERATION';

export function validateSimpleCooperationTemplateBody(content:string){
 const body=content.trim();
 ensure(body&&!/^[\[{"\x60]/.test(body),409,'SIMPLE_COOPERATION_TEMPLATE_INVALID','请填写车辆合作协议的纯文本正文');
 ensure(!/\{\{|\}\}|待补齐|待填写/.test(body),409,'SIMPLE_COOPERATION_TEMPLATE_INVALID','正文含待补充内容或模板占位符，请完成后保存');
 return body;
}
