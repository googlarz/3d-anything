import {test} from 'node:test';
import assert from 'node:assert/strict';
import {FaceLock} from '../dist/fusion.js';
import {DisplayMotion,Motion} from '../dist/motion.js';
import {TiltAwareFaces} from '../dist/faces.js';
import {portrait} from './portrait.mjs';
import {run} from '../scripts/motion-bench.mjs';
import {Monitor} from '../dist/monitor.js';

const base={x:.5,y:.5,span:.115,yaw:0};
const box={x:.5,y:.5,size:.16};
function frame(cx=80,cy=45){
  const gray=new Uint8Array(160*90);
  for(let i=0;i<gray.length;i++){
    const x=i%160-cx,y=Math.floor(i/160)-cy;
    if(Math.abs(x)<20&&Math.abs(y)<16)gray[i]=130+65*Math.sin(x*.65+y*.23)+39*Math.cos(y*.91-x*.23);
  }
  return gray;
}
test('acquisition needs two recent unambiguous detections and forgets a stale scale',()=>{
  const lock=new FaceLock();
  const g=frame();
  lock.observe([box],0,g);
  assert.equal(lock.read(g,10),null);
  lock.observe([box],760,g);
  assert.equal(lock.read(g,779),null);
  lock.observe([box],835,g);
  assert.ok(lock.read(g,860));
  const blank=new Uint8Array(g.length);
  for(let t=900;t<2500;t+=33)assert.equal(lock.read(blank,t),null);
  const larger={...box,size:.35};
  lock.observe([larger],2500,g);
  assert.equal(lock.read(g,2510),null);
  lock.observe([larger],2600,g);
  assert.ok(lock.read(g,2610));
});
test('a late match is discarded and ambiguous visitors cannot trigger an initial lock',()=>{
  const lock=new FaceLock(),g=frame();
  lock.observe([box],0,g);lock.observe([box],85,g);
  assert.equal(lock.read(g,600),null);
  for(let t=700;t<2000;t+=100){
    lock.observe([{...box,x:.28},{...box,x:.72}],t,g);
    assert.equal(lock.read(g,t+10),null);
  }
});
test('tolerates camera interruptions and rejects one-frame pose or zoom jumps',()=>{
  const motion=new Motion(9/16,true);
  for(let i=0;i<=20;i++)motion.push(base,i*33);
  for(let i=21;i<=50;i++)motion.push({...base,x:.45},i*33);
  const held=motion.read(1800);
  assert.ok(held.x>.025);
  motion.push({...base,x:.91},1820);
  motion.push(null,1853);
  motion.push({...base,x:.91},1886);
  assert.deepEqual(motion.read(1900),held);
  motion.push({...base,span:.20},1930);
  assert.equal(motion.read(1970).z,.60);
  assert.deepEqual(motion.read(2300),held);
  assert.ok(motion.read(2700).x<held.x);
  assert.equal(motion.read(3700).x,0);
});
test('moving during startup cannot trap the camera in calibration',()=>{
  const m=new Motion(9/16,true);
  for(let i=0;i<50;i++)m.push({...base,x:.5+.15*Math.sin(i/4)},i*33);
  assert.ok(m.ready);
  m.reset();
  assert.equal(m.ready,false);
});
test('filter stays finite and monotonic across a step and frame-rate changes',()=>{
  const m=new DisplayMotion();
  let last=0;
  for(let t=0;t<1000;t+=t<200?8:33){
    const {x}=m.step({x:.12,y:0,z:.6},t,1.15);
    assert.ok(x>=last-1e-10&&x<=.12+1e-10);
    last=x;
  }
  assert.ok(last>.119);
});
test('camera profiles reduce low-speed jitter and hold less lag in a moving target',()=>{
  for(const hz of [15,24,30,60]){
    assert.ok(run(true,hz,0,.0007,1.15).roughnessMM<run(false,hz,0).roughnessMM*.6);
    const old=run(false,hz,.6), current=run(true,hz,.6,.0007,1.15);
    assert.ok(current.lagMs<old.lagMs);
    assert.ok(current.rmseMM<old.rmseMM);
  }
});
test('tilt detector returns unrotated coordinates',()=>{
  const image=portrait(new Uint8Array(256*144).fill(65),128,72,65);
  const detector=new TiltAwareFaces();
  for(const angle of [-.49,.49,-.80,.80]){
    const c=Math.cos(angle),s=Math.sin(angle);
    const rotated=new Uint8Array(image.length).fill(65);
    for(let i=0;i<image.length;i++){
      const a=i%256-94,b=(i>>8)-63;
      const x=Math.round(128+c*a-s*b),y=Math.round(72+s*a+c*b);
      if(x>=0&&x<256&&y>=0&&y<144)rotated[i]=image[y*256+x];
    }
    const face=detector.detect(rotated,256,144)[0]??detector.detect(rotated,256,144)[0];
    assert.ok(face&&Math.hypot(face.x*256-94,face.y*144-63)<6);
  }
});
test('monitor counts actual reports and time gaps, independent of display frames',()=>{
  const monitor=new Monitor();
  for(let i=0;i<60;i++){
    if(i%2===0)monitor.sample(i*1000/60,i<40);
    monitor.tick(i*1000/60);
  }
  assert.deepEqual(monitor.tick(1000),{fps:60,p95:17,samples:20,coverage:67,gap:367});
});
test('continuous original patch survives a prolonged detector gap but cannot coast on a blank frame',()=>{
  const lock=new FaceLock(),g=frame();
  lock.observe([box],0,g);
  lock.observe([box],100,g);
  for(let i=0;i<240;i++){
    const time=110+i*33;
    if(i%10===9)lock.observe([],time-10);
    assert.ok(lock.read(g,time));
  }
  assert.equal(lock.read(new Uint8Array(g.length),8100),null);
  assert.equal(lock.read(g,8140),null);
  lock.observe([box],8210,g);
  lock.observe([box],8320,g);
  assert.ok(lock.read(g,8330));
});
test('a stale patch cannot retain control when a competing face is detected',()=>{
  const lock=new FaceLock(),g=frame();
  lock.observe([box],0,g);
  lock.observe([box],100,g);
  for(let i=0;i<65;i++)assert.ok(lock.read(g,110+i*33));
  lock.observe([{...box,x:.9}],2260,g);
  assert.equal(lock.read(g,2370),null);
});
test('a candidate triggers a fast confirmation and steady follow releases detector capacity',()=>{
  const lock=new FaceLock(),g=frame();
  assert.equal(lock.detectionInterval,78);
  lock.observe([box],0,g);
  assert.equal(lock.detectionInterval,30);
  lock.observe([box],34,g);
  assert.ok(lock.read(g,60));
  assert.equal(lock.detectionInterval,330);
  lock.read(new Uint8Array(g.length),90);
  lock.read(new Uint8Array(g.length),120);
  assert.equal(lock.detectionInterval,78);
});

