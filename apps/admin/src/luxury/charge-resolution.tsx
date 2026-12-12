import {Command} from '../domain-ui';
import type {BusinessField} from '../domain-commands';
export const resolutionFields:BusinessField[]=[
 {key:'basis',label:'解决依据',kind:'select',required:true,choices:[{value:'THREE_PARTY_SETTLEMENT',label:'三方线下和解'},{value:'JUDGMENT',label:'已生效判决'},{value:'ARBITRATION',label:'已生效仲裁'}]},
 {key:'reference',label:'文书或和解编号',required:true},{key:'authority',label:'出具机构或和解签署方',required:true},{key:'effectiveAt',label:'实际生效时间（北京时间）',kind:'datetime-local',required:true},
 {key:'amount',label:'依据明确核定的金额（元）',kind:'money',required:true},{key:'evidenceFileIds',label:'完整解决依据',kind:'files',required:true},{key:'note',label:'处理说明',kind:'textarea',required:true}
];
export function ChargeResolution({path,row,after,annual=false}:{path:string;row:any;after:()=>Promise<void>;annual?:boolean}){
 return <>{row.resolution?<p>解决依据：{row.resolution.reference} · {row.resolution.reviewedAt?'已独立复核':'待独立复核'}</p>:null}
 {row.canResolve?<Command afterUpload={()=>{}} label={annual?'登记本版整体结算的解决依据':'登记线下争议解决依据'} path={path+'/resolve'} permission="luxury-settlements.write" revision={row.revision} fields={resolutionFields} build={v=>({...v,...(annual?{sourceHash:row.sourceHash}:{})})} after={after} note={annual?'依据须覆盖本版全部费用、保证金冲抵与退款金额；单项费用依据不能替代整体结算。':'上传完整有效依据，须经另一名财务独立复核。'}/>:null}
 {row.canReviewResolution?<Command afterUpload={()=>{}} label="独立复核解决依据" path={path+'/resolve-review'} permission="luxury-settlements.write" revision={row.revision} build={()=>annual?{sourceHash:row.sourceHash}:{}} after={after}/>:null}</>;
}
