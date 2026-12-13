import {ensure} from '../common/errors';
import {validMime} from '../files/storage';

function imageCheck(value:unknown):asserts value{
 ensure(value,400,'ALBUM_IMAGE_INVALID','请上传完整的 JPG 或 PNG 图片，大小不超过 5 MB，最长边不超过 8192 像素');
}
function size(width:number,height:number){
 imageCheck(width>0&&height>0&&Math.max(width,height)<=8192&&width*height<=32000000);
}
function jpeg(data:Buffer){
 imageCheck(data.readUInt16BE(data.length-2)===0xffd9);
 let frame=false;
 for(let pos=2;pos+4<data.length;){
  imageCheck(data[pos]===255);
  const tag=data[pos+1];
  if(tag===255){pos++;continue}
  const len=data.readUInt16BE(pos+2);
  imageCheck(len>=2&&pos+len+2<=data.length-2);
  if(tag===0xc0||tag===0xc1||tag===0xc2){
   imageCheck(len>=11&&len===8+data[pos+9]*3);
   size(data.readUInt16BE(pos+7),data.readUInt16BE(pos+5));
   frame=true;
  }
  if(tag===0xda){
   imageCheck(frame&&len>=8&&pos+len+2<data.length-2);
   return;
  }
  pos+=len+2;
 }
 imageCheck(false);
}
function png(data:Buffer){
 let pixels=false;
 for(let pos=8;pos+12<=data.length;){
  const len=data.readUInt32BE(pos);
  const tag=data.toString('latin1',pos+4,pos+8);
  const end=pos+len+12;
  imageCheck(end<=data.length);
  if(pos===8){
   imageCheck(tag==='IHDR'&&len===13);
   size(data.readUInt32BE(pos+8),data.readUInt32BE(pos+12));
  }else imageCheck(tag!=='IHDR'&&tag!=='acTL');
  if(tag==='IDAT'&&len>0)pixels=true;
  if(tag==='IEND'){
   imageCheck(pixels&&len===0&&end===data.length&&data.readUInt32BE(end-4)===0xae426082);
   return;
  }
  pos=end;
 }
 imageCheck(false);
}
export function validateImage(data:Buffer,mime:string){
 imageCheck(Buffer.isBuffer(data)&&data.length>=24&&data.length<=5*1024*1024&&['image/jpeg','image/png'].includes(mime)&&validMime(data,mime));
 if(mime==='image/jpeg')jpeg(data);else png(data);
}