import {Continuity} from '../dist/monitor.js';
test('session report excludes warmup and counts each ongoing gap exactly once',()=>{
  const metrics=new Continuity();
  metrics.sample(0,false);
  assert.equal(metrics.summary(900),null);
  metrics.sample(1000,true);
  metrics.sample(1200,true);
  assert.equal(metrics.summary(1400).gaps,0);
  metrics.sample(1450,false);
  assert.equal(metrics.summary(1500).gaps,1);
  assert.equal(metrics.summary(2100).gaps,1);
  metrics.sample(2200,true);
  assert.deepEqual(metrics.summary(2200),{seconds:1,validPercent:75,gaps:1,longestMs:1000});
  assert.equal(metrics.summary(2600).gaps,2);
});

import {cameraReader} from '../dist/fusion.js';
test('a detector crash retries once, ignores retired callbacks and stops on a repeat crash',t=>{
  const workers=[],errors=[];
  const oldWorker=globalThis.Worker,oldDocument=globalThis.document;
  t.after(()=>{
    if(oldWorker===undefined)delete globalThis.Worker;else globalThis.Worker=oldWorker;
    if(oldDocument===undefined)delete globalThis.document;else globalThis.document=oldDocument;
  });
  globalThis.document={createElement:()=>({getContext:()=>({})})};
  globalThis.Worker=class {
    stops=0;
    constructor(){workers.push(this)}
    terminate(){this.stops++}
  };
  const reader=cameraReader(()=>{},()=>{},error=>errors.push(error));
  workers[0].onerror();
  workers[0].onmessageerror();
  assert.equal(workers.length,2);
  assert.equal(workers[0].stops,1);
  assert.equal(errors.length,0);
  workers[1].onerror();
  workers[1].onerror();
  reader.close();
  assert.equal(errors.length,1);
  assert.equal(workers.length,2);
  assert.equal(workers[1].stops,1);
});

test('15 Hz prediction reduces between-frame steps while keeping noise and lag bounded',()=>{
  const still=run(true,15,0,.0007,1.15);
  assert.ok(still.roughnessMM<.01);
  const slow=run(true,15,.6,.0007,1.15);
  assert.ok(slow.roughnessMM<.50 && slow.lagMs<=46 && slow.rmseMM<1.35);
  const fast=run(true,15,1.1,.0007,1.15);
  assert.ok(fast.roughnessMM<1.45 && fast.lagMs<=46 && fast.rmseMM<2.7);
});

