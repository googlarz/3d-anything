import {cameraReader} from '../dist/fusion.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as flush} from 'node:timers/promises';
import {startBrowser} from '../dist/browser.js';

function camera() {
  const track = Object.assign(new EventTarget(), {
    stops: 0,
    stop() { this.stops++; },
  });
  return {track, getTracks: () => [track]};
}

function fixture(t) {
  function replace(name, value) {
    const old = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, {configurable: true, value});
    t.after(() => old ? Object.defineProperty(globalThis, name, old) : delete globalThis[name]);
  }
  const permissions = [], plays = [], notices = [], errors = [], samples = [];
  const frames = new Map();
  let nextFrame = 0;
  replace('navigator', {mediaDevices: {getUserMedia: () => permissions.shift()}});
  replace('document', {baseURI: 'https://example.test/', createElement: () => ({getContext: () => ({})})});
  const video = {
    srcObject: null,
    readyState: 2,
    pause() {},
    play: () => plays.shift(),
    requestVideoFrameCallback(fn) {
      frames.set(nextFrame, fn);
      return nextFrame++;
    },
    cancelVideoFrameCallback(id) { frames.delete(id); },
  };
  const ui = {video, local: true, notify: text => notices.push(text)};
  function start(grant, playback, assets) {
    const ctl = new AbortController();
    permissions.push(grant);
    if (playback) plays.push(playback);
    ui.local = !assets;
    const pending = startBrowser(s => samples.push(s), e => errors.push(e), ctl.signal, assets, ui);
    const abort = () => ctl.abort();
    t.after(abort);
    return {pending, abort};
  }
  return {start, ui, video, notices, errors, samples, frames, replace};
}

test('repeated aborted permission prompts settle before the browser answers, even in reverse order', async t => {
  const {start, ui, video, notices, errors, frames} = fixture(t);
  const grants = Array.from({length: 20}, () => Promise.withResolvers());
  for (const grant of grants) {
    const old = start(grant.promise);
    old.abort();
    await old.pending;
  }
  const current = camera();
  const live = start(current);
  await live.pending;
  const reset = ui.reset;
  const count = notices.length;
  for (const [i, grant] of grants.reverse().entries()) {
    const late = camera();
    if (i % 2) grant.reject(new DOMException('Denied', 'NotAllowedError'));
    else grant.resolve(late);
    await flush();
    assert.equal(late.track.stops, i % 2 ? 0 : 1);
    assert.equal(video.srcObject, current);
    assert.equal(ui.reset, reset);
  }
  assert.equal(notices.length, count);
  assert.deepEqual(errors, []);
  assert.equal(frames.size, 1);
  live.abort();
  assert.equal(frames.size, 0);
  assert.equal(current.track.stops, 1);
});

test('permission timeout warns once and releases a late grant', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const {start, notices, video, errors} = fixture(t);
  const permission = Promise.withResolvers();
  const old = start(permission.promise);
  t.mock.timers.tick(7000);
  assert.match(notices.at(-1), /No prompt/);
  t.mock.timers.tick(53000);
  await assert.rejects(old.pending, /permission timed out/);
  const late = camera();
  permission.resolve(late);
  await flush();
  assert.equal(late.track.stops, 1);
  assert.equal(video.srcObject, null);
  assert.deepEqual(errors, []);
});

for (const reason of ['abort', 'timeout', 'disconnect']) {
  test('stalled playback: ' + reason + ' settles once and a late rejection preserves the new preview', async t => {
    t.mock.timers.enable({apis: ['setTimeout']});
    const {start, ui, video, errors, notices} = fixture(t);
    const original = camera(), current = camera();
    const play = Promise.withResolvers();
    const old = start(original, play.promise);
    await flush();
    assert.equal(video.srcObject, original);
    t.mock.timers.tick(7000);
    assert.ok(!notices.some(text => text.includes('No prompt')));
    if (reason === 'abort') {
      old.abort();
      await old.pending;
    } else {
      if (reason === 'timeout') t.mock.timers.tick(5000);
      else original.track.dispatchEvent(new Event('ended'));
      await assert.rejects(old.pending, reason === 'timeout' ? /playback timed out/ : /disconnected/);
    }
    assert.equal(original.track.stops, 1);
    assert.equal(video.srcObject, null);
    await start(current).pending;
    const reset = ui.reset;
    play.reject(new DOMException('Interrupted', 'AbortError'));
    await flush();
    assert.equal(ui.reset, reset);
    assert.equal(video.srcObject, current);
    assert.equal(current.track.stops, 0);
    assert.deepEqual(errors, []);
  });
}

