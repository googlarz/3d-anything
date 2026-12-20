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

test('stable 4 Hz calibration tolerates timestamp jitter without accepting long stalls',()=>{
  for(const period of [250,250.1,260,275,276]){
    const m=new Motion(9/16,true);
    for(let i=0;i<5;i++)m.push(face,i*period);
    assert.equal(m.ready,false);
    m.push(face,5*period);
    assert.equal(m.ready,period<=275,'period '+period);
  }
  const interrupted=new Motion(9/16,true);
  for(let i=0;i<5;i++)interrupted.push(face,i*260);
  interrupted.push(null,1150);
  interrupted.push(face,1300);
  assert.equal(interrupted.ready,false);
});