test('low frame rate prediction remains bounded and expires after a sudden stop',()=>{
  const m=new Motion(9/16,true),display=new DisplayMotion();
  let largest=0;
  for(let i=0;i<180;i++){
    const t=i*1000/60;
    if(i%4===0){
      const x=.02*Math.min(6,Math.max(0,i/4-15));
      m.push({...base,x:.5-x*base.span/.063},t);
    }
    const p=display.step(m.read(t),t,1.15);
    largest=Math.max(largest,p.x);
  }
  assert.ok(largest<.13 && largest>=.119);
  assert.ok(Math.abs(m.read(3100).x-.12)<.001);
  assert.deepEqual(m.read(3100),m.read(3350));
  assert.equal(m.read(5000).x,0);
  m.reset();
  assert.equal(m.read(5100).x,0);
});

import {DetectionBudget} from '../dist/fusion.js';
import {liftShadows} from '../dist/denoise.js';
test('distance calibration uses median eye span and the supplied horizontal FOV',()=>{
  const m=new Motion(.75,true,{horizontalFovDeg:90,eyeSeparationMm:64,fixedDepth:true});
  const sample={...base,span:.05};
  for(let i=0;i<15;i++)m.push({...sample,span:i===3?.052:.05},i*33);
  assert.ok(Math.abs(m.estimatedDistance-.64)<1e-6);
  for(let i=15;i<60;i++)m.push({...sample,span:.08},i*33);
  assert.ok(Math.abs(m.read(2000).z-.64)<1e-6);
  m.reset();
  assert.equal(m.estimatedDistance,null);
  assert.throws(()=>new Motion(.75,true,{horizontalFovDeg:0}),RangeError);
});
test('depth follows the viewer, compensates for yaw and returns to calibrated neutral',()=>{
  const m=new Motion(.75,true,{horizontalFovDeg:90,eyeSeparationMm:64});
  for(let i=0;i<15;i++)m.push({...base,span:.05},i*33);
  for(let i=15;i<50;i++)m.push({...base,span:.05*Math.cos(.6),yaw:.6},i*33);
  assert.ok(Math.abs(m.read(1650).z-.64)<1e-6);
  for(let i=50;i<100;i++)m.push({...base,span:.08},i*33);
  assert.ok(Math.abs(m.read(3300).z-.4)<.002);
  assert.ok(Math.abs(m.read(5400).z-.64)<1e-6);
});
test('low-light gain leaves blank noise alone and bounds amplification',()=>{
  const blank=Uint8Array.from({length:400},(_,i)=>24+i%6);
  assert.deepEqual(liftShadows(blank.slice()),blank);
  const dim=Uint8Array.from({length:400},(_,i)=>20+30*(i%2));
  assert.equal(liftShadows(dim)[1],100);
  const bright=dim.map(v=>v+80);
  assert.deepEqual(liftShadows(bright.slice()),bright);
});
test('detector load control preserves confirmation and recovers when CPU pressure drops',()=>{
  const b=new DetectionBudget();
  for(let i=0;i<25;i++)b.record(110);
  assert.equal(b.interval(30),30);
  assert.equal(b.interval(78),165);
  assert.equal(b.interval(330),600);
  for(let i=0;i<18;i++)b.record(8);
  assert.equal(b.interval(78),78);
  assert.equal(b.interval(330),330);
});

test('short occlusion keeps the original template across camera rates, then expires',()=>{
  const g=frame(),blank=new Uint8Array(g.length);
  for(const hz of [6,15,30,60,90,120]){
    const lock=new FaceLock();
    lock.observe([box],0,g);
    lock.observe([box],50,g);
    const original=lock.read(g,100);
    assert.ok(original);
    for(let i=1;i<=hz*.6;i++)assert.equal(lock.read(blank,100+i*1000/hz),null);
    assert.deepEqual(lock.read(g,710),original,'return at '+hz+' Hz');
    assert.equal(lock.read(blank,800),null);
    assert.equal(lock.read(g,1500),null);
    lock.observe([box],1550,g);
    assert.equal(lock.read(g,1560),null);
    lock.observe([box],1600,g);
    assert.ok(lock.read(g,1610));
  }
});

test('strong uninterrupted matches survive slow video and isolated stalls, not long pauses',()=>{
  for(const hz of [6,15,30,60]){
    const lock=new FaceLock(),g=frame();
    lock.observe([box],0,g);
    lock.observe([box],50,g);
    for(let i=0;i<=hz*3;i++)assert.ok(lock.read(g,100+i*1000/hz));
    assert.ok(lock.read(g,3260));
    assert.equal(lock.read(g,4300),null);
  }
});

