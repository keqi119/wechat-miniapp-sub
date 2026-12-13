import {api,can} from '../core';
import {Command} from '../domain-ui';

const names={BLIND_BOX_DESIGNATED:'B04 指定换用确认单',BLIND_BOX_CROSS_DESIGNATED:'B04 指定换用确认单',
 BLIND_BOX_DESIGNATED_RETURN:'B05 返程与恢复保障',
 BLIND_BOX_DESIGNATED_LESSOR:'B03 指定换用跨出租方确认单',
 BLIND_BOX_ALLOCATION:'B02 配车确认单',BLIND_BOX_CROSS_ALLOCATION:'B02 跨出租方配车确认单',BLIND_BOX_CROSS_LESSOR:'B03 跨出租方确认单'};
type Kind=keyof typeof names;
type Task={kind:Kind;id:string;status:string;revision:number};
export type AllocationDocumentsRow={id:string;revision:number;requiredDocuments?:Kind[];documents?:Task[]};
const labels:Record<string,string>={PREPARED:'待发起',SIGNING:'签署中',SIGNED:'已签待归档',FILING:'归档中',ARCHIVING:'归档中',ARCHIVED:'已归档',
 WITHDRAWN:'已撤回',DECLINED:'已拒签',EXPIRED:'已过期',RETIRED:'已停用'};
export function AllocationDocuments({row,write,refresh}:{row:AllocationDocumentsRow;write:boolean;refresh:()=>void}){
 const writable=write&&can(api.session?.user.permissions??[],'electronic-documents.write');
 return <>{(row.requiredDocuments??[]).map(kind=>{
  const doc=row.documents?.find(d=>d.kind===kind);
  const closed=doc&&['WITHDRAWN','DECLINED','EXPIRED','RETIRED'].includes(doc.status);
  return <span key={kind}>{names[kind]} · {doc?labels[doc.status]??'待核对':'待生成'}{' '}
   {writable&&(!doc||closed)&&<Command label={'生成 '+names[kind]} path="/admin/electronic-documents/prepare" permission="electronic-documents.write"
    revision={row.revision} build={()=>({kind,resourceId:row.id})} after={refresh} presentation="drawer"/>}
   {writable&&doc?.status==='PREPARED'&&<Command label={'发起 '+names[kind]+' 签署'} path={'/admin/electronic-documents/'+encodeURIComponent(doc.id)+'/start'}
    permission="electronic-documents.write" revision={doc.revision} after={refresh} presentation="drawer"/>}
   {writable&&doc&&['SIGNING','SIGNED','FILING','ARCHIVING'].includes(doc.status)&&<Command label={'刷新 '+names[kind]+' 签署进度'}
    path={'/admin/electronic-documents/'+encodeURIComponent(doc.id)+'/sync'} permission="electronic-documents.write" revision={doc.revision} after={refresh}/>}
  </span>;
 })}</>;
}
