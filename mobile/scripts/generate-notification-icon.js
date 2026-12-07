// Deterministic Android status icon: white T on transparent background, 96x96 RGBA.
const fs=require('node:fs');
const path=require('node:path');
const zlib=require('node:zlib');
function crc32(bytes){let crc=0xffffffff;for(const b of bytes){crc^=b;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}return (crc^0xffffffff)>>>0;}
function chunk(name,data){const type=Buffer.from(name),size=Buffer.alloc(4),crc=Buffer.alloc(4);size.writeUInt32BE(data.length);crc.writeUInt32BE(crc32(Buffer.concat([type,data])));return Buffer.concat([size,type,data,crc]);}
function icon(){
 const n=96,header=Buffer.alloc(13);header.writeUInt32BE(n,0);header.writeUInt32BE(n,4);header[8]=8;header[9]=6;
 const pixels=Buffer.alloc(n*(n*4+1));
 for(let y=0;y<n;y++)for(let x=0;x<n;x++){const i=y*(n*4+1)+1+x*4;const visible=(y>=22&&y<36&&x>=19&&x<77)||(y>=36&&y<75&&x>=41&&x<55);pixels[i]=pixels[i+1]=pixels[i+2]=255;pixels[i+3]=visible?255:0;}
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',zlib.deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))]);
}
if(require.main===module)fs.writeFileSync(path.join(__dirname,'../assets/images/notification-icon.png'),icon());
module.exports={icon};
