export function legalBody(content:string):string{
 try{const parsed:unknown=JSON.parse(content);if(typeof parsed==='string')return parsed;if(parsed&&typeof parsed==='object'&&!Array.isArray(parsed)&&typeof (parsed as {body?:unknown}).body==='string')return (parsed as {body:string}).body;
 const v=parsed as any,c=v?.calendar;
 if(v?.schema==='LUXURY_SCENE_SCHEDULING_V2'&&c&&['holidayDates','workingDates','closedDates'].every(k=>Array.isArray(c[k])&&c[k].every((d:unknown)=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)))&&typeof c.holidaySource?.title==='string'&&typeof c.holidaySource?.url==='string'&&v.scarcityByOfferVersion&&typeof v.scarcityByOfferVersion==='object')return [
 '恢复时限与预约日历',`覆盖日期：${c.fromDate} 至 ${c.throughDate}`,`官方通知：${c.holidaySource.title}`,`通知链接：${c.holidaySource.url}`,
 '主驾恢复按7个自然日累计，以下放假日期暂停计时；普通周末照常计入。',`暂停恢复计时的放假日期：${c.holidayDates.join('、')||'本覆盖区间未列放假日期'}`,
 `预约工作日补班日期：${c.workingDates.join('、')||'无'}`,`预约工作日休息日期：${c.closedDates.join('、')||'无'}`,
 `适用场景车型版本：${Object.keys(v.scarcityByOfferVersion).length} 个；其中稀缺车型 ${Object.values(v.scarcityByOfferVersion).filter(Boolean).length} 个。`,
 '稀缺车型至少提前7个自然日预约，普通车型至少提前3个工作日预约。启用前应逐项核对完整覆盖期间及官方通知。'
 ].join('\n\n');
 }catch{/* Plain text templates are supported as stored. */}
 return content;
}
type LegalBlock={kind:'heading'|'clause'|'paragraph';text:string}|{kind:'table';text:string;headers:string[];rows:string[][]};
const cells=(line:string)=>line.replace(/^\||\|$/g,'').split(/(?<!\\)\|/).map(cell=>cell.trim().replace(/\\\|/g,'|'));
export function legalBlocks(body:string):LegalBlock[]{
 const lines=body.replace(/\r\n?/g,'\n').split('\n').map(line=>line.trim()),blocks:LegalBlock[]=[];
 for(let index=0;index<lines.length;index++){
  const line=lines[index];if(!line)continue;
  if(line.startsWith('|')&&lines[index+1]?.startsWith('|')&&cells(lines[index+1]).every(cell=>/^:?-{3,}:?$/.test(cell))){
   const headers=cells(line),rows:string[][]=[];
   if(headers.length===cells(lines[index+1]).length){index++;while(lines[index+1]?.startsWith('|')&&cells(lines[index+1]).length===headers.length)rows.push(cells(lines[++index]));blocks.push({kind:'table',text:line,headers,rows});continue;}
  }
  const heading=/^#{1,6}\s+/.test(line)||/^第[一二三四五六七八九十百零〇\d]+[条章节]\s*\S/.test(line)||/^[一二三四五六七八九十百]+[、\s]\s*[^。；]{1,45}$/.test(line);
  blocks.push({kind:heading?'heading':/^\d+(?:\.\d+)+(?:[、.\s]|$)|^[（(][一二三四五六七八九十\d]+[）)]/.test(line)?'clause':'paragraph',text:line.replace(/^#{1,6}\s+/,'').replace(/^[-*] /,'• ')});
 }return blocks;
}
