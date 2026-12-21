import test from 'node:test';
import assert from 'node:assert/strict';
import { FaceLock } from '../dist/fusion.js';
import { Patch } from '../dist/local.js';

// A deterministic continuous image sampled at arbitrary translations and sizes.
// The background stays put as the viewer moves.
function portrait(dx = 0, dy = 0, scale = 1, gain = 1, bias = 0) {
  const frame = new Uint8Array(160 * 90);
  for (let j = 0; j < 90; j++) for (let i = 0; i < 160; i++) {
    const x = (i - 80 - dx) / scale, y = (j - 45 - dy) / scale;
    const blob = (cx, cy, w, h) => Math.exp(-(((x-cx)/w)**2 + ((y-cy)/h)**2));
    let v = 50 + 10 * Math.cos(i * 0.3 + j * 0.6);
    if ((x/22)**2 + (y/26)**2 < 1) {
      v = 155 + 13*Math.sin(x*0.68+y*0.43) + 10*Math.cos(x*0.32-y*1.12)
        + 7*Math.cos(x*1.75+y*0.69) + x
        - 95*blob(-8,-5,4,2) - 103*blob(8,-5,4,2)
        + 38*blob(1,1,2,4) - 70*blob(0,8,7,1.8);
    }
    frame[j*160+i] = Math.max(0, Math.min(255, Math.round(v*gain+bias)));
  }
  return frame;
}

function check(sample, dx, dy, scale = 1, tolerance = 0.35) {
  assert.ok(sample, 'unexpected dropout');
  const error = Math.hypot(sample.x*160 - 80 - dx, sample.y*90 - 45 - dy);
  assert.ok(error < tolerance, `translation error ${error}px at (${dx},${dy})`);
  assert.ok(Math.abs(sample.span / 0.115 - scale) < 0.035, `scale ${sample.span / 0.115} vs ${scale}`);
}

test('follows subpixel movement under changes in brightness and contrast', () => {
  const p = new Patch();
  check(p.read(portrait()), 0, 0);
  for (let i = 1; i <= 45; i++) {
    const dx = 13*Math.sin(i/4), dy = 7*Math.sin(i/3);
    check(p.read(portrait(dx, dy, 1, 0.62, 36)), dx, dy);
  }
});

test('follows a gradual zoom in both directions', () => {
  const p = new Patch();
  p.read(portrait());
  for (let i = 1; i <= 60; i++) {
    const size = 1 + 0.25*Math.sin(i/9);
    check(p.read(portrait(i/4, -i/6, size)), i/4, -i/6, size, 0.5);
  }
});

test('rejects occlusion and flat frames without drifting from the initial template', () => {
  const p = new Patch();
  assert.equal(p.read(new Uint8Array(160*90).fill(140)), null);
  check(p.read(portrait()), 0, 0);
  const hidden = portrait(2, 0);
  for (let y = 0; y < 90; y++) hidden.fill(148, y*160, y*160+82);
  for (let i = 0; i < 6; i++) assert.equal(p.read(hidden), null);
  assert.equal(p.read(new Uint8Array(160*90).fill(90)), null);
  check(p.read(portrait(3, -2)), 3, -2);
});

test('gates implausible jumps and confirms consistent relocation after loss', () => {
  const p = new Patch();
  p.read(portrait());
  assert.equal(p.read(portrait(9, -1)), null);
  check(p.read(portrait(-2, 1)), -2, 1);
  const far = portrait(39,-15);
  assert.equal(p.read(far), null);
  let sample = null;
  for (let n = 0; n < 4 && !sample; n++) sample = p.read(far);
  check(sample, 39, -15);
});

test('unrelated texture and low-contrast flicker cannot acquire a target', () => {
  const p = new Patch();
  p.read(portrait());
  for (let n = 0; n < 10; n++) {
    const noise = Uint8Array.from({ length: 160 * 90 }, (_, i) =>
      128 + (n % 2 ? 110 : 3) * Math.sin(i*3.13+n)*Math.cos(i*0.74));
    assert.equal(p.read(noise), null);
  }
  check(p.read(portrait()), 0, 0);
});

