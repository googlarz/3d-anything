import test from 'node:test';
import assert from 'node:assert/strict';
import { Motion } from '../dist/motion.js';

const neutral = { x: 0, y: 0, z: 0.60 };
const face = { x: 0.5, y: 0.5, span: 0.1, yaw: 0 };
function feed(m, from, sample) {
  for (let t = from; t <= from + 500; t += 25) m.push(sample, t);
}

test('calibration requires a stable frontal window and reset discards it', () => {
  const m = new Motion();
  feed(m, 0, { ...face, yaw: 0.45 });
  for (let t = 550; t <= 950; t += 50) m.push({ ...face, x: t / 1500 }, t);
  assert.equal(m.ready, false);
  feed(m, 1000, { ...face, x: 0.44 });
  assert.equal(m.ready, true);
  assert.deepEqual(m.read(1500), neutral);
  m.reset();
  assert.equal(m.ready, false);
  assert.deepEqual(m.read(1600), neutral);
});

test('unmirrored left and up pixels move the eye right and up, larger faces approach', () => {
  const m = new Motion(3 / 4);
  feed(m, 0, face);
  feed(m, 525, { ...face, x: 0.3, y: 0.3, span: 0.15 });
  const eye = m.read(1025);
  assert.ok(Math.abs(eye.x - 0.084) < 0.001);
  assert.ok(Math.abs(eye.y - 0.063) < 0.001);
  assert.ok(Math.abs(eye.z - 0.4) < 0.001);
});

test('yaw alone does not mimic moving away', () => {
  const m = new Motion();
  feed(m, 0, face);
  feed(m, 525, { ...face, yaw: 0.6, span: face.span * Math.cos(0.6) });
  assert.ok(Math.abs(m.read(1025).z - 0.6) < 1e-6);
});

test('reject invalid and stale samples, bound spikes, decay without further frames', () => {
  const m = new Motion();
  feed(m, 0, face);
  m.push({ ...face, x: 0 }, 525);
  const moved = m.read(525);
  assert.ok(moved.x > 0 && moved.x <= 0.03);
  m.push({ ...face, x: 1 }, 510);
  m.push({ ...face, span: NaN }, 540);
  m.push(null, 550);
  assert.deepEqual(m.read(600), moved);
  assert.ok(m.read(850).x > 0 && m.read(850).x < moved.x);
  assert.deepEqual(m.read(1200), neutral);
  m.push({ ...face, x: 0 }, 1300);
  assert.ok(m.read(1300).x <= 0.06);
});

import { DisplayMotion } from '../dist/motion.js';
test('display motion fills the gaps between 30 Hz measurements at 60 Hz',()=>{
  const m=new Motion(), d=new DisplayMotion();
  const raw=[], smooth=[];
  for(let f=0;f<360;f++){
    const t=f*1000/60;
    if(f%2===0)m.push({...face,x:.5-.13*Math.sin(Math.max(0,t-1000)*.003)},t);
    const target=m.read(t);
    raw.push(target.x);smooth.push(d.step(target,t).x);
  }
  const jump=a=>Math.max(...a.slice(90).map((v,i)=>Math.abs(v-a[i+89])));
  const roughness=a=>Math.sqrt(a.slice(90).reduce((sum,v,i)=>sum+(v-2*a[i+89]+a[i+88])**2,0)/270);
  console.log('Peak frame displacement (mm), original / smooth:',jump(raw)*1000,jump(smooth)*1000);
  console.log('RMS second difference (mm), original / smooth:',roughness(raw)*1000,roughness(smooth)*1000);
  assert.ok(jump(smooth)<.65*jump(raw));
  assert.ok(roughness(smooth)<.2*roughness(raw));
  assert.ok(Math.max(...smooth)>.95*Math.max(...raw));
});

test('smoothing response is stable across frame rates',()=>{
  const values=[30,60,120].map(rate=>{
    const d=new DisplayMotion();
    d.step(neutral,0);
    let p;
    for(let i=1;i<=rate/10;i++)p=d.step({...neutral,x:.1},i*1000/rate);
    return p.x;
  });
  assert.ok(Math.max(...values)-Math.min(...values)<1e-8);
  assert.ok(values.every(x=>x>.09&&x<.1));
});

test('moving fallback rejects sparse hits but recovers at both low and high rates',()=>{
  for(const hz of [15,30,165,240]){
    const m=new Motion(9/16,true);
    const step=1000/hz;
    for(let i=0;i<3*hz;i++)m.push(i%3===0?face:null,i*step);
    assert.equal(m.ready,false);
    for(let i=3*hz;i<5*hz;i++)m.push({...face,x:i%2?.4:.6},i*step);
    assert.equal(m.ready,true);
  }
});

test('stable 3–4 Hz calibration tolerates timestamp jitter without accepting long stalls',()=>{
  for(const period of [250,250.1,260,275,276,333,375,376,500]){
    const m=new Motion(9/16,true);
    for(let i=0;i<5;i++)m.push(face,i*period);
    assert.equal(m.ready,false);
    m.push(face,5*period);
    assert.equal(m.ready,period<=375,'period '+period);
  }
  const interrupted=new Motion(9/16,true);
  for(let i=0;i<5;i++)interrupted.push(face,i*260);
  interrupted.push(null,1150);
  interrupted.push(face,1300);
  assert.equal(interrupted.ready,false);
});