test('two nearby competing boxes cannot replace a healthy template during a crossing',()=>{
  const lock=new FaceLock(),g=frame(),other=frame(94);
  lock.observe([box],0,g);
  lock.observe([box],50,g);
  const original=lock.read(g,100);
  assert.ok(original);
  for(const time of [180,260]){
    lock.observe([{...box,x:94/160},{...box,x:.85}],time,other);
    assert.deepEqual(lock.read(g,time+5),original);
  }
  lock.choose(.85,.5,300);
  lock.observe([box],290,g);
  assert.equal(lock.read(g,320),null);
});

test('same-location detector replies cannot replace a player during a short loss',()=>{
  const a=frame(),b=Uint8Array.from(a,v=>255-v);
  for(const policy of ['sticky','locked']){
    const lock=new FaceLock(policy);
    lock.observe([box],0,a);lock.observe([box],50,a);
    assert.ok(lock.read(a,100));
    for(let t=133;t<500;t+=33){
      assert.equal(lock.read(b,t),null);
      lock.observe([box],t,b);
    }
    assert.ok(lock.read(a,510));
    assert.equal(lock.read(b,1300),null);
    lock.observe([box],1350,b);lock.observe([box],1430,b);
    assert.equal(!!lock.read(b,1440),policy==='sticky');
    if(policy==='locked'){
      assert.ok(lock.requiresSelection);
      lock.choose(.5,.5,1500);
      lock.observe([box],1510,b);lock.observe([box],1560,b);
      assert.ok(lock.read(b,1570));
    }
  }
});

test('moving calibration covers elapsed time at high input rates',()=>{
  for(const hz of [165,240,500]){
    const m=new Motion(9/16,true);
    for(let i=0;i<2*hz;i++)m.push({...base,x:.5+.15*Math.sin(2*Math.PI*i/hz)},1000*i/hz);
    assert.ok(m.ready);
  }
});

test('display rejects corrupt and reversed clock samples without poisoning the spring',()=>{
  const m=new DisplayMotion(),p={x:.08,y:0,z:.6};
  const first=m.step(p,20);
  assert.deepEqual(m.step(p,NaN),first);
  assert.deepEqual(m.step(p,10),first);
  assert.deepEqual(m.step({...p,x:Infinity},30),first);
  assert.deepEqual(m.step(p,32,0),first);
  assert.ok(m.step(p,40).x>first.x);
  m.reset();
  assert.deepEqual(m.step(p,20),first);
});

test('display prediction cuts moving lag without increasing stationary jitter',()=>{
  for(const hz of [30,60]){
    assert.ok(run(true,hz,0,.0007,1.15).roughnessMM<=.008);
    const slow=run(true,hz,.6,.0007,1.15);
    assert.ok(slow.lagMs<=(hz===30?42:50)&&slow.rmseMM<1.3);
    const fast=run(true,hz,1.1,.0007,1.15);
    assert.ok(fast.lagMs<=(hz===30?39:44)&&fast.rmseMM<2.2);
  }
});

test('unrelated texture at the same coordinates cannot reseed the active patch',()=>{
  const a=frame(),b=new Uint8Array(a.length),lock=new FaceLock();
  for(let i=0;i<b.length;i++){
    const x=i%160-80,y=Math.floor(i/160)-45;
    if(Math.abs(x)<20&&Math.abs(y)<16)b[i]=130+65*Math.cos(x*.91-y*.3)+39*Math.sin(y*.59+x*.35);
  }
  lock.observe([box],0,a);lock.observe([box],50,a);
  assert.ok(lock.read(a,100));
  for(let t=133;t<400;t+=33){
    assert.equal(lock.read(b,t),null);
    if(t===199||t===265)lock.observe([box],t,b);
  }
  assert.ok(lock.read(a,410));
});

test('locked click survives timeout and a failed seed until live confirmation',()=>{
  const lock=new FaceLock('locked'),g=frame(),other=frame(128);
  const wrong={...box,x:.8},blank=new Uint8Array(g.length);
  lock.choose(.5,.5,0);
  for(const time of [3100,3200])lock.observe([wrong],time,other);
  assert.equal(lock.read(other,3210),null);
  for(const time of [3300,3400])lock.observe([box],time,blank);
  assert.equal(lock.read(blank,3410),null);
  for(const time of [3500,3600])lock.observe([wrong],time,other);
  assert.equal(lock.read(other,3610),null);
  for(const time of [3700,3800])lock.observe([box],time,g);
  assert.ok(lock.read(g,3810));
});