test('a remote candidate is discarded when the next frame contradicts it', () => {
  const p = new Patch();
  p.read(portrait());
  const blank = new Uint8Array(160*90);
  assert.equal(p.read(blank), null);
  assert.equal(p.read(blank), null);
  assert.equal(p.read(portrait(39, -15)), null);
  assert.equal(p.read(portrait(-36, 11)), null);
  check(p.read(portrait(1, 1)), 1, 1);
});

// Approximate a viewer rolling and turning their head, moving their mouth,
// and briefly covering one eye. Independent moving highlights and a static
// textured wall make individual image regions unreliable.
function movingFace(t, { other = false, occluded = false, roll=.26, turn=.42 } = {}) {
  const frame = new Uint8Array(160*90);
  const x = 80 + 17*Math.sin(t/12), y = 45 + 8*Math.sin(t/8);
  const angle = roll*Math.sin(t/15), yaw = turn*Math.sin(t/13);
  const c = Math.cos(angle), s = Math.sin(angle), scale = 1 + 0.07*Math.sin(t/11);
  for (let j = 0; j < 90; j++) for (let i = 0; i < 160; i++) {
    const u = ((i-x)*c + (j-y)*s) / (scale*Math.cos(yaw));
    const v = ((j-y)*c - (i-x)*s) / scale;
    const blob = (cx, cy, w, h) => Math.exp(-(((u-cx)/w)**2 + ((v-cy)/h)**2));
    let value = 95 + 32*Math.sin(i/2)*Math.cos(j/5) + 10*Math.sin(i+j);
    if ((u/22)**2 + (v/26)**2 < 1) {
      value = 150 + 6*Math.cos(u*0.68+v*0.29) + 6*Math.sin(u*0.32-v*1.12)
        + 7*Math.cos(u*1.15+v*0.66) + u
        - 95*blob(other ? -5 : -8,-5,4,2) - 103*blob(other ? 6 : 8,-5,4,2)
        + 38*blob(1 + 4*yaw,1,2,4) - 70*blob(0,other ? 12 : 8+Math.sin(t/4),7,1.8);
      value += 22*blob(3*Math.sin(t/9),-6,2,3);
      if (occluded && u < -1 && v < -1) value = 47 + 4*Math.sin(j);
    }
    frame[j*160+i] = Math.max(0, Math.min(255, Math.round(value + 13*Math.sin(t/22))));
  }
  return { frame, x, y, scale };
}

test('retains the original face through roll, expression changes and a covered eye', () => {
  const p = new Patch();
  for (let i = 0; i < 120; i++) {
    const { frame, x, y, scale } = movingFace(i, { occluded: i >= 55 && i <= 76 });
    const m = p.read(frame);
    assert.ok(m, 'dropout at ' + i);
    const error = Math.hypot(m.x*160 - x, m.y*90 - y);
    assert.ok(error < 1.8, 'wrong position at ' + i + ': ' + error);
    assert.ok(Math.abs(m.span/0.115 - scale) < 0.12, 'wrong scale at ' + i);
  }
});

test('rejects a different face after loss, then recognizes the original when it returns', () => {
  const p = new Patch();
  p.read(movingFace(0).frame);
  for (let i = 0; i < 12; i++) assert.equal(p.read(new Uint8Array(160*90)), null);
  for (let i = 0; i < 16; i++) assert.equal(p.read(movingFace(i, { other: true }).frame), null);
  let sample;
  for (let i = 0; i < 4 && !sample; i++) sample = p.read(movingFace(0).frame);
  check(sample, 0, 0);
});

test('accepts a detector-provided center away from the image midpoint', () => {
  const p = new Patch(48, 62);
  check(p.read(portrait(-32, 17)), -32, 17);
  check(p.read(portrait(-29, 15)), -29, 15);
});

test('reacquires the original at a new position and angle after a long interruption', () => {
  const p = new Patch();
  p.read(movingFace(0).frame);
  for (let i = 0; i < 13; i++) assert.equal(p.read(new Uint8Array(160*90)), null);
  const target = movingFace(22);
  let sample;
  for (let i = 0; i < 6 && !sample; i++) sample = p.read(target.frame);
  assert.ok(sample);
  assert.ok(Math.hypot(sample.x*160 - target.x, sample.y*90 - target.y) < 1.5);
});

