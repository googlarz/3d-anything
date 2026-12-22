import test from 'node:test';
import assert from 'node:assert/strict';
import {spatialize} from '../dist/index.js';
import {scene} from '../dist/scenes.js';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

function cameraFixture(){
  const matrix=()=>({elements:[42],fromArray(a){this.elements=[...a]},invert(){}});
  const camera={near:.01,far:100,position:{x:1,y:2,z:3,set(x,y,z){Object.assign(this,{x,y,z})}},
    quaternion:{x:0,y:1,z:0,w:0,identity(){this.set(0,0,0,1)},set(x,y,z,w){Object.assign(this,{x,y,z,w})}},
    projectionMatrix:matrix(),projectionMatrixInverse:matrix(),updateMatrixWorld(){}};
  return camera;
}

test('controller accepts a custom tracker and restores host camera',()=>{
  const camera=cameraFixture();
  const ctrl=spatialize({camera,width:.52,height:.30});
  for(let i=0;i<20;i++)ctrl.push({x:i<15?.5:.43,y:.5,span:.12,yaw:0},i*40);
  assert.ok(ctrl.ready);
  assert.ok(ctrl.update(800).x>0);
  assert.equal(camera.projectionMatrix.elements.length,16);
  ctrl.dispose();ctrl.dispose();
  assert.equal(camera.position.x,1);
  assert.equal(camera.quaternion.y,1);
  assert.deepEqual(camera.projectionMatrix.elements,[42]);
  assert.throws(()=>ctrl.update());
});

test('each scene has complete finite triangles',()=>{
  for(let i=0;i<5;i++){
    const data=scene(i);
    assert.ok(data.length>18000 && data.every(Number.isFinite));
    assert.equal(data.length%18,0);
  }
});

test('standalone app starts, switches scenes and closes native capture with mocked WebGL and bridge',async()=>{
  const html=readFileSync('3D-Anything.html','utf8');
  const js=html.split('<script>')[1].split('</script>')[0];
  const draws=[],messages=[],elements={};
  const gl=new Proxy({drawArrays:(_,__,n)=>draws.push(n)},{get:(obj,key)=>obj[key]??(()=>true)});
  const element=id=>elements[id]??={style:{},classList:{add(){},remove(){},toggle(){}},parentElement:{dataset:{}},clientWidth:960,clientHeight:540,remove(){},setAttribute(){},addEventListener(){},getContext:()=>gl,value:id==='provider'?'mac':'1'};
  const choices=[0,1,2,3,4,5,6].map(element);
  const document={getElementById:element,querySelector:element,querySelectorAll:()=>choices,addEventListener(){}};
  const window={webkit:{messageHandlers:{vision:{postMessage:m=>messages.push(m)}}},addEventListener(){}};
  let frame;
  runInNewContext(js,{window,document,performance,setTimeout,clearTimeout,AbortController,devicePixelRatio:1,requestAnimationFrame:cb=>frame=cb});
  for(const b of choices){b.onclick();frame(performance.now())}
  assert.equal(new Set(draws).size,7);
  const task=element('start').onclick();
  window.receiveVision(null);
  await element('start').onclick();
  await task;
  assert.deepEqual(messages,['start','stop']);
});

