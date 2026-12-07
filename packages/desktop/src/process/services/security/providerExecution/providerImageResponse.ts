/** Accept only embedded PNG bytes from an OpenAI-compatible image completion.
 * Do not fetch upstream URLs, interpret HTML, or accept provider-chosen file paths. */
export function extractProviderPng(value:unknown):Buffer|undefined{
  if(!value||typeof value!=='object')return;
  const choices=(value as {choices?:unknown}).choices;
  if(!Array.isArray(choices)||choices.length===0)return;
  const images=choices[0]?.message?.images;
  if(!Array.isArray(images)||images.length!==1)return;
  const url=images[0]?.type==='image_url'?images[0]?.image_url?.url:undefined;
  if(typeof url!=='string'||url.length>8*1024*1024)return;
  const prefix='data:image/png;base64,';
  if(!url.startsWith(prefix))return;
  const encoded=url.slice(prefix.length);
  if(!encoded||encoded.length%4!==0||!/^[A-Za-z0-9+/]+={0,2}$/u.test(encoded))return;
  const bytes=Buffer.from(encoded,'base64');
  if(bytes.toString('base64')!==encoded||bytes.length<33||!bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))||
      bytes.readUInt32BE(8)!==13||bytes.toString('ascii',12,16)!=='IHDR')return;
  const width=bytes.readUInt32BE(16),height=bytes.readUInt32BE(20);
  if(!width||!height||width>4096||height>4096||width*height>16_777_216)return;
  return bytes;
}
