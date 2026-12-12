export type CalendarDateSets={holidayDates:string[];workingDates:string[];closedDates:string[]};
export type CalendarMark='holidayDates'|'workingDates'|'closedDates'|'clear';
export function isCalendarDate(value:string){return /^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;}
export function monthIndex(value:string){return Number(value.slice(0,4))*12+Number(value.slice(5,7))-1;}
export function monthLabel(index:number){return `${Math.floor(index/12)}年${index%12+1}月`;}
export function monthDays(index:number):(string|null)[]{
 const prefix=String(Math.floor(index/12)).padStart(4,'0')+'-'+String(index%12+1).padStart(2,'0'),first=new Date(prefix+'-01T00:00:00Z');
 const cells:(string|null)[]=Array((first.getUTCDay()+6)%7).fill(null);
 for(let day=1;day<=31;day++){const value=prefix+'-'+String(day).padStart(2,'0');if(isCalendarDate(value))cells.push(value);}
 while(cells.length%7)cells.push(null);
 return cells;
}
export function markedDateLabel(value:string,sets:CalendarDateSets){return value+'，'+([sets.holidayDates.includes(value)?'法定假日':'',sets.workingDates.includes(value)?'补班日':'',sets.closedDates.includes(value)?'工作日休息':''].filter(Boolean).join('、')||'未标记');}
/** Validate the complete range first: a conflicting day must never partially change a selection. */
export function markCalendarDates(sets:CalendarDateSets,mark:CalendarMark,start:string,end:string,fromDate:string,throughDate:string):CalendarDateSets{
 if(![start,end,fromDate,throughDate].every(isCalendarDate)||fromDate>throughDate)throw Error('请先填写有效的日历覆盖区间');
 const first=start<end?start:end,last=start<end?end:start;
 if(first<fromDate||last>throughDate)throw Error('只能标记覆盖区间内的日期');
 const days:string[]=[];
 for(let time=Date.parse(first+'T00:00:00Z');time<=Date.parse(last+'T00:00:00Z');time+=86400000)days.push(new Date(time).toISOString().slice(0,10));
 const toggleOff=days.length===1&&mark!=='clear'&&sets[mark].includes(start);
 if(mark!=='clear'&&!toggleOff){
  const conflict=days.find(d=>mark==='workingDates'?(sets.holidayDates.includes(d)||sets.closedDates.includes(d)):sets.workingDates.includes(d));
  if(conflict)throw Error(`${conflict} 已有${mark==='workingDates'?'放假或休息':'补班'}标记，请先选择“清除标记”处理，再重新标注。`);
 }
 const result:CalendarDateSets={holidayDates:[...sets.holidayDates],workingDates:[...sets.workingDates],closedDates:[...sets.closedDates]};
 for(const key of ['holidayDates','workingDates','closedDates'] as const){
  const values=new Set(result[key]);
  if(mark==='clear'||toggleOff&&mark===key)days.forEach(d=>values.delete(d));
  else if(mark===key)days.forEach(d=>values.add(d));
  result[key]=[...values].sort();
 }
 return result;
}