test('4 Hz jumps need a second consistent frame and expire after a stall',()=>{
  const m=new Motion(9/16,true),jump={...base,x:.3};
  for(let i=0;i<8;i++)m.push(base,i*250);
  m.push(jump,2000);
  assert.equal(m.read(2000).x,0);
  m.push(jump,3000);
  assert.equal(m.read(3000).x,0);
  m.push(jump,3250);
  assert.ok(m.read(3250).x>0);
});

test('selection radius measures vertical distance in image widths across orientations',()=>{
  for(const ratio of [9/16,3/4,1,16/9]){
    const lock=new FaceLock('locked');
    lock.setAspect(ratio);
    lock.choose(.5,.5,0);
    lock.observe([{...box,y:.5+.13/ratio}],10);
    assert.equal(lock.hint,undefined);
    lock.observe([{...box,y:.5+.1/ratio}],20);
    assert.equal(lock.hint,'confirming');
    lock.setAspect(2);
    assert.equal(lock.hint,undefined);
    assert.equal(lock.requiresSelection,true);
  }
});

test('rotation discards pending detections and does not revive a locked player',()=>{
  const lock=new FaceLock('locked'),g=frame();
  lock.observe([box],0,g);
  lock.setAspect(3/4);
  lock.observe([box],50,g);
  assert.equal(lock.read(g,60),null);
  lock.observe([box],100,g);
  assert.ok(lock.read(g,110));
  lock.setAspect(16/9);
  assert.ok(lock.requiresSelection);
  assert.equal(lock.read(g,120),null);
});

test('arrival-aware prediction reduces lag without extrapolating frozen input',()=>{
  for(const hz of [15,30,60]){
    const plain=run(true,hz,.6,0,1.15,100,false);
    const adaptive=run(true,hz,.6,0,1.15,100,true);
    assert.ok(adaptive.lagMs<=plain.lagMs-20);
    assert.ok(adaptive.rmseMM<2);
    assert.deepEqual(run(true,hz,.6,0,1.15,0,true),run(true,hz,.6,0,1.15));
  }
  const m=new Motion(9/16,true);
  for(let i=0;i<60;i++)m.push({...base,x:.5-.003*Math.max(0,i-20)},i*33,i*33+100);
  const last=59*33;
  assert.ok(m.read(last+100).x>m.read(last+200).x);
  assert.deepEqual(m.read(last+200),m.read(last+500));
  m.reset();
  assert.deepEqual(m.read(0),{x:0,y:0,z:.6});
});

test('locked viewer survives detector silence at 4 Hz with jitter and rejects interruptions',()=>{
  const g=frame(),blank=new Uint8Array(g.length);
  for(const interruption of ['blank','competitor','stall']){
    const lock=new FaceLock('locked');
    lock.choose(.5,.5,0);
    lock.observe([box],0,g);
    lock.observe([box],250,g);
    let time=500;
    for(let i=0;i<20;i++){
      assert.ok(lock.read(g,time),'lost at '+time);
      if(i%2===0)lock.observe([],time);
      time+=i%2?225:275;
    }
    if(interruption==='blank'){
      assert.equal(lock.read(blank,time),null);
      time+=250;
    }
    if(interruption==='competitor')lock.observe([{...box,x:.9}],time-10,g);
    if(interruption==='stall')time+=250;
    assert.equal(lock.read(g,time),null);
    assert.equal(lock.requiresSelection,true);
  }
});

test('repeated crowds cannot renew a missing locked player indefinitely',()=>{
  const lock=new FaceLock('locked'),g=frame(),blank=new Uint8Array(g.length);
  lock.observe([box],0,g);
  lock.observe([box],50,g);
  assert.ok(lock.read(g,100));
  for(let t=200;t<=2200;t+=100){
    lock.observe([box,{...box,x:.8}],t,blank);
    assert.equal(lock.read(blank,t+1),null);
    if(t===1000)assert.equal(lock.requiresSelection,false);
  }
  assert.equal(lock.requiresSelection,true);
  assert.equal(lock.read(g,2300),null);
  lock.choose(.5,.5,2400);
  lock.observe([box],2410,g);
  lock.observe([box],2510,g);
  assert.ok(lock.read(g,2520));
});

test('failed live validation immediately accepts fresh confirmation in the selected region',()=>{
  const lock=new FaceLock('locked'),g=frame(),blank=new Uint8Array(g.length);
  lock.choose(.5,.5,0);
  lock.observe([box],10,g);
  lock.observe([box],60,g);
  assert.equal(lock.read(blank,70),null);
  assert.equal(lock.quality,null);
  assert.equal(lock.needsDetection,true);
  lock.observe([{...box,x:.85}],100,g);
  assert.equal(lock.read(g,110),null);
  lock.observe([box],140,g);
  assert.equal(lock.read(g,150),null);
  lock.observe([box],190,g);
  assert.ok(lock.read(g,200));
});