test('late model is closed after timeout without clearing a newer session', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const {start, ui, video, errors, replace} = fixture(t);
  const create = Promise.withResolvers(), model = Promise.withResolvers();
  replace('createTestModel', () => { create.resolve(); return model.promise; });
  const assets = {moduleUrl: 'data:text/javascript,' + encodeURIComponent(`
    export const FilesetResolver = {forVisionTasks: () => ({})};
    export const FaceLandmarker = {createFromOptions: globalThis.createTestModel};
  `), wasmRoot: '', modelUrl: ''};
  const original = camera(), current = camera();
  const old = start(original, null, assets);
  await create.promise;
  t.mock.timers.tick(18000);
  await assert.rejects(old.pending, /Model download timed out/);
  assert.equal(original.track.stops, 1);
  await start(current).pending;
  const reset = ui.reset;
  let closed = 0;
  model.resolve({close() { closed++; }});
  await flush();
  assert.equal(closed, 1);
  assert.equal(ui.reset, reset);
  assert.equal(video.srcObject, current);
  assert.deepEqual(errors, []);
});

test('aborting in a UI notification cannot revive the reset action or a cancelled frame', async t => {
  const {start, ui, video, frames, errors} = fixture(t);
  const stream = camera();
  ui.notify = text => { if (text.includes('Center your face')) capture.abort(); };
  const capture = start(stream);
  await capture.pending;
  assert.equal(stream.track.stops, 1);
  assert.equal(video.srcObject, null);
  assert.equal(ui.reset, undefined);
  assert.equal(frames.size, 0);
  assert.deepEqual(errors, []);
});

test('after play resolves, a stalled camera releases its track and reports an error',async t=>{
  const {start,errors,replace,frames}=fixture(t);
  t.mock.timers.enable({apis:['setTimeout']});
  let now=0;
  replace('performance',{now:()=>now});
  const stream=camera();
  const s=start(stream);
  await s.pending;
  now=5100;
  t.mock.timers.tick(5000);
  assert.match(errors[0].message,/stopped delivering/);
  assert.equal(frames.size,0);
  assert.equal(stream.track.stops,1);
});

test('automatic offline mode reuses the camera for a blocked worker, explicit face mode rejects',async t=>{
  const {start,ui,replace,notices,video}=fixture(t);
  replace('Worker',class{constructor(){throw Error('blocked')}});
  const first=camera();
  let switched=0;
  Object.assign(ui,{automatic:true,faceLock:true,onFallback(){switched++}});
  const session=start(first);
  await session.pending;
  assert.equal(switched,1);
  assert.equal(video.srcObject,first);
  assert.equal(first.track.stops,0);
  assert.equal(ui.faceLock,false);
  assert.match(notices.at(-1),/Manual target/);
  session.abort();
  assert.equal(first.track.stops,1);
  Object.assign(ui,{automatic:false,faceLock:true});
  const second=camera();
  await assert.rejects(start(second).pending,/blocked/);
  assert.equal(second.track.stops,1);
  assert.equal(switched,1);
});

import {TrackingController} from '../dist/tracking.js';
test('capture states distinguish a match, interruption, recovery and loss',()=>{
  const state=new TrackingController(),states=[];
  const off=state.onTrackingChange(s=>states.push(s.status));
  state.begin('face');
  state.frame(false,10,null,'ambiguous');
  state.frame(false,30,null,'confirming');
  state.frame(true,60,.93);
  state.frame(true,90,.98);
  assert.equal(state.confidence,.98);
  state.frame(false,130);
  assert.equal(state.confidence,null);
  state.frame(false,300);
  state.frame(false,800);
  assert.equal(state.lastSeenMs,90);
  state.frame(true,820,.96);
  state.begin('off');
  off();
  state.begin('manual');
  assert.equal(state.lastSeenMs,null);
  assert.deepEqual(states,['idle','searching','ambiguous','confirming','tracking','uncertain','recovering','lost','tracking','idle']);
});