test('regular slow cameras retain lateral range, but missed frames still limit re-entry',()=>{
  for(const hz of [4,5,6,7,10,15,30])for(const direction of [-1,1]){
    const m=new Motion(9/16,true);
    const at=mm=>({...face,x:.5-direction*mm*face.span/63});
    for(let i=0;i<=hz*3;i++){
      const t=i*1000/hz;
      m.push(at(Math.max(0,t-2000)*.14),t);
    }
    const position=m.read(hz<=6?3125:3000).x*direction;
    assert.ok(position>.135&&position<.145,hz+' Hz: '+position);
  }
  for(const gap of [200,250,275,310,500]){
    for(const missing of [true,false]){
      const m=new Motion(9/16,true);
      for(let i=0;i<=30;i++)m.push(face,i*33);
      if(missing)m.push(null,990+gap/2);
      m.push({...face,x:.41},990+gap);
      assert.ok(m.read(990+gap).x<=.021001);
    }
  }
});

test('slow cadence sweep bounds error over 100 phases, including reversals and noise',()=>{
  for(const hz of [4,5,6]){
    let square=0,count=0,maxStep=0;
    for(let i=0;i<100;i++){
      const m=new Motion(9/16,true);
      let previous=0;
      for(let j=0;j<=8*hz;j++){
        const t=1000*j/hz,phase=i*.06;
        // Start at neutral in every phase. Units are mm, samples include 0.7 mm noise.
        const goal=t<2000?0:100*(Math.sin((t-2000)*.0015+phase)-Math.sin(phase));
        const measured=goal+.7*Math.sin(t*.07+i);
        m.push({...face,x:.5-measured*.115/63,span:.115},t);
        const estimate=m.read(t+125).x*1000;
        if(t>2000){
          square+=(estimate-goal)**2;
          count++;
          maxStep=Math.max(maxStep,Math.abs(estimate-previous));
        }
        previous=estimate;
      }
    }
    const rms=Math.sqrt(square/count);
    assert.ok(rms<3&&maxStep<=42.001,JSON.stringify({hz,rms,maxStep}));
  }
});

test('sustained motion on one axis cannot unlock a spike on the other',()=>{
  for(const axis of ['x','y']){
    const other=axis==='x'?'y':'x',m=new Motion(1,true);
    for(let i=0;i<=8;i++)m.push(face,i*250);
    m.push({...face,[axis]:.44},2250);
    assert.ok(m.read(2250)[axis]<=.021001);
    m.push({...face,[axis]:.38,[other]:.42},2500);
    const eye=m.read(2625);
    assert.ok(eye[axis]>.05&&eye[other]<=.021001);
    m.push(null,2625);
    m.push({...face,[axis]:.32,[other]:.42},2750);
    assert.ok(m.read(2750)[axis]-eye[axis]<=.021001);
  }
});

import {simulate,stress} from '../scripts/cadence-bench.mjs';
test('60 Hz display bounds both lag-inclusive error and jumps under slow delivery',()=>{
  for(const [hz,limit] of [[4,23],[5,19],[6,16]]){
    for(const delay of [0,100]){
      const r=simulate(hz,delay);
      assert.ok(r.rmsMM<limit+delay*.11&&r.maxStepMM<4.6,JSON.stringify(r));
    }
  }
});

test('glide starts on delivery, completes before the next slow frame and resets cleanly',()=>{
  const m=new Motion(1,true);
  for(let i=0;i<=8;i++)m.push(face,i*250,i*250+200);
  m.push({...face,x:.44},2250,2450);
  m.push({...face,x:.38},2500,2700);
  const x=m.read(2700).x;
  assert.ok(x<.034);
  assert.ok(m.read(2760).x>x);
  assert.deepEqual(m.read(2825),m.read(2900));
  m.reset();
  assert.deepEqual(m.read(2710),neutral);
});

test('rapid reversals on a jittery 5 Hz camera do not trigger runaway catch-up',()=>{
  for(const noise of [.7,2]){
    const r=stress(5,1.1,50,noise);
    assert.ok(r.rmsMM<44&&r.maxStepMM<6,JSON.stringify(r));
  }
});

test('3 Hz camera confirms a sustained position change but ignores one spike',()=>{
  const m=new Motion(9/16,true);
  for(let i=0;i<8;i++)m.push(face,i*335);
  const moved={...face,x:.27};
  m.push(moved,8*335);
  assert.equal(m.read(8*335).x,0);
  for(let i=9;i<=15;i++)m.push(moved,i*335);
  assert.ok(m.read(15*335).x>.08);
});

test('return after loss eases the first correction from delivery time',()=>{
  for(const delay of [0,150,220])for(const direction of [-1,1]){
    const m=new Motion(1,true);
    for(let i=0;i<=30;i++)m.push(face,i*33,i*33+delay);
    m.push(null,1100,1100+delay);
    m.push({...face,x:.5-.1*direction},1550,1550+delay);
    const first=m.read(1550+delay).x*direction;
    assert.ok(first>0&&first<=.0121,String(first));
    assert.ok(m.read(1590+delay).x*direction>.020);
  }
});

test('slow jitter still confirms consecutive jumps without accepting a skipped frame',()=>{
  for(const [short,long] of [[225,275],[275,365],[290,375]]){
    const m=new Motion(1,true);
    for(let i=0;i<9;i++)m.push(face,i*short);
    const jump={...face,x:.26};
    m.push(jump,9*short);
    assert.equal(m.read(9*short).x,0);
    m.push(jump,9*short+long);
    assert.ok(m.read(9*short+long).x>0,'unconfirmed '+short+'/'+long);
    const other={...face,x:.8};
    m.push(other,10*short+long);
    m.push(other,10*short+long+400);
    assert.ok(m.read(10*short+long+400).x>0);
  }
});
