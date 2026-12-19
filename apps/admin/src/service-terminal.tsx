import {exactTime,yuan} from './partner-fixed-rent-model';

export type TerminalRent={line?:'MAINCAR';kind:'EXIT'|'EXPIRED';postHash:string;returnedFen:number;netFen:number;
 eligibleFen:number|null;excludedFen:number|null};
const amount=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0&&x<=2147483647;
const period=30*86400000;
export function validTerminalRent(t:TerminalRent,m:{state:string;grossFen:number;cashFen:number;usedMs:number;basisFen:number}){
 if(!t||!['EXIT','EXPIRED'].includes(t.kind)||typeof t.postHash!=='string'||!/^[a-f0-9]{64}$/.test(t.postHash)||
  !amount(t.netFen)||!amount(t.returnedFen)||t.kind==='EXPIRED'&&t.returnedFen!==0||
  t.netFen+t.returnedFen!==m.grossFen||m.grossFen!==m.cashFen||!Number.isSafeInteger(m.usedMs)||m.usedMs<=0||m.usedMs>=period)return false;
 if(t.line==='MAINCAR'&&t.kind==='EXIT'){
  const d=BigInt(period),unused=BigInt(m.grossFen)*(d-BigInt(m.usedMs));
  if(t.returnedFen!==Number((unused+d/2n)/d))return false;
 }
 if(m.state!=='READY')return m.state!=='INCOMPLETE'&&t.eligibleFen===null&&t.excludedFen===null;
 if(!amount(t.eligibleFen)||!amount(t.excludedFen)||t.eligibleFen+t.excludedFen!==t.netFen||t.eligibleFen<m.basisFen)return false;
 if(t.line==='MAINCAR'&&t.kind==='EXIT')return t.excludedFen===0&&t.eligibleFen===t.netFen;
 // The unserved interval is one separate row under largest remainder.
 const d=BigInt(period),n=BigInt(m.grossFen)*BigInt(m.usedMs);
 return t.eligibleFen<=Number((n+d-1n)/d)&&t.eligibleFen>=Math.min(t.netFen,Number(n/d));
}
export function TerminalFigures({t,usedMs}:{t:TerminalRent;usedMs:number}){
 return <div className="service-source">
  <span>{t.kind==='EXIT'?'提前解除':'到期结清'} · 实际用车 {exactTime(usedMs)} / 30 天</span>
  {t.returnedFen>0&&<span>已退订阅费 {yuan(t.returnedFen)}</span>}
  <span>净实收 {yuan(t.netFen)}</span>
  {t.excludedFen!==null&&t.excludedFen>0&&<span>未履约部分 {yuan(t.excludedFen)} 不参与分成</span>}
 </div>;
}
