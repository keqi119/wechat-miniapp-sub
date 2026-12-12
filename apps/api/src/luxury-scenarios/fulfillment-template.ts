import {ensure} from '../common/errors';
import {hash} from '../common/data';
import {sceneTemplateType,isSceneTemplateType,validateSceneTemplateContent} from './scene-template';

export type SceneTemplateRef={schema?:string;documentId:string;version:number;contentHash:string;mainOwnerId:string;sceneOwnerId:string};
export function sceneBody(template:any,kind:string,ref?:SceneTemplateRef){
 ensure(kind==='VEHICLE_SWAP'&&ref&&ref.mainOwnerId&&ref.mainOwnerId===ref.sceneOwnerId,409,'SCENE_PARTY_SCOPE_REQUIRED','该场景须有覆盖实际全部出租方的签署');
 const type=ref.schema??sceneTemplateType;
 ensure(isSceneTemplateType(type)&&template?.id===ref.documentId&&template.type===type&&template.version===ref.version&&['PUBLISHED','RETIRED'].includes(template.status)&&Number.isSafeInteger(template.version)&&template.version>0&&template.confirmedBy?.trim()&&template.confirmedAt&&template.publishedAt&&template.publishedAt>=template.confirmedAt&&hash(template.content)===ref.contentHash,409,'SCENE_TEMPLATE_REQUIRED','专用正文与已确认版本不符');
 return validateSceneTemplateContent(template.content,type).body;
}