test('does not jump to a stationary lookalike visible during calibration', () => {
  const p = new Patch();
  const poster = portrait(49, 0);
  const scene = dx => {
    const frame = portrait(dx, 0);
    for (let j = 0; j < 90; j++) frame.set(poster.subarray(j*160+105, (j+1)*160), j*160+105);
    return frame;
  };
  check(p.read(scene(0)), 0, 0);
  for (let i = 0; i < 12; i++) assert.equal(p.read(poster), null);
  let sample;
  for (let i = 0; i < 5 && !sample; i++) sample = p.read(scene(-32));
  check(sample, -32, 0);
});

test('after a quiet occlusion the returning pattern triggers early search and still requires confirmation',()=>{
  const p=new Patch();
  check(p.read(portrait()),0,0);
  const blank=new Uint8Array(160*90).fill(50);
  for(let i=0;i<9;i++)assert.equal(p.read(blank),null);
  assert.equal(p.read(portrait(28,0)),null);
  check(p.read(portrait(29,0)),29,0);
});

test('a displaced return after one missed frame can confirm before the 5 Hz lock expires',()=>{
  const initial=portrait(),blank=new Uint8Array(160*90).fill(50);
  for(const dx of [-36,28,40]){
    const lock=new FaceLock('locked'),box={x:.5,y:47/90,size:.2};
    lock.observe([box],0,initial);
    lock.observe([box],200,initial);
    const start=lock.read(initial,400);
    assert.ok(start);
    assert.equal(lock.read(blank,600),null);
    assert.equal(lock.read(portrait(dx,0),800),null,'no unconfirmed jump');
    const sample=lock.read(portrait(dx+1,0),1000);
    assert.ok(sample,'return at '+dx);
    assert.ok(Math.abs((sample.x-start.x)*160-dx-1)<.35);
  }
});

test('a changing blank occluder cannot delay a displaced return at 6 Hz',()=>{
  const lock=new FaceLock('locked'),box={x:.5,y:47/90,size:.2};
  const initial=portrait(),blank=new Uint8Array(160*90);
  lock.observe([box],0,initial);
  lock.observe([box],167,initial);
  assert.ok(lock.read(initial,334));
  assert.equal(lock.read(blank,501),null);
  assert.equal(lock.read(blank.fill(90),668),null);
  assert.equal(lock.read(portrait(28,0),835),null);
  const sample=lock.read(portrait(29,0),1002);
  assert.ok(sample&&Math.abs(sample.x*160-109)<.35);
});

test('slow streams confirm a sudden displacement within two frames without a blank',()=>{
  let hits=0;
  for(const dt of [200,250,333])for(const dx of [-40,-28,-18,18,28,40]){
    const lock=new FaceLock('locked'),box={x:.5,y:47/90,size:.2},g=portrait();
    lock.observe([box],0,g);lock.observe([box],dt,g);
    assert.ok(lock.read(g,2*dt));
    assert.equal(lock.read(portrait(dx,0),3*dt),null);
    const m=lock.read(portrait(dx+1,0),4*dt);
    if(m&&Math.abs(m.x*160-81-dx)<.5)hits++;
  }
  assert.equal(hits,18);
});

test('nearby tilted viewer returns after crowd occlusion with no distant search',()=>{
  let hits=0;
  for(const t of [9,12,16,19,22,25,29,32]){
    const p=new Patch(),first=movingFace(0).frame;
    p.read(first);
    for(let i=0;i<8;i++)assert.equal(p.read(new Uint8Array(14400),false,true),null);
    const target=movingFace(t);
    const dx=Math.round(target.x-80),dy=Math.round(target.y-45);
    const g=Uint8Array.from(first,(_,i)=>target.frame[i+dx+160*dy]??0);
    const a=p.read(g,false,true),b=p.read(g,false,true);
    if(b&&Math.hypot(b.x*160-80,b.y*90-45)<1.5)hits++;
    if(a)assert.ok(Math.hypot(a.x*160-80,a.y*90-45)<1.5);
  }
  assert.equal(hits,8);
});