test('60 Hz motion reduces lag while bounding prediction error and stationary jitter',()=>{
  const slow=run(true,60,.6,.0007,1.15),fast=run(true,60,1.1,.0007,1.15);
  assert.ok(slow.lagMs<=45&&slow.rmseMM<1.1&&slow.roughnessMM<.28);
  assert.ok(fast.lagMs<=39&&fast.rmseMM<1.5&&fast.roughnessMM<.85);
  assert.ok(run(true,60,0,.0007,1.15).roughnessMM<=.005);
});

test('regular 4 Hz video has long intervals but no missing runs',()=>{
  const metrics=new Continuity();
  metrics.sample(0,false);
  for(let i=1;i<=120;i++)metrics.sample(i*250,true);
  assert.equal(metrics.summary(30000).gaps,119);
  assert.equal(metrics.missingRuns,0);
  for(const [i,valid] of [false,false,true,false].entries())metrics.sample(30250+i*250,valid);
  assert.equal(metrics.missingRuns,2);
});

test('crossing grace runs from the last visual match, even after the second box disappears',()=>{
  const g=frame(),other=Uint8Array.from(g,v=>255-v);
  for(const policy of ['sticky','locked'])for(const gap of [1100,1500,1900,1901]){
    const lock=new FaceLock(policy);
    lock.choose(.5,.5,0);
    lock.observe([box],0,g);
    lock.observe([box],50,g);
    const original=lock.read(g,100);
    assert.ok(original);
    lock.observe([box,{...box,x:.8}],150,g);
    for(let t=200;t<=1100;t+=100)assert.deepEqual(lock.read(g,t),original);
    for(let dt=100;dt<gap;dt+=100){
      assert.equal(lock.read(other,1100+dt),null,'no handoff');
      lock.observe([box],1100+dt,other);
    }
    assert.deepEqual(lock.read(g,1100+gap),gap<=1900?original:null,policy+' '+gap);
    assert.equal(lock.requiresSelection,gap>1900);
  }
});

test('a crowd long before loss does not extend an ordinary single-viewer lock',()=>{
  const lock=new FaceLock('locked'),g=frame();
  lock.observe([box],0,g);
  lock.observe([box,{...box,x:.8}],50,g);
  for(let t=100;t<=2400;t+=100){
    assert.ok(lock.read(g,t));
    if(t%400===0)lock.observe([box],t,g);
  }
  assert.equal(lock.read(g,3101),null);
  assert.ok(lock.requiresSelection);
});

test('one sudden foreground face cannot take over while hiding the original viewer',()=>{
  const g=frame(),other=Uint8Array.from(g,v=>255-v);
  for(const policy of ['sticky','locked'])for(const x of [.5,.78]){
    const lock=new FaceLock(policy);
    lock.observe([box],0,g);
    lock.observe([box],50,g);
    const original=lock.read(g,100);
    assert.ok(original);
    // The entrant hides the viewer before the next detector sweep.
    for(let t=200;t<=1300;t+=100){
      assert.equal(lock.read(other,t),null,'handoff at '+t);
      lock.observe([{...box,x,size:x===.5?.32:.16}],t,other);
      assert.equal(lock.hint,'ambiguous');
    }
    assert.deepEqual(lock.read(g,1400),original);
    assert.equal(lock.hint,undefined);
  }
});

test('a late lookalike across the frame cannot steal a live crowd lock',()=>{
  const g=frame(),far=frame(120),rival={...box,x:.75};
  for(const policy of ['sticky','locked']){
    const lock=new FaceLock(policy);
    lock.observe([box],0,g);lock.observe([box],50,g);
    const original=lock.read(g,100);
    assert.ok(original);
    lock.observe([box,rival],110,g);
    for(let t=150;t<=1100;t+=50){
      assert.equal(lock.read(far,t),null,'remote takeover '+t);
      lock.observe([rival],t,far);
    }
    assert.deepEqual(lock.read(g,1150),original);
  }
});

test('Auto waits for selection after crowd loss instead of bouncing to the survivor',()=>{
  const g=frame(),blank=new Uint8Array(g.length),rival={...box,x:.75};
  const lock=new FaceLock();
  lock.observe([box],0,g);lock.observe([box],50,g);
  assert.ok(lock.read(g,100));
  lock.observe([box,rival],120,g);
  for(let t=200;t<4000;t+=100){
    assert.equal(lock.read(t<2100?blank:frame(120),t),null);
    lock.observe([rival],t,frame(120));
  }
  assert.equal(lock.hint,'ambiguous');
  lock.choose(.75,.5,4000);
  lock.observe([rival],4010,frame(120));lock.observe([rival],4060,frame(120));
  assert.ok(lock.read(frame(120),4070));
});