test('Three.js camera starts offline, smooths between video ticks and releases the worker',async t=>{
  const replace=(name,value)=>{
    const original=Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{value,configurable:true});
    t.after(()=>original?Object.defineProperty(globalThis,name,original):delete globalThis[name]);
  };
  let stops=0,workers=0,callbacks=0;
  const track=Object.assign(new EventTarget(),{stop(){stops++}});
  const video={
    videoWidth:640,videoHeight:360,srcObject:null,
    play(){this.onloadedmetadata?.()},pause(){},
    requestVideoFrameCallback(){callbacks++;return 1},
    cancelVideoFrameCallback(){callbacks--}
  };
  replace('Worker',class{constructor(){workers++}terminate(){workers--}});
  replace('navigator',{mediaDevices:{getUserMedia:async()=>({getTracks:()=>[track]})}});
  replace('document',{createElement:tag=>tag==='video'?video:{getContext:()=>({})}});
  const notices=[],errors=[];
  const view=spatialize({camera:cameraFixture(),width:.52,height:.30,
    onStatus:m=>{notices.push(m);if(m.includes('Tracking starts'))throw Error('host callback')},
    onError:e=>errors.push(e.message)});
  try{
    await view.start();
    assert.equal(workers,1);
    assert.ok(notices.some(m=>m.includes('Tracking starts')));
    assert.deepEqual(errors,['host callback']);
    assert.equal(view.trackingMode,'face');
    for(let i=0;i<15;i++)view.push({x:.5,y:.5,span:.115,yaw:0},i*34);
    assert.ok(view.ready);
    view.update(500);
    view.push({x:.45,y:.5,span:.115,yaw:0},510);
    const a=view.update(517),b=view.update(534);
    assert.ok(a.x>0&&b.x>a.x);
    assert.throws(()=>view.selectTarget(NaN,.5),RangeError);
    assert.throws(()=>view.selectTarget(.5,1.1),RangeError);
    assert.ok(view.ready);
    assert.equal(view.selectTarget(.42,.55),true);
    assert.equal(view.ready,false);
    assert.equal(view.update(550).x,0);
    assert.equal(view.status,'searching');
    assert.equal(workers,1);
    assert.equal(stops,0);
    assert.equal(view.trackingMode,'face');
    view.reacquire();
    assert.equal(view.ready,false);
    assert.equal(workers,1);
    assert.equal(stops,0);
    assert.equal(callbacks,1);
    view.stop();
    assert.equal(view.status,'idle');
    assert.equal(view.selectTarget(.5,.5),false);
    assert.equal(workers,0);
    assert.equal(stops,1);
    assert.equal(callbacks,0);
    assert.equal(view.ready,false);
    assert.equal(video.srcObject,null);
  }finally{view.dispose()}
});

test('concurrent camera starts share the permission outcome and can retry',async t=>{
  const old=Object.getOwnPropertyDescriptor(globalThis,'navigator');
  const pending=Promise.withResolvers();
  let requests=0;
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{mediaDevices:{
    getUserMedia(){requests++;return pending.promise}
  }}});
  globalThis.document={createElement:()=>({})};
  t.after(()=>{delete globalThis.document;delete globalThis.navigator;if(old)Object.defineProperty(globalThis,'navigator',old)});
  const view=spatialize({camera:cameraFixture(),width:.52,height:.30});
  const both=Promise.allSettled([view.start(),view.start()]);
  assert.equal(requests,1);
  pending.reject(Error('denied'));
  assert.deepEqual((await both).map(r=>r.status),['rejected','rejected']);
  await assert.rejects(view.start(),/denied/);
  assert.equal(requests,2);
  view.dispose();
});

import {PerspectiveCamera} from 'three';
import {Motion} from '../dist/motion.js';
import {createController} from '../dist/dom.js';

test('dispose preserves host projection changes before and after the last update',()=>{
  for(const timing of ['unused','before','after']){
    const camera=new PerspectiveCamera(60,1,.1,100);
    const view=spatialize({camera,width:.52,height:.30});
    if(timing!=='unused')view.update(10);
    camera.aspect=2;camera.updateProjectionMatrix();
    const matrix=camera.projectionMatrix.clone(),inverse=camera.projectionMatrixInverse.clone();
    if(timing==='before')view.update(20);
    view.dispose();
    assert.ok(camera.projectionMatrix.equals(matrix));
    assert.ok(camera.projectionMatrixInverse.equals(inverse));
  }
});

function simulatedCapture(t){
  const tracks=[];
  function replace(name,value){
    const old=Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{value,configurable:true});
    t.after(()=>old?Object.defineProperty(globalThis,name,old):delete globalThis[name]);
  }
  replace('document',Object.assign(new EventTarget(),{createElement:n=>n==='video'?{
    play(){},pause(){},requestVideoFrameCallback(){return 1},cancelVideoFrameCallback(){},
    videoWidth:640,videoHeight:360
  }:{getContext:()=>({})}}));
  replace('Worker',class{terminate(){}});
  replace('navigator',{mediaDevices:{async getUserMedia(){
    const track=Object.assign(new EventTarget(),{stops:0,stop(){this.stops++}});
    tracks.push(track);
    return {getTracks:()=>[track]};
  }}});
  return {tracks,replace};
}

