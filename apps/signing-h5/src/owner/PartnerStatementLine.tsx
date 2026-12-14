import type {ReactNode} from 'react';
import {partnerMoney,type VehicleStatement,type SettlementLine} from './partner-model';

function localTime(text:string){
 const time=Date.parse(text);
 if(!Number.isFinite(time))return '待核对';
 return new Date(time+8*3600000).toISOString().slice(0,-1).replace('T',' ').replace(/\.000$/,'').replace(/ (\d\d:\d\d):00$/,' $1');
}
function duration(ms:number){
 if(!Number.isSafeInteger(ms)||ms<0)return '待核对';
 if(!ms)return '0 天';
 const parts=[];
 for(const [size,unit] of [[86400000,'天'],[3600000,'小时'],[60000,'分钟'],[1000,'秒'],[1,'毫秒']] as const){
  if(ms>=size)parts.push(Math.floor(ms/size)+' '+unit);
  ms%=size;
 }
 return parts.join(' ');
}
const labels={SCENE:'原预约补差',EXTENSION:'签约延期补差',BASE:'基础月租',DESIGNATION:'指定换用',RETENTION:'原车留用',FIXED:'固定保底',
 FIXED_ADJUSTMENT:'固定保底更正',DESIGNATION_ADJUSTMENT:'指定租金调整'};
function Fact({label,children}:{label:string;children:ReactNode}){
 return <div><dt>{label}</dt><dd>{children}</dd></div>;
}

function Calculation({data:s}:{data:VehicleStatement}){
 if('monthlyAmountFen' in s)return <>
  <dl className="c04-facts">
   <Fact label="月保底">{partnerMoney(s.monthlyAmountFen)}</Fact>
   <Fact label="结算月份">{s.month} · {s.daysInMonth} 天</Fact>
   <Fact label="应计时长">{duration(s.payableMs)}</Fact>
   <Fact label="其中可供空置">{duration(s.vacantMs)}</Fact>
   <Fact label="暂停计付">{duration(s.suspendedMs)}</Fact>
   <Fact label="待核时长">{duration(s.reviewMs)}</Fact>
   {!!s.reviewMs&&<Fact label="待核上限">{partnerMoney(s.reviewCeilingFen)}</Fact>}
  </dl>
  {!!s.reviewMs&&<p className="fineprint">待核部分尚未计入应付。</p>}
 </>;
 const scene=s.kind==='SCENE'||s.kind==='EXTENSION';
 const adjusted=s.kind==='DESIGNATION_ADJUSTMENT';
 return <>
  <dl className="c04-facts">
   {s.kind==='BASE'&&<Fact label="使用期">第 {s.serviceMonth} 服务月</Fact>}
   {s.kind==='RETENTION'&&<Fact label="实际留用">{Number.isInteger(s.minutes)?s.minutes+' 分钟':duration(Math.round(s.minutes*60000))}</Fact>}
   {scene&&<>
    <Fact label="每日补差">{partnerMoney(s.dailyUpgradeFen)}</Fact>
    <Fact label={s.kind==='EXTENSION'?'延期天数':'原订天数'}>{s.days} 天</Fact>
    <Fact label="核定天数">{s.chargedDays} 天</Fact>
    {s.reductionFen>0&&<Fact label="补差冲减">{partnerMoney(s.reductionFen)}</Fact>}
   </>}
   <Fact label={adjusted?'原收款月':'收款月'}>{s.postedMonth}</Fact>
   <Fact label="原签比例">{s.rateBps/100}%</Fact>
   {adjusted&&<Fact label="调整前基数">{partnerMoney(s.previousBasisFen)}</Fact>}
   <Fact label={adjusted?'调整后基数':'分成基数'}>{partnerMoney(s.basisFen)}</Fact>
  </dl>
  {scene&&<>
   <p className="fineprint">仅按核定补差分成，不含服务费和运输费。</p>
   <div className="c04-period-title"><h5>{s.kind==='EXTENSION'?'延期计费区间':'原预约区间'}</h5><span>北京时间</span></div>
   <ol className="c04-periods"><li><div><time dateTime={s.scheduled.from}>{localTime(s.scheduled.from)}</time>
    <span>至</span><time dateTime={s.scheduled.to}>{localTime(s.scheduled.to)}</time></div></li></ol>
  </>}
  {(adjusted||s.kind==='DESIGNATION')&&<p className="fineprint">分成仅计指定租金，不含服务费和运输费。</p>}
  <div className="c04-period-title"><h5>{s.kind==='RETENTION'?'留用区间':scene?'本次实际用车':'履约区间'}</h5><span>北京时间</span></div>
  <ol className="c04-periods">{s.periods.map(p=><li key={p.from}>
   <div><time dateTime={p.from}>{localTime(p.from)}</time><span>至</span><time dateTime={p.to}>{localTime(p.to)}</time></div>
   {s.periods.length>1&&p.basisFen!==undefined&&p.partnerFen!==undefined&&<dl className="c04-facts">
    <Fact label="本段基数">{partnerMoney(p.basisFen)}</Fact><Fact label="本段应分">{partnerMoney(p.partnerFen)}</Fact>
   </dl>}
  </li>)}</ol>
 </>;
}

export function PartnerStatementLine({line,single}:{line:SettlementLine;single:boolean}){
 const s=line.summary;
 if(!s)return <div className="c04-line"><span>{line.explanation}</span><strong>{partnerMoney(line.payableAmount)}</strong></div>;
 const b=s.balance;
 return <details className="c04-vehicle" open={single}>
  <summary><span className="c04-identity"><strong>{s.plateNumber}</strong><small>{labels[s.kind]}{'sequence' in s?' · 第 '+s.sequence+' 次':''}</small></span>
   <strong className="c04-amount">{partnerMoney(line.payableAmount)}</strong></summary>
  <div className="c04-calculation">
   <p className="c04-agreement">{s.agreementNumber} <span>版本 {s.agreementVersion}</span></p>
   {'sequence' in s&&<dl className="c04-facts c04-comparison">
    <Fact label="调整前应付">{partnerMoney(s.previousFen)}</Fact>
    <Fact label="调整后应付">{partnerMoney(s.updatedFen)}</Fact>
   </dl>}
   <Calculation data={s}/>
   {b&&(!single||b.dueOn)&&<dl className="c04-facts c04-distribution">
    {!single&&<>
     <Fact label="本车已核付">{partnerMoney(b.paidFen)}</Fact>
     {!!b.offsetFen&&<Fact label="本车已抵销">{partnerMoney(b.offsetFen)}</Fact>}
     <Fact label="本车待付">{partnerMoney(b.unpaidFen)}</Fact>
    </>}
    {b.dueOn&&<Fact label="约定付款日">{b.dueOn}</Fact>}
   </dl>}
  </div>
 </details>;
}
