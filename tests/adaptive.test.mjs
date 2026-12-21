import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
import {Viewers} from '../dist/viewers.js';
import {TiltAwareFaces} from '../dist/faces.js';
import {portrait} from './portrait.mjs';
import {Resolution} from '../dist/render.js';
import {diagnose} from '../dist/monitor.js';
import {run} from '../scripts/motion-bench.mjs';

test('local detector falls back on relocation and full scans reveal a second viewer',()=>{
  const detector=new TiltAwareFaces(),frame=new Uint8Array(256*144).fill(65);
  portrait(frame,80,55,60);
  const [region]=detector.detect(frame,256,144);
  assert.ok(region);
  portrait(frame.fill(65),170,80,40);
  assert.ok(Math.abs(detector.detect(frame,256,144,region)[0].x*256-170)<5);
  portrait(frame,80,55,60);
  assert.equal(detector.detect(frame,256,144).length,2);
});
test('geometric IDs follow motion across reordered detections, short gaps and expiry',()=>{
  const v=new Viewers(),box=x=>({x,y:.5,size:.22});
  const [a,b]=v.update([box(.3),box(.7)],0,1);
  v.selected=a.id;
  assert.deepEqual(v.update([box(.59),box(.41)],330,1).map(t=>t.id),[b.id,a.id]);
  assert.deepEqual(v.update([box(.48),box(.52)],660,1).map(t=>t.id),[b.id,a.id]);
  v.update([],800,1);
  assert.equal(v.update([box(.63)],990,1)[0].id,v.selected);
  assert.notEqual(v.update([box(.63)],2300,1)[0].id,v.selected);
  v.clear();assert.equal(v.selected,undefined);
});
test('delivery compensation reduces simulated lag while respecting position limits',()=>{
  const r=run(true,30,.6,.0007,1.15,80,true);
  assert.ok(r.lagMs<107&&r.rmseMM<2&&r.roughnessMM<.4,JSON.stringify(r));
});
test('resolution responds to combined pressure and recovers with hysteresis',()=>{
  const r=new Resolution();
  for(let i=0;i<=55;i++)r.sample(19*i,15);
  assert.equal(r.sample(1064,15),.875);
  for(let i=1;i<=270;i++)r.sample(1064+16*i,3);
  assert.equal(r.sample(5400,3),1);
});
test('diagnostics distinguish stalls, processing and delivery',()=>{
  const r={p95:17,coverage:100};
  assert.match(diagnose({...r,coverage:30},0,null),/gaps/);
  assert.match(diagnose(r,20,0),/processing/);
  assert.match(diagnose(r,1,100),/delivery/);
  assert.match(diagnose({...r,p95:35},0,0),/display/);
});
test('one classic script mounts and restores layers without camera access',()=>{
  const {window:w}=new JSDOM('<div data-depth="10"></div>',{runScripts:'outside-only',pretendToBeVisual:true});
  try{
    w.eval(readFileSync('dist/3d-anything.js','utf8'));
    const layer=w.document.querySelector('div');
    const view=w.ThreeDAnything.enable();
    assert.equal(view.controller.active,false);
    assert.ok(layer.style.translate);
    view.dispose();assert.equal(layer.style.translate,'');
  }finally{w.close()}
});

test('data-auto mounts on script insertion and never requests camera access',()=>{
  const {window:w}=new JSDOM('<div data-depth="10"></div>',{runScripts:'dangerously',pretendToBeVisual:true});
  try{
    let requests=0;
    Object.defineProperty(w.navigator,'mediaDevices',{value:{getUserMedia(){requests++}}});
    const script=w.document.createElement('script');
    script.setAttribute('data-auto','');
    script.textContent=readFileSync('dist/3d-anything.js','utf8');
    w.document.body.append(script);
    const view=w.ThreeDAnything.view;
    assert.equal(view.controller.active,false);
    assert.equal(requests,0);
    view.dispose();
  }finally{w.close()}
});

const face=x=>({x,y:.5,size:.2});
test('merged detection cannot inherit either viewer in either order',()=>{
  for(const order of [[.42,.58],[.58,.42]]){
    const v=new Viewers(),initial=v.update(order.map(face),0,1);
    for(let i=1;i<=16;i++){
      const [merged]=v.update([face(.5)],i*50,1);
      assert.ok(!initial.some(t=>t.id===merged.id));
    }
    assert.deepEqual(v.update(order.map(face),900,1).map(t=>t.id),initial.map(t=>t.id));
  }
});
test('rapid correction followed by a detector pause retains a stationary viewer',()=>{
  const v=new Viewers(),[first]=v.update([face(.4)],0,1);
  v.update([face(.45)],50,1);
  assert.equal(v.update([face(.45)],500,1)[0].id,first.id);
});
test('a stale observation cannot rewind geometry',()=>{
  const v=new Viewers(),[first]=v.update([face(.4)],100,1);
  assert.deepEqual(v.update([face(.52)],50,1),[]);
  assert.equal(v.update([face(.4)],400,1)[0].id,first.id);
});

test('two tied neighbors never send the chosen ID to a third face',()=>{
  for(const order of [[.45,.55,.65],[.65,.55,.45]]){
    const v=new Viewers(),[a]=v.update([face(.5)],0,1);
    v.selected=a.id;
    assert.ok(v.update(order.map(face),100,1).every(t=>t.id!==a.id));
  }
});
test('a split detector box cannot leave phantom tracks blocking a return',()=>{
  const v=new Viewers(),[a]=v.update([face(.5)],0,1);
  for(let t=50;t<=500;t+=50)v.update([face(.49),face(.51)],t,1);
  assert.equal(v.update([face(.5)],550,1)[0].id,a.id);
});
test('a sudden foreground scale change cannot steal a geometric ID',()=>{
  const v=new Viewers(),[a]=v.update([face(.5)],0,1);
  assert.notEqual(v.update([{...face(.5),size:.55}],100,1)[0].id,a.id);
  assert.equal(v.update([face(.5)],200,1)[0].id,a.id);
});
test('track capacity preserves a selected viewer during a short occlusion',()=>{
  const v=new Viewers(),[a]=v.update([face(.1)],0,1);
  v.selected=a.id;
  for(const y of [.1,.9])v.update(Array.from({length:8},(_,i)=>({x:.3+.08*i,y,size:.07})),1000*y,1);
  assert.ok(v.selectedLive);
  assert.equal(v.update([face(.1)],950,1)[0].id,a.id);
  v.update([],2200,1);assert.equal(v.selectedLive,false);
});
test('frequent slow frames trigger relief even when average looks smooth',()=>{
  const r=new Resolution();
  let time=0;r.sample(0);
  for(let i=1;i<=70;i++)r.sample(time+=i%5===0?36:12);
  assert.equal(r.sample(time+12),.875);
});
test('a stalled feed cannot report stable tracking or initial warmup',()=>{
  for(const coverage of [100,null])assert.match(diagnose({p95:16,coverage,gap:850},0,0),/stall/i);
  assert.match(diagnose({p95:16,coverage:null,gap:0},0,0),/Waiting/);
});
