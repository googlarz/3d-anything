import {TiltAwareFaces} from '../dist/faces.js';
import {portrait} from '../tests/portrait.mjs';
import {run} from './motion-bench.mjs';
import assert from 'node:assert/strict';

const frames=Array.from({length:24},(_,i)=>{
  const x=128+Math.round(20*Math.sin(i/4));
  const pixels=new Uint8Array(256*144).fill(65);
  portrait(pixels,x,72,60);
  return {x,pixels};
});
const detector=new TiltAwareFaces();
for(const local of [false,true]){
  const times=[];
  let region;
  for(let i=0;i<96;i++){
    const {x,pixels}=frames[i%frames.length];
    const start=performance.now();
    const [face]=detector.detect(pixels,256,144,local?region:undefined);
    if(i>=24)times.push(performance.now()-start);
    assert.ok(face&&Math.abs(face.x*256-x)<6);
    region=face;
  }
  times.sort((a,b)=>a-b);
  console.log({local,frames:times.length,medianMs:times[36],p95Ms:times[68]});
}
console.table([40,80,120].map(delay=>({delay,...run(true,30,.6,.0007,1.15,delay,true)})));
