// Exercise the bundled detector on a real Node worker. Synthetic video,
// independent render and measurement clocks. No browser, camera or GPU.
import {Worker} from 'node:worker_threads';
import {setTimeout as wait} from 'node:timers/promises';
import {detectorCode} from '../dist/worker-data.js';
import {FaceLock,DetectionBudget} from '../dist/fusion.js';
import {Motion, DisplayMotion} from '../dist/motion.js';
import {denoise,liftShadows} from '../dist/denoise.js';
import {portrait} from '../tests/portrait.mjs';

const seconds=Number(process.argv[2]??60);
if(!Number.isFinite(seconds)||seconds<5)throw Error('Provide at least five seconds');
if(!detectorCode)throw Error('Run npm run build first');
const hz=Number(process.argv[3]??30);
if(!(hz>=10&&hz<=60))throw Error('Use 10–60 camera samples per second');
const dim=process.argv[4]==='dim';
let seed=42;
const noise=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296-.5)*12;
const worker=new Worker(`
  const {parentPort}=require('node:worker_threads');
  const self={postMessage:message=>parentPort.postMessage(message)};
  ${detectorCode}
  parentPort.on('message', data=>self.onmessage({data}));
`,{eval:true});
const budget=new DetectionBudget(),lock=new FaceLock(),motion=new Motion(9/16,true),display=new DisplayMotion();
const full=new Uint8Array(256*144),raw=new Uint8Array(160*90),gray=new Uint8Array(raw.length);
let snapshot,started=-Infinity,runs=0,stale=0,blank=0,falseHits=0,visible=0,misses=0;
let consecutive=0,worst=0,valid=0,peak=0,prior,frame=0,sample=0;
const start=performance.now();
worker.on('message',({faces,time})=>{
  budget.record(performance.now()-time);
  if(performance.now()-time<=220)lock.observe(faces,time,snapshot);
  else stale++;
  snapshot=undefined;
});
try{
  while(performance.now()-start<seconds*1000){
    const t=performance.now(), elapsed=t-start;
    if(elapsed>=sample*1000/hz){
      sample=Math.floor(elapsed*hz/1000)+1;
      const hidden=elapsed%6000>5400;
      full.fill(65);
      if(!hidden)portrait(full,128+Math.round(35*Math.sin(elapsed*.002)),72,60);
      if(dim)for(let i=0;i<full.length;i++)full[i]=Math.max(0,Math.round(.48*full[i]+noise()));
      for(let y=0;y<90;y++)for(let x=0;x<160;x++)
        raw[y*160+x]=full[Math.floor(y*1.6)*256+Math.floor(x*1.6)];
      const s=lock.read(liftShadows(denoise(raw,160,90,gray)),t);
      if(hidden){blank++;if(s)falseHits++}
      else{
        visible++;
        if(s){valid++;consecutive=0}
        else{misses++;worst=Math.max(worst,++consecutive)}
      }
      motion.push(s&&{...s,span:.115},t);
      if(!snapshot&&t-started>=budget.interval(lock.detectionInterval)){
        snapshot=gray.slice();
        started=t;
        const pixels=new Uint8ClampedArray(full.length*4);
        for(let i=0;i<full.length;i++)pixels[i*4]=pixels[i*4+1]=pixels[i*4+2]=full[i];
        worker.postMessage({pixels,w:256,h:144,time:t},[pixels.buffer]);
        runs++;
      }
    }
    const pose=display.step(motion.read(t),t,1.15);
    if(prior)peak=Math.max(peak,Math.abs(pose.x-prior.x));
    prior=pose;
    frame++;
    await wait(Math.max(1,start+frame*1000/60-performance.now()));
  }
  console.log({seconds,hz,dim,frame,runs,stale,visible,valid,misses,worst,blank,falseHits,peakStepMM:+(peak*1000).toFixed(2)});
  if(!motion.ready||falseHits||valid<.9*visible||!Number.isFinite(peak))process.exitCode=1;
}finally{await worker.terminate()}