test('shared controller finishes depth-only motion after stop and releases the display clock',async t=>{
  const {replace}=simulatedCapture(t);
  let frame,time=0;
  replace('requestAnimationFrame',fn=>{assert.equal(frame,undefined);frame=fn;return 1});
  replace('cancelAnimationFrame',()=>{frame=undefined});
  // DOM capture currently fixes the span. Inject a depth change at the motion boundary.
  t.mock.method(Motion.prototype,'read',()=>({x:0,y:0,z:.4}));
  const controller=createController(new EventTarget());
  controller.subscribe(()=>{});
  function step(){
    const tick=frame;frame=undefined;
    tick(time+=1000/60);
    return controller.eye.z;
  }
  try{
    await controller.start();
    for(let n=0;n<40;n++)step();
    assert.ok(Math.abs(controller.eye.z-.4)<1e-5);
    controller.stop();
    let z=step();
    assert.ok(z>.4&&z<.6);
    for(let n=0;frame&&n<60;n++){
      const next=step();
      assert.ok(next>=z&&next<=.6);
      z=next;
    }
    assert.ok(Math.abs(z-.6)<=1e-5,'final z='+z);
    assert.equal(frame,undefined);
  }finally{controller.dispose()}
});

for(const mode of ['sdk','dom']){
  test(mode+' abort rejects pending starts and idle restart remains stoppable',async t=>{
    const {tracks}=simulatedCapture(t);
    const view=mode==='sdk'?spatialize({camera:cameraFixture(),width:.5,height:.3,tracking:'manual'})
      :createController(new EventTarget());
    t.after(()=>view.dispose());
    const pending=Promise.allSettled([view.start(),view.start()]);
    view.stop();
    assert.deepEqual((await pending).map(r=>r.reason?.name),['AbortError','AbortError']);
    let next,armed=false;
    view.onTrackingChange(({status})=>{
      if(armed&&status==='idle'){armed=false;next=view.start()}
    });
    await view.start();armed=true;view.stop();await next;
    view.dispose();
    assert.deepEqual(tracks.map(track=>track.stops),[1,1,1]);
  });
}

test('shared controller can select a locked target on the existing stream',async t=>{
  const {tracks}=simulatedCapture(t);
  const c=createController(new EventTarget(),undefined,'locked');
  t.after(()=>c.dispose());
  assert.equal(c.selectTarget(.5,.5),false);
  await c.start();
  assert.throws(()=>c.selectTarget(NaN,.3),RangeError);
  assert.throws(()=>c.selectTarget(.4,1.1),RangeError);
  const states=[];
  c.onTrackingChange(s=>states.push(s.status));
  assert.equal(c.selectTarget(.3,.4),true);
  assert.deepEqual(states,['searching','searching']);
  assert.deepEqual(tracks.map(track=>track.stops),[0]);
  c.stop();
  assert.equal(c.selectTarget(.4,.5),false);
  assert.equal(tracks[0].stops,1);
  c.dispose();
  assert.throws(()=>c.selectTarget(.5,.5),/disposed/);
});

test('locked controller accepts a target from the first face search notification',async t=>{
  const {tracks}=simulatedCapture(t);
  const c=createController(new EventTarget(),undefined,'locked');
  const accepted=[];
  let armed=true;
  c.onTrackingChange(({status,trackingMode})=>{
    if(armed&&status==='searching'&&trackingMode==='face'){
      armed=false;
      accepted.push(c.selectTarget(.3,.4));
    }
  });
  await c.start();
  assert.deepEqual(accepted,[true]);
  armed=true;
  c.reacquire();
  assert.deepEqual(accepted,[true,true]);
  assert.deepEqual(tracks.map(track=>track.stops),[0]);
  c.dispose();
  assert.equal(tracks[0].stops,1);
});

for(const mode of ['sdk','dom'])for(const pending of [true,false]){
  test(mode+' pagehide stops capture without visibilitychange, pending='+pending,async t=>{
    const {tracks}=simulatedCapture(t);
    const page=document.defaultView=new EventTarget();
    const view=mode==='sdk'?spatialize({camera:cameraFixture(),width:.5,height:.3})
      :createController(new EventTarget());
    try{
      const started=view.start();
      if(!pending)await started;
      page.dispatchEvent(new Event('pagehide'));
      if(pending)await assert.rejects(started,{name:'AbortError'});
      assert.equal(view.status,'idle');
      page.dispatchEvent(new Event('pageshow'));
      assert.deepEqual(tracks.map(track=>track.stops),[1]);
      await view.start();
      assert.equal(view.status,'searching');
      page.dispatchEvent(new Event('pagehide'));
      assert.deepEqual(tracks.map(track=>track.stops),[1,1]);
    }finally{view.dispose()}
  });
}

test('Three.js gallery runs offline without adding Three.js to the script SDK',()=>{
  const html=readFileSync('3D-Anything.html','utf8');
  assert.match(html,/three\.js authors/);
  assert.doesNotMatch(html,/<script[^>]+src=/i);
  assert.doesNotMatch(readFileSync('dist/3d-anything.js','utf8'),/three\.js authors|TubeGeometry/);
});