test('aspect changes replace the template once, fallback and restart reuse the stream',async t=>{
  const {start,ui,replace,video,frames}=fixture(t);
  const state=new TrackingController(),ratios=[];
  let created=0,closed=0;
  replace('Worker',class{
    constructor(){if(++created===4)throw Error('blocked')}
    terminate(){closed++}
  });
  Object.assign(video,{videoWidth:640,videoHeight:480});
  const events=new EventTarget();
  video.addEventListener=events.addEventListener.bind(events);
  video.removeEventListener=events.removeEventListener.bind(events);
  Object.assign(ui,{tracking:state,faceLock:true,automatic:true,onAspect:r=>ratios.push(r)});
  const stream=camera(),session=start(stream);
  await session.pending;
  assert.equal(state.trackingMode,'face');
  video.videoHeight=360;
  events.dispatchEvent(new Event('resize'));
  events.dispatchEvent(new Event('resize'));
  assert.deepEqual(ratios,[.75,9/16]);
  assert.equal(created,2);
  state.reacquire();
  assert.equal(created,3);
  assert.equal(closed,2);
  state.reacquire();
  assert.equal(state.trackingMode,'manual');
  assert.equal(closed,3);
  assert.equal(video.srcObject,stream);
  assert.equal(frames.size,1);
  session.abort();
  video.videoHeight=480;
  events.dispatchEvent(new Event('resize'));
  assert.equal(ratios.length,2);
  assert.equal(state.status,'idle');
  assert.equal(stream.track.stops,1);
});

test('processing p95 is bounded to the last 120 frames and reset per session',()=>{
  const state=new TrackingController();
  state.begin('face');
  for(let i=0;i<120;i++)state.recordFrame(200);
  for(let i=1;i<=120;i++)state.recordFrame(i);
  assert.equal(state.processingP95Ms,114);
  state.begin('off');
  assert.equal(state.processingP95Ms,null);
});

test('a nested stop supersedes notifications from the old state',()=>{
  const state=new TrackingController(),seen=[];
  state.begin('face');
  state.onTrackingChange(s=>{if(s.status==='tracking')state.begin('off')});
  state.onTrackingChange(s=>seen.push(s.status));
  state.frame(true,42);
  assert.deepEqual(seen,['searching','idle']);
});

test('locked mode never silently switches to manual texture tracking',async t=>{
  const {start,ui,replace}=fixture(t);
  replace('Worker',class{constructor(){throw Error('blocked')}});
  Object.assign(ui,{targetPolicy:'locked',faceLock:true,automatic:true});
  const stream=camera();
  await assert.rejects(start(stream).pending,/blocked/);
  assert.equal(stream.track.stops,1);
});

test('old and out-of-order video frames are dropped before tracking',async t=>{
  const {start,ui,frames,replace,samples}=fixture(t);
  let now=100;
  replace('performance',{now:()=>now});
  const state=ui.tracking=new TrackingController();
  const assets={moduleUrl:'data:text/javascript,'+encodeURIComponent(`
    export const FilesetResolver={forVisionTasks:()=>({})};
    export const FaceLandmarker={createFromOptions:()=>({
      close(){},detectForVideo:()=>({faceLandmarks:[]})
    })};
  `),wasmRoot:'',modelUrl:''};
  const s=start(camera(),undefined,assets);
  await s.pending;
  now=500;
  for(const captureTime of [50,490,470,490,495]){
    const [id,fn]=frames.entries().next().value;
    frames.delete(id);fn(now,{captureTime});
  }
  assert.equal(samples.length,2);
  assert.equal(state.status,'searching');
  assert.equal(state.captureToCallbackP95Ms,450);
  s.abort();
  assert.equal(state.captureToCallbackP95Ms,null);
});

test('raw detector closes its worker if initialization notification throws',t=>{
  const {replace}=fixture(t);
  let live=0;
  replace('Worker',class{constructor(){live++}terminate(){live--}});
  assert.throws(()=>cameraReader(()=>{},()=>{throw Error('notification')},()=>{}),/notification/);
  assert.equal(live,0);
});