test('overlapping detector boxes cannot evict a continuously matched viewer',()=>{
  const g=frame(),pair=[{...box,x:.48},{...box,x:.52}];
  for(const policy of ['locked','sticky']){
    const lock=new FaceLock(policy);
    lock.observe([box],0,g);lock.observe([box],50,g);
    const original=lock.read(g,100);
    assert.ok(original);
    for(let i=1;i<=180;i++){
      const t=100+i*33;
      if(i%10===0)lock.observe(pair.reverse(),t-1,g);
      assert.deepEqual(lock.read(g,t),original,'lost at '+t);
    }
    assert.equal(lock.read(new Uint8Array(g.length),8000),null);
    assert.ok(lock.requiresSelection);
  }
});

test('Auto keeps a manual choice while a bystander remains alone beyond three seconds',()=>{
  const lock=new FaceLock(),g=frame(),other=frame(125),visitor={...box,x:125/160};
  lock.choose(.5,.5,0);
  for(let t=100;t<=5000;t+=100){
    lock.observe([visitor],t,other);
    assert.equal(lock.read(other,t+10),null,'unrequested handoff at '+t);
  }
  lock.observe([box,visitor],5100,g);
  assert.equal(lock.read(g,5110),null);
  lock.observe([visitor,box],5200,g);
  assert.ok(lock.read(g,5210));
  lock.choose(visitor.x,.5,5300);
  lock.observe([visitor],5400,other);
  lock.observe([visitor],5500,other);
  assert.ok(lock.read(other,5510).x>.75);
});

test('the original viewer remains tracked after outliving a geometry ID during a crossing',()=>{
  const lock=new FaceLock('locked'),g=frame(),blank=new Uint8Array(g.length);
  const crowd=[box,{...box,x:.85}];
  lock.observe([box],0,g);lock.observe([box],50,g);
  assert.ok(lock.read(g,100));
  lock.observe(crowd,110,g);
  for(let t=200;t<=1500;t+=100){
    assert.equal(lock.read(blank,t),null);
    lock.observe([crowd[1]],t,blank);
  }
  for(let t=1600;t<5000;t+=100){
    assert.ok(lock.read(g,t),'lost after return at '+t);
    if(t%300===0)lock.observe(crowd,t,g);
  }
});

test('invalid boxes cannot suppress focused scanning',()=>{
  const lock=new FaceLock(),g=frame();
  for(const t of [0,100])lock.observe([box,{...box,x:NaN}],t,g);
  assert.ok(lock.read(g,110));assert.ok(lock.region);
});
test('a later ambiguous scan cancels an unconsumed seed',()=>{
  const lock=new FaceLock(),g=frame();
  for(const t of [0,100])lock.observe([box],t,g);
  lock.observe([{...box,x:.43},{...box,x:.57}],150,g);
  assert.equal(lock.read(g,160),null);
});
test('a late valid callback cannot end a newer miss',()=>{
  const c=new Continuity();
  c.sample(10,true);c.sample(300,false);c.sample(250,true);c.sample(350,false);
  assert.equal(c.missingRuns,1);assert.equal(c.summary(350).validPercent,33.3);
});
test('recovery duration starts at the first missed sample',()=>{
  const c=new Continuity();
  for(const t of [0,40,80,140,200,230])c.sample(t,[0,140,230].includes(t));
  assert.equal(c.recoveries,2);assert.equal(c.worstRecoveryMs,100);
});

