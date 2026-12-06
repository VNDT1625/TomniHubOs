import {describe,it,expect} from 'vitest';
import {advance,AWAY_LIMIT_MS,newProgress,setAttended,totalCatches} from '../../../packages/desktop/src/renderer/pet/fishingIdle';

describe('offline fishing workload',()=>{
  it('settles 100 two-hour returns without rendering, exceeding the batch bound, or increasing saved state without bounds',()=>{
    const samples:number[]=[];
    const t=1700000000000;
    for(let i=0;i<100;i++){
      const s=setAttended(newProgress(t,i),t,false);
      const before=performance.now();
      const result=advance(s,t+AWAY_LIMIT_MS);
      samples.push(performance.now()-before);
      expect(totalCatches(result)).toBe(450);
      expect(JSON.stringify(result).length).toBeLessThan(16384);
    }
    samples.sort((a,b)=>a-b);
    console.info('[Fishing workload] 100 samples of 450 catches:',JSON.stringify({medianMs:samples[50],p95Ms:samples[95],maxMs:samples[99]}));
  });
});