test('crowd recovery rejects a different nearby face and retains the returning moving viewer',()=>{
  let retained=0;
  for(const start of [10,14,18,22,26]){
    const p=new Patch();
    p.read(movingFace(0).frame);
    const centered=(t,other)=>{
      const {frame,x,y}=movingFace(t,{other});
      const offset=Math.round(x-80)+160*Math.round(y-45);
      return Uint8Array.from(frame,(_,i)=>frame[i+offset]??0);
    };
    for(let i=0;i<8;i++)assert.equal(p.read(new Uint8Array(14400),false,true),null);
    for(let i=0;i<10;i++)assert.equal(p.read(centered(start+i,true),false,true),null);
    assert.equal(p.read(centered(start,false),false,true),null);
    for(let i=1;i<=12;i++){
      const m=p.read(centered(start+i,false),false,true);
      if(m&&Math.hypot(m.x*160-80,m.y*90-45)<2)retained++;
    }
  }
  assert.equal(retained,60);
});

test('crowd return tolerates small lateral motion and illumination changes in both directions',()=>{
  let hits=0;
  for(const sign of [-1,1])for(const dx of [-5,-3,3,5])for(const t of [12,18,24,30]){
    const p=new Patch();
    function scene(i,shift,gain){
      const {frame,x,y}=movingFace(i);
      return Uint8Array.from(frame,(_,j)=>{
        const col=80+sign*(j%160-80-shift)+Math.round(x-80);
        const row=Math.floor(j/160)+Math.round(y-45);
        return (frame[row*160+col]??0)*gain+12;
      });
    }
    p.read(scene(0,0,1));
    for(let i=0;i<8;i++)p.read(new Uint8Array(14400),false,true);
    p.read(scene(t,dx,.8),false,true);
    const m=p.read(scene(t+1,dx,.8),false,true);
    if(m&&Math.hypot(m.x*160-80-dx,m.y*90-45)<2)hits++;
  }
  assert.equal(hits,32);
});

test('moderate lateral jumps need only two good frames and never bypass crowd protection',()=>{
  let hits=0;
  for(const dx of [-20,-16,-12,12,16,20]){
    const p=new Patch(),crowd=new Patch(),g=portrait();
    p.read(g);crowd.read(g);
    const first=portrait(dx,0),second=portrait(dx+1,0);
    assert.equal(p.read(first),null);
    const m=p.read(second);
    if(m&&Math.abs(m.x*160-81-dx)<.5)hits++;
    assert.equal(crowd.read(first,false,true),null);
    assert.equal(crowd.read(second,false,true),null);
  }
  assert.equal(hits,6);
});

test('uniform occlusions skip global searches without delaying a displaced return',()=>{
  const p=new Patch(),g=portrait();
  p.read(g);
  let sweeps=0;
  const recover=p.recover.bind(p);
  p.recover=(...args)=>{sweeps++;return recover(...args)};
  for(let i=0;i<30;i++)assert.equal(p.read(new Uint8Array(14400).fill(i*7)),null);
  assert.equal(sweeps,0);
  assert.equal(p.read(portrait(28,0)),null);
  check(p.read(portrait(29,0)),29,0);
});

test('two returning frames suffice after a single blank at normal rates',()=>{
  let hits=0;
  for(const dx of [-38,-24,-14,14,24,38]){
    const p=new Patch();
    p.read(portrait());
    assert.equal(p.read(new Uint8Array(14400).fill(60)),null);
    assert.equal(p.read(portrait(dx,0)),null);
    const m=p.read(portrait(dx+1,0));
    if(m&&Math.abs(m.x*160-81-dx)<.5)hits++;
  }
  assert.equal(hits,6);
});

test('short crowd interruptions recover tilted viewers without a one-frame handoff',()=>{
  let hits=0;
  for(const misses of [1,2])for(const t of [12,16,19,22,25,29]){
    const p=new Patch();
    p.read(movingFace(0).frame);
    for(let i=0;i<misses;i++)p.read(new Uint8Array(14400),false,true);
    const centered=i=>{
      const {frame,x,y}=movingFace(i);
      const offset=Math.round(x-80)+160*Math.round(y-45);
      return Uint8Array.from(frame,(_,j)=>frame[j+offset]??0);
    };
    assert.equal(p.read(centered(t),false,true),null);
    const m=p.read(centered(t+1),false,true);
    if(m&&Math.hypot(m.x*160-80,m.y*90-45)<2)hits++;
  }
  assert.equal(hits,12);
});

