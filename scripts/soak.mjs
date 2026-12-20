// Camera-free stress test. The generated inputs repeat, so per-minute results
// are comparable. No raw image data or real camera measurements are logged.
import {Motion, DisplayMotion} from '../dist/motion.js';
import {Patch} from '../dist/local.js';
import {project} from '../dist/core.js';
import {setTimeout as wait} from 'node:timers/promises';
const seconds=Number(process.argv[2]??60);
if(!Number.isFinite(seconds)||seconds<=0)throw Error('Use a positive number of seconds');
const frames=[];
for(let i=0;i<180;i++){
  const t=2*Math.PI*i/180;
  const dx=23*Math.sin(t),dy=10*Math.sin(t*2);
  const g=new Uint8Array(160*90);
  for(let j=0;j<90;j++)for(let k=0;k<160;k++){
    const x=k-80-dx,y=j-45-dy;
    const dark=(u,v)=>Math.exp(-((x-u)**2/18+(y-v)**2/6));
    g[j*160+k]=Math.round(130+27*Math.sin(.53*x+.21*y)+11*Math.cos(y*1.2-x*.26)
      -60*(dark(-8,-5)+dark(8,-5)+dark(0,7))+6*Math.sin(t));
  }
  frames.push(g);
}
const patch=new Patch(),motion=new Motion(),display=new DisplayMotion();
let samples=0,lost=0,worst=0,total=0,n=0;
const start=performance.now();
for(let i=0;i<seconds*60;i++){
  const t=i*1000/60;
  const delay=start+t-performance.now();
  if(delay>0)await wait(delay);
  if(i%2===0){
    const before=performance.now();
    const sample=patch.read(frames[i<60?0:((i-60)/2)%180]);
    motion.push(sample,t);
    samples++;
    if(!sample)lost++;
    const duration=performance.now()-before;
    total+=duration;
    worst=Math.max(worst,duration);
  }
  const p=display.step(motion.read(t),t);
  project(p,.52,.30);
  if(t>1200&&!motion.ready)throw Error('Calibration failed');
  n++;
  if(n%3600===0||n===seconds*60){
    console.log(JSON.stringify({s:Math.round((performance.now()-start)/1000),samples,lost,frames:n,
      meanMs:+(total/samples).toFixed(4),peakMs:+worst.toFixed(2),heapMiB:+(process.memoryUsage().heapUsed/1048576).toFixed(1)}));
  }
}
if(lost>samples*.01)process.exitCode=1;