async function delayedCapture(t,delay,missAt=-1){
  const {start,ui,replace,frames,video}=fixture(t);
  t.mock.timers.enable({apis:['setTimeout']});
  let now=delay;
  replace('performance',{now:()=>now});
  const advance=ms=>{now+=ms;t.mock.timers.tick(ms)};
  Object.assign(video,{videoWidth:640,videoHeight:480});
  const state=ui.tracking=new TrackingController();
  const assets={moduleUrl:'data:text/javascript,'+encodeURIComponent(`
    export const FilesetResolver={forVisionTasks:()=>({})};
    const face=[];
    for(const i of [33,133,362,263])face[i]={x:i<200?.45:.55,y:.5,z:0};
    export const FaceLandmarker={createFromOptions:()=>({
      detectForVideo:(_,time)=>({faceLandmarks:time===${missAt}?[]:[face]}),close(){}
    })};
  `),wasmRoot:'',modelUrl:''};
  await start(camera(),null,assets).pending;
  const frame=(expected='tracking')=>{
    const [id,fn]=frames.entries().next().value;
    frames.delete(id);
    fn(now,{captureTime:now-delay});
    assert.equal(state.status,expected);
  };
  return {advance,frame,state};
}

test('an unmatched frame before a stall cannot postpone the loss deadline',async t=>{
  const {advance,frame,state}=await delayedCapture(t,0,650);
  frame();
  advance(650);frame('recovering');
  advance(50);assert.equal(state.status,'recovering');
  advance(1);assert.equal(state.status,'lost');
  frame();
});

for(const delay of [0,150,220])test('4 Hz delivery with '+delay+' ms delay distinguishes silence from capture age',async t=>{
  const {advance,frame,state}=await delayedCapture(t,delay);
  frame();
  advance(250);frame();
  for(let i=0;i<8;i++){
    advance(180);
    assert.equal(state.status,'tracking');
    advance(69);
    assert.equal(state.status,'tracking');
    advance(1);frame();
  }
  advance(350);
  assert.equal(state.status,'recovering');
  advance(350-delay);
  assert.notEqual(state.status,'lost');
  advance(1);
  assert.equal(state.status,'lost');
  frame();
});

// Exercise the browser, worker protocol and real patch matcher together.
// Only the video source, clock and detector boxes are synthetic.
async function playerRig(t,targetPolicy='locked'){
  let covered=false;
  const {start,ui,video,replace,frames,samples,errors}=fixture(t);
  const events=new EventTarget(),jobs=[],workers=[],regions=[];
  let now=100;
  replace('performance',{now:()=>now});
  Object.assign(video,{videoWidth:640,videoHeight:360,
    addEventListener:events.addEventListener.bind(events),
    removeEventListener:events.removeEventListener.bind(events)});
  replace('document',{createElement(){
    const canvas={getContext:()=>({drawImage(){},getImageData(){
      const data=new Uint8ClampedArray(canvas.width*canvas.height*4);
      if(covered)return {data};
      for(let i=0;i<data.length/4;i++){
        const x=i%canvas.width,y=Math.floor(i/canvas.width);
        data[4*i]=data[4*i+1]=data[4*i+2]=128+68*Math.sin(x*.49+y*.22)+44*Math.cos(x*.17-y*.82);
      }
      return {data};
    }})};
    return canvas;
  }});
  replace('Worker',class{
    constructor(){workers.push(this)}
    terminate(){this.closed=true}
    postMessage({time,region}){
      regions.push(region);
      jobs.push((x=.5,...others)=>this.onmessage({data:{time,faces:[x,...others].map(x=>({x,y:.5,size:.16}))}}));
    }
  });
  const state=new TrackingController();
  Object.assign(ui,{tracking:state,targetPolicy,faceLock:true});
  const session=start(camera());
  await session.pending;
  return {ui,state,workers,jobs,samples,errors,session,regions,
    cover(value){covered=value},
    rotate(){
      [video.videoWidth,video.videoHeight]=[video.videoHeight,video.videoWidth];
      events.dispatchEvent(new Event('resize'));
    },
    advance(ms){now+=ms},
    frame(ms=100,delay=0){
      now+=ms;
      assert.equal(frames.size,1);
      const [id,cb]=frames.entries().next().value;
      frames.delete(id);cb(now,{captureTime:now-delay});
      assert.deepEqual(errors,[]);
    }};
}