test('stable neutral calibration completes in 180–200ms without rushing motion',()=>{
  for(const hz of [30,60,120]){
    const steady=new Motion(1,true),moving=new Motion(1,true);
    for(let i=0;i<=hz/5;i++){
      steady.push({...base,x:.5+.001*Math.sin(i)},1000*i/hz);
      moving.push({...base,x:.5+.02*Math.sin(i)},1000*i/hz);
    }
    assert.ok(steady.ready);assert.equal(moving.ready,false);
  }
});
test('regular low-delay tracking reduces simulated presentation lag',()=>{
  for(const hz of [30,60]){
    const r=run(true,hz,.6,.0007,1.15,0,true,true);
    assert.ok(r.rmseMM<1.2&&r.roughnessMM<.31);
    assert.ok(r.lagMs<=(hz===30?33:41),JSON.stringify(r));
  }
});
test('an exact click can disambiguate close centers but a midpoint cannot',()=>{
  for(const x of [.5,.53,.515]){
    const lock=new FaceLock(),g=frame(),pair=[box,{...box,x:.53}];
    lock.choose(x,.5,0);
    for(const t of [50,100])lock.observe(pair.reverse(),t,g);
    const s=lock.read(g,110);
    if(x===.515)assert.equal(s,null);else assert.ok(s&&Math.abs(s.x-x)<.001);
  }
});
test('explicit Auto selection cannot pass to a new solo visitor after expiry',()=>{
  const lock=new FaceLock(),g=frame();
  lock.choose(.5,.5,0);
  for(const t of [50,100])lock.observe([box],t,g);
  assert.ok(lock.read(g,110));lock.read(new Uint8Array(g.length),1000);
  assert.ok(lock.requiresSelection);
  for(const t of [3000,3200])lock.observe([{...box,x:.75}],t,frame(120));
  assert.equal(lock.read(frame(120),3210),null);
  lock.choose(.75,.5,3300);
  for(const t of [3350,3400])lock.observe([{...box,x:.75}],t,frame(120));
  assert.ok(lock.read(frame(120),3410));
});

test('two missed captures never reverse steady travel with delayed delivery',()=>{
  for(const latency of [40,80,120])for(const direction of [-1,1]){
    const m=new Motion(1,true),d=new DisplayMotion();
    let last=0,delta=0;
    for(let i=0;i<96;i++){
      const t=i*1000/60,step=Math.max(0,i-42);
      if(i%2===0)m.push([56,58,74,76].includes(i)?null:{...base,x:.5-direction*step*.007},t,t+latency);
      const x=direction*d.step(m.read(t+latency),t+latency,1.15).x*1000;
      if(i>48){
        assert.ok(x>=last-.001);
        assert.ok(Math.abs(x-last-delta)<1.8);
      }
      delta=x-last;last=x;
    }
  }
});

test('one-pixel stationary jitter stays bounded across capture rates and releases on movement',()=>{
  for(const hz of [15,30,60]){
    const m=new Motion(1,true),d=new DisplayMotion();
    let seed=41,sq=0,max=0,last=0;
    for(let i=0;i<720;i++){
      const t=i*1000/60;
      if(i%(60/hz)===0){
        seed=Math.imul(seed,1664525)+1013904223>>>0;
        m.push({...base,x:.5+(seed/2147483648-1)/160},t,t+50);
      }
      const x=d.step(m.read(t+50),t+50,1.15).x*1000;
      if(i>120){sq+=(x-last)**2;max=Math.max(max,Math.abs(x-last))}
      last=x;
    }
    assert.ok(Math.sqrt(sq/599)<.1&&max<.6);
    m.push({...base,x:.44},12000,12050);
    assert.ok(m.read(12050).x>.018);
  }
});

test('delayed 15 Hz video keeps advancing between samples on a 60 Hz display',()=>{
  for(const delay of [40,80,120]){
    const r=run(true,15,.6,.0007,1.15,delay,true);
    assert.ok(r.roughnessMM<.55&&r.rmseMM<1.95&&r.lagMs<=delay+31,JSON.stringify(r));
  }
});

test('uneven delivery keeps solo motion smooth through turns without flattening travel',()=>{
  for(const hz of [15,24,30,60]){
    const motion=new Motion(1,true),display=new DisplayMotion();
    let next=0,square=0,peak=0,last=0,step=0,seed=1,low=0,high=0;
    const frames=Array.from({length:20*hz},(_,i)=>{
      const t=i*1000/hz;
      seed=Math.imul(seed,1664525)+1013904223>>>0;
      return {t,at:t+60+20*(seed/2147483648-1)};
    });
    for(let i=0;i<1200;i++){
      const now=i*1000/60;
      while(frames[next]?.at<=now){
        const {t,at}=frames[next++];
        motion.push({...base,x:.5-.12*Math.sin(Math.max(0,t-1000)*.003)},t,at);
      }
      const x=display.step(motion.read(now),now,1.15).x*1000;
      if(i>100){
        square+=(x-last-step)**2;
        peak=Math.max(peak,Math.abs(x-last));
        low=Math.min(low,x);high=Math.max(high,x);
      }
      step=x-last;last=x;
    }
    assert.ok(high-low>125);
    assert.ok(Math.sqrt(square/1099)<(hz===15?.40:.21));
    assert.ok(peak<(hz===15?4.3:3.8));
    assert.deepEqual(motion.read(20250),motion.read(20500));
    motion.reset();
    assert.deepEqual(motion.read(21000),{x:0,y:0,z:.6});
  }
});