test('brief crowd occlusion rejects a passing face before reacquiring the moving viewer',()=>{
  const initial=movingFace(0).frame,blank=new Uint8Array(14400);
  for(let t=3;t<=60;t+=3)for(const dx of [-4,0,4])for(const dy of [-3,3]){
    const p=new Patch();
    p.read(initial);
    function scene(i,other){
      const a=movingFace(i,{other});
      const offset=Math.round(a.x-80-dx)+160*Math.round(a.y-45-dy);
      return Uint8Array.from(a.frame,(_,k)=>.71*(a.frame[k+offset]??0)+28);
    }
    assert.equal(p.read(blank,false,true),null);
    assert.equal(p.read(scene(t,true),false,true),null,'handoff at '+[t,dx,dy]);
    let recovered=false;
    for(let i=0;i<3;i++){
      const m=p.read(scene(t+i,false),false,true);
      if(!m)continue;
      assert.ok(Math.hypot(m.x*160-80-dx,m.y*90-45-dy)<2);
      recovered=true;
    }
    assert.ok(recovered,'missed return at '+[t,dx,dy]);
  }
});

test('pixel-aligned tracking remains exact under integer shifts and brightness changes',()=>{
  const p=new Patch();
  for(let i=0;i<80;i++){
    const dx=Math.round(12*Math.sin(i/5)),dy=Math.round(6*Math.sin(i/4));
    const g=portrait(dx,dy,1,1,i%10);
    check(p.read(g),dx,dy,1,.001);
  }
});

test('moving relocation confirms when the viewer keeps moving through the second frame',()=>{
  let hits=0;
  for(const sign of [-1,1])for(const distance of [12,16,20,28])for(const step of [6,7,8]){
    const p=new Patch();
    p.read(portrait());
    p.read(new Uint8Array(14400));
    assert.equal(p.read(portrait(sign*distance,0)),null);
    const dx=sign*(distance+step),m=p.read(portrait(dx,0));
    if(m&&Math.abs(m.x*160-80-dx)<.5)hits++;
  }
  assert.equal(hits,24);
});

test('reversed, sideways and crowd motion cannot use the extended confirmation gate',()=>{
  for(const [x,y,crowd] of [[22,0,false],[28,7,false],[35,0,true],[38,0,false]]){
    const p=new Patch();
    p.read(portrait());
    p.read(new Uint8Array(14400));
    assert.equal(p.read(portrait(28,0)),null);
    assert.equal(p.read(portrait(x,y),false,crowd),null);
    check(p.read(portrait()),0,0);
  }
});

test('a displaced return after a textured occluder confirms on its second frame',()=>{
  for(const dx of [-36,-28,28,36]){
    const p=new Patch();
    p.read(portrait());
    const cover=Uint8Array.from({length:14400},(_,i)=>(i*31)%251);
    assert.equal(p.read(cover),null);
    assert.equal(p.read(portrait(dx)),null);
    check(p.read(portrait(dx)),dx,0);
  }
});

test('late detector validation follows the capture position through lateral travel',()=>{
  for(const sign of [-1,1])for(const delay of [3,4,5,6]){
    const lock=new FaceLock('locked');
    const box={x:.5,y:.5+1/90,size:.16};
    for(const t of [0,50])lock.observe([box],t,portrait());
    let pending;
    for(let i=0;i<120;i++){
      const dx=sign*3*(10-Math.abs(i%20-10)),g=portrait(dx),t=100+i*33;
      const sample=lock.read(g,t);
      assert.ok(sample,'lost at '+[sign,delay,i]);
      assert.ok(Math.abs(sample.x*160-80-dx)<1);
      if(i%10===0){
        lock.startScan(t);
        pending={t,box:{...box,x:.5+dx/160},g};
      }
      if(i%10===delay)lock.observe([pending.box],pending.t,pending.g);
    }
  }
});

import {Motion,DisplayMotion} from '../dist/motion.js';