for(const late of ['before click','after click','after new dispatch']){
  test('rotation keeps the new selection with a retired reply '+late,async t=>{
    const r=await playerRig(t);
    r.frame();
    const old=r.jobs.shift();
    r.rotate();
    if(late==='before click')old(.8);
    r.ui.choose(.5,.5);
    if(late==='after click')old(.8);
    r.frame();
    if(late==='after new dispatch')old(.8);
    assert.equal(r.jobs.length,1);
    r.jobs.shift()();
    r.frame();
    assert.equal(r.samples.at(-1),null);
    r.jobs.shift()();
    r.frame();
    assert.equal(r.state.status,'tracking');
    assert.ok(Math.abs(r.samples.at(-1).x-.5)<.01);
    r.session.abort();
    assert.ok(r.workers.every(w=>w.closed));
  });
}

test('one slow reply followed by a camera pause does not consume the crash retry',async t=>{
  const r=await playerRig(t);
  r.frame();
  r.advance(230);
  r.jobs.shift()();
  r.frame(3600);
  assert.equal(r.workers.length,1);
  r.workers[0].onerror();
  assert.equal(r.workers.length,2);
  assert.deepEqual(r.errors,[]);
});

test('queued pre-click captures cannot delay the first eligible detector job',async t=>{
  const r=await playerRig(t);
  r.ui.choose(.5,.5);
  r.frame(50,90);
  assert.equal(r.jobs.length,0);
  r.frame(40,70);
  assert.equal(r.jobs.length,1);
});

test('a locked resize is committed before the host receives the aspect callback',async t=>{
  const r=await playerRig(t);
  r.ui.onAspect=()=>r.ui.choose(.5,.5);
  r.rotate();
  r.frame();
  assert.equal(r.jobs.length,1);
  r.jobs.shift()();
  r.frame();
  r.jobs.shift()();
  r.frame();
  assert.equal(r.state.status,'tracking');
});

test('sustained slow worker replies still trigger exactly one replacement',async t=>{
  const r=await playerRig(t);
  for(let i=0;i<16;i++){
    r.frame();
    r.advance(230);
    r.jobs.shift()();
  }
  r.frame();
  assert.equal(r.workers.length,2);
  assert.equal(r.workers[0].closed,true);
  r.jobs.shift()();
  r.frame();
  r.jobs.shift()();
  r.frame();
  assert.equal(r.state.status,'tracking');
});

test('stopping in the first geometry callback leaves no dangling restart action',async t=>{
  const {start,ui,video,frames}=fixture(t);
  Object.assign(video,{videoWidth:640,videoHeight:480});
  const stream=camera();
  ui.onAspect=()=>s.abort();
  const s=start(stream);
  await s.pending;
  assert.equal(ui.reset,undefined);
  assert.equal(video.srcObject,null);
  assert.equal(stream.track.stops,1);
  assert.equal(frames.size,0);
});

test('a subscriber can stop on the first frame without resurrecting diagnostics',async t=>{
  const r=await playerRig(t);
  r.state.onTrackingChange(({status})=>{if(status==='tracking')r.session.abort()});
  r.frame();r.jobs.shift()();
  r.frame();r.jobs.shift()();
  r.frame();
  assert.equal(r.state.status,'idle');
  assert.equal(r.state.processingP95Ms,null);
  assert.equal(r.state.captureToCallbackP95Ms,null);
  assert.ok(r.workers.every(w=>w.closed));
});

import {Motion} from '../dist/motion.js';
for(const peak of [275,276,301,350,375]){
  test('camera through calibration at jittery 4 Hz and 3 Hz, peak '+peak,async t=>{
    const r=await playerRig(t),motion=new Motion(9/16,true);
    let time=0;
    for(let i=0;i<60;i++){
      const dt=i<30?(i%5===4?peak:(1250-peak)/4):1000/3;
      time+=dt;
      r.frame(dt);
      r.jobs.shift()?.();
      motion.push(r.samples.at(-1),time);
      if(i===29)assert.ok(motion.ready);
      if(i===29)motion.reset();
    }
    assert.ok(motion.ready);
    assert.equal(r.state.status,'tracking');
    assert.equal(r.samples.filter(Boolean).length,58);
  });
}

test('rotation during initial player search keeps scanning',async t=>{
  const r=await playerRig(t);
  r.rotate();
  assert.equal(r.state.status,'searching');
  r.frame();
  assert.equal(r.jobs.length,1);
});

test('rotation of a pending player choice requires a new selection',async t=>{
  const r=await playerRig(t);
  r.ui.choose(.5,.5);
  r.rotate();
  assert.equal(r.state.status,'lost');
  r.frame();
  assert.equal(r.state.status,'lost');
  assert.equal(r.jobs.length,0);
  r.state.reacquire();
  assert.equal(r.state.status,'searching');
  r.frame();
  assert.equal(r.jobs.length,1);
});

