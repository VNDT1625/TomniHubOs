export function rateLimiter({limit=120,windowMs=60000,maxKeys=10000,now=Date.now}={}){
  const buckets=new Map();let sweep=0;
  return key=>{
    const t=now();
    if(t>=sweep){for(const [k,v] of buckets)if(v.until<=t)buckets.delete(k);sweep=t+windowMs;}
    let b=buckets.get(key);
    if(!b||b.until<=t){if(buckets.size>=maxKeys&&!b)return false;b={until:t+windowMs,count:0};buckets.set(key,b);}
    return ++b.count<=limit;
  };
}
