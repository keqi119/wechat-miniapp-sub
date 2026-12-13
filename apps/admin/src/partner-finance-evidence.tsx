import {api} from './core';
import {endpoint} from './domain-ui';
import type {BusinessField} from './domain-commands';
import {hasPartnerCapability} from './partner-operations';
const capable=(key:string)=>hasPartnerCapability(api.session?.user,'partner.'+key);
const settlementBase='/admin/partner-settlements',ruleBase='/admin/partner-revenue-rules';
export const attachment=(ownerId:string,kind:'RULE'|'ACCOUNT'|'SETTLEMENT'|'PAYMENT'):BusinessField=>({downloadAllowed:capable(({RULE:'rules',ACCOUNT:'accounts',SETTLEMENT:'settlements',PAYMENT:'payments'}[kind])+'.read'),key:'evidenceFileIds',label:'核对依据',kind:'files',required:true,uploadPath:`${kind==='RULE'?ruleBase:settlementBase}/owners/${ownerId}/files`,uploadFields:{kind},filePath:`${kind==='RULE'?ruleBase:settlementBase}/owners/${ownerId}/files`});
export function FinanceFiles({ownerId,ids,rule=false,kind='settlements'}:{ownerId:string;ids:string[];rule?:boolean;kind?:string}){if(!capable((rule?'rules':kind)+'.read'))return null;return <div className="domain-links">{ids.map((id,i)=><a className="button" key={id} href={endpoint(`${rule?ruleBase:settlementBase}/owners/${ownerId}/files/${id}`)} target="_blank" rel="noreferrer">核对依据 {i+1}</a>)}</div>;}