test('rotation clears locked confidence immediately and waits for selection',async t=>{
  const r=await playerRig(t);
  r.frame();r.jobs.shift()();r.frame();r.jobs.shift()();r.frame();
  assert.equal(r.state.status,'tracking');
  const changes=[];
  r.state.onTrackingChange(s=>changes.push(s.status));
  r.rotate();
  assert.equal(r.state.status,'lost');
  assert.equal(r.state.confidence,null);
  assert.equal(r.state.lastSeenMs,null);
  r.frame();
  assert.deepEqual(changes,['tracking','lost']);
  assert.equal(r.jobs.length,0);
  r.ui.choose(.5,.5);
  assert.equal(r.state.status,'searching');
  r.frame();r.jobs.shift()();r.frame();r.jobs.shift()();r.frame();
  assert.equal(r.state.status,'tracking');
});

for(const crowd of [false,true]){
  test('expired player lock waits for selection without another scan, crowd='+crowd,async t=>{
    const r=await playerRig(t);
    function acquire(){
      r.frame();r.jobs.shift()();
      r.frame();r.jobs.shift()();
      r.frame();
      assert.equal(r.state.status,'tracking');
    }
    acquire();
    if(crowd){
      r.frame(350);
      r.jobs.shift()(.47,.53);
    }
    r.frame(crowd?1901:701);
    assert.equal(r.state.status,'lost');
    assert.equal(r.state.confidence,null);
    r.frame();
    assert.equal(r.state.status,'lost');
    assert.equal(r.jobs.length,0);
    r.ui.choose(.5,.5);
    acquire();
    assert.equal(r.workers.length,1);
  });
}

for(const delay of [0,150,220])test('second stall after a brief recovery at '+delay+' ms delivery delay',async t=>{
  const {advance,frame,state}=await delayedCapture(t,delay);
  frame();
  advance(180);
  assert.equal(state.status,'recovering');
  advance(20);frame();
  advance(249);
  assert.equal(state.status,'tracking');
  advance(1);
  assert.equal(state.status,'recovering');
  advance(450-delay);
  assert.equal(state.status,'recovering');
  advance(1);
  assert.equal(state.status,'lost');
  frame();
});

for(const elapsed of [0,5])test('selection retires an outstanding scan even at clock offset '+elapsed,async t=>{
  const r=await playerRig(t);
  r.frame();
  const old=r.jobs.shift();
  r.advance(elapsed);
  r.ui.choose(.5,.5);
  old();
  r.frame(16);
  assert.equal(r.state.status,'searching');
  assert.equal(r.jobs.length,1);
  r.jobs.shift()();
  r.frame(40);
  assert.equal(r.state.status,'confirming');
  r.jobs.shift()();
  r.frame(40);
  assert.equal(r.state.status,'tracking');
  assert.equal(r.workers.length,1);
});

test('repeated target changes drain a single outstanding job and keep the latest choice',async t=>{
  const r=await playerRig(t);
  r.frame();
  for(let i=0;i<8;i++){
    r.ui.choose(i===7?.5:.8,.5);
    r.frame(16);
    assert.equal(r.jobs.length,1);
  }
  r.jobs.shift()(.8);
  for(let i=0;i<2;i++){
    r.frame(40);
    r.jobs.shift()(.5,.8);
  }
  r.frame(40);
  assert.equal(r.state.status,'tracking');
  assert.ok(Math.abs(r.samples.at(-1).x-.5)<.01);
  assert.equal(r.workers.length,1);
});

for(const outcome of ['stall','return','expiry'])test('live crossing stays ambiguous until '+outcome,async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const r=await playerRig(t);
  const advance=ms=>{r.advance(ms);t.mock.timers.tick(ms)};
  const tick=ms=>{advance(ms);r.frame(0);r.jobs.shift()?.(.5,.8)};
  tick(100);tick(100);tick(100);
  assert.equal(r.state.status,'tracking');
  const seen=r.state.lastSeenMs;
  r.cover(true);
  for(let i=0;i<7;i++)tick(100);
  assert.equal(r.state.status,'ambiguous');
  advance(1);
  assert.equal(r.state.status,'ambiguous');
  assert.equal(r.state.lastSeenMs,seen);
  assert.equal(r.state.confidence,null);
  if(outcome==='expiry'){
    tick(99);
    for(let i=0;i<11;i++)tick(100);
    assert.equal(r.state.status,'ambiguous');
    advance(1);
    assert.equal(r.state.status,'lost');
    tick(99);
    assert.equal(r.state.status,'lost');
    assert.equal(r.jobs.length,0);
  }else if(outcome==='stall'){
    advance(179);
    assert.equal(r.state.status,'lost');
  }else{
    tick(99);
    r.cover(false);
    tick(100);
    assert.equal(r.state.status,'tracking');
  }
});