test('solo motion retains the target and bounds display steps through natural turns',()=>{
  let tracked=0,total=0,maxStep=0,square=0,steps=0;
  for(const hz of [15,30,60])for(const latency of [0,70,130,195])for(const frequency of [.35,.58]){
    const lock=new FaceLock(),motion=new Motion(9/16,true),display=new DisplayMotion();
    const box={x:.5,y:.5+1/90,size:.16};
    for(const t of [0,50])lock.observe([box],t,portrait());
    let pending,last=0,delta=0,low=0,high=0;
    for(let i=0;i<60*7;i++){
      const t=100+i*1000/60;
      if(i%(60/hz)===0){
        const dx=16*Math.sin(Math.max(0,t-1100)/1000*frequency*2*Math.PI);
        const gray=portrait(dx);
        if(pending&&t-pending.t>=latency){
          lock.observe([pending.box],pending.t,pending.gray);
          pending=undefined;
        }
        const sample=lock.read(gray,t);
        if(sample&&Math.abs(sample.x*160-80-dx)<1)tracked++;
        total++;
        motion.push(sample&&{...sample,span:.115},t,t+45);
        if(i%20===0&&!pending){
          lock.startScan(t);
          pending={t,box:{...box,x:.5+dx/160},gray};
        }
      }
      const x=display.step(motion.read(t+45),t+45,1.15).x*1000;
      if(i>60){
        low=Math.min(low,x);high=Math.max(high,x);
        maxStep=Math.max(maxStep,Math.abs(x-last));
        square+=(x-last-delta)**2;
        steps++;
      }
      delta=x-last;last=x;
    }
    assert.ok(high-low>95,'must keep lateral range');
  }
  assert.equal(tracked,total);
  assert.ok(maxStep<5);
  assert.ok(Math.sqrt(square/steps)<.21);
});

test('solo roll, yaw and expression changes survive uneven capture intervals',()=>{
  const frames=Array.from({length:180},(_,i)=>movingFace(i));
  const patterns=[[1,2,1,3,1,4],[1,1,1,5,1,2],[2,3,2,4,2,5],[1,1,6,1,1,1],[3,4,5,3],[2,2,3,2,2,5,2,3]];
  let total=0,misses=0;
  for(const pattern of patterns)for(let phase=0;phase<pattern.length;phase++){
    const patch=new Patch();
    let run=0;
    for(let i=0,k=phase;i<frames.length;i+=pattern[k++%pattern.length]){
      const {frame,x,y}=frames[i];
      const sample=patch.read(frame);
      total++;
      if(!sample){
        misses++;
        assert.ok(++run<=3,'prolonged dropout at '+i);
        continue;
      }
      run=0;
      assert.ok(Math.hypot(sample.x*160-x,sample.y*90-y)<2,'wrong position at '+i);
    }
  }
  assert.equal(total,2828);
  assert.ok(misses<=70,'missed '+misses);
});

test('motion history cannot carry an old patch across a crowd or a blank frame',()=>{
  for(const crowd of [true,false]){
    const p=new Patch();
    for(const dx of [0,3,6,9])check(p.read(portrait(dx)),dx,0);
    if(!crowd)assert.equal(p.read(new Uint8Array(14400)),null);
    assert.equal(p.read(portrait(22),false,crowd),null);
    check(p.read(portrait(9),false,crowd),9,0);
  }
});

test('after a tilted interruption recover the original and reject a nearby replacement',()=>{
  const frames=Array.from({length:152},(_,i)=>movingFace(i*.9,{roll:.51,turn:.56}));
  const blank=new Uint8Array(14400);
  for(const other of [false,true]){
    let hits=0;
    for(let i=12;i<140;i+=7){
      const p=new Patch();
      for(let j=0;j<i;j+=2)p.read(frames[j].frame);
      for(let j=0;j<5;j++)assert.equal(p.read(blank),null);
      for(let j=i+5;j<=i+6;j++){
        const {frame,x,y}=other?movingFace(j*.9,{other,roll:.51,turn:.56}):frames[j];
        const sample=p.read(frame);
        if(other)assert.equal(sample,null);
        if(!sample)continue;
        assert.ok(Math.hypot(sample.x*160-x,sample.y*90-y)<2);
        if(j===i+6)hits++;
      }
    }
    assert.equal(hits,other?0:19);
  }
});