test('uniform video avoids detector work and resumes immediately on texture',async t=>{
  const r=await playerRig(t);
  r.cover(true);
  let scans=0;
  for(let i=0;i<60;i++){
    r.frame(100);
    if(r.jobs.length){scans++;r.jobs.shift()()}
  }
  assert.equal(scans,0);
  assert.equal(r.state.status,'searching');
  r.cover(false);
  r.frame(33);r.jobs.shift()();
  r.frame(33);r.jobs.shift()();
  r.frame(33);
  assert.equal(r.state.status,'tracking');
  assert.equal(r.workers.length,1);
});

for(const late of [false,true])test('blank interrupts confirmation and allows immediate fresh scan, late='+late,async t=>{
  const r=await playerRig(t);
  r.frame(16);
  const old=r.jobs.shift();
  if(!late)old();
  r.cover(true);
  r.frame(16);
  if(late)old();
  r.cover(false);
  r.frame(16);
  assert.equal(r.jobs.length,1);
  r.jobs.shift()();
  r.frame(33);
  assert.equal(r.samples.at(-1),null);
  r.jobs.shift()();
  r.frame(33);
  assert.equal(r.state.status,'tracking');
});

test('healthy follow alternates focused and full scans and crowds disable focus',async t=>{
  const r=await playerRig(t);
  r.frame();r.jobs.shift()();
  r.frame();r.jobs.shift()();
  r.frame();
  r.frame(240);r.jobs.shift()();
  assert.ok(r.regions.at(-1));
  r.frame(340);r.jobs.shift()(.5,.8);
  assert.equal(r.regions.at(-1),undefined);
  r.frame(340);
  assert.equal(r.jobs.length,1);
  assert.equal(r.regions.at(-1),undefined);
});

test('repeated timing queries reuse percentiles until the next sample',()=>{
  const c=new TrackingController();
  c.recordFrame(3);c.recordCaptureDelay(5);
  let sorts=0;
  for(const values of [c.times,c.delays]){
    const slice=values.slice.bind(values);
    values.slice=()=>{sorts++;return slice()};
  }
  for(let i=0;i<120;i++){
    assert.equal(c.processingP95Ms,3);assert.equal(c.captureToCallbackP95Ms,5);
  }
  assert.ok(sorts<=2);
  c.recordFrame(20);c.recordCaptureDelay(80);
  assert.equal(c.processingP95Ms,20);assert.equal(c.captureToCallbackP95Ms,80);
  c.begin('face');assert.equal(c.processingP95Ms,null);assert.equal(c.captureToCallbackP95Ms,null);
});

test('live candidates are normalized snapshots, retired on expiry, selection and stop',async t=>{
  const r=await playerRig(t);
  r.frame();r.jobs.shift()(.25,.75,2);
  const a=r.state.candidates;
  assert.deepEqual(a.map(b=>b.x),[.25,.75]);
  a[0].x=0;assert.equal(r.state.candidates[0].x,.25);
  r.advance(750);assert.deepEqual(r.state.candidates,[]);
  r.frame();r.jobs.shift()();assert.equal(r.state.candidates.length,1);
  r.ui.choose(.5,.5);assert.deepEqual(r.state.candidates,[]);
  r.frame();r.jobs.shift()();r.state.begin('off');assert.deepEqual(r.state.candidates,[]);
});

test('manual selection in Auto survives rotation without handing off to a visitor',async t=>{
  const r=await playerRig(t,'sticky');
  r.ui.choose(.5,.5);
  r.rotate();r.frame();
  assert.equal(r.state.status,'lost');
  assert.equal(r.jobs.length,0);
  r.state.reacquire();r.frame();
  assert.equal(r.jobs.length,1);
});
