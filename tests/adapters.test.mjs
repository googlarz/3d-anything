import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {createElement as h,act,StrictMode} from 'react';
import {renderToString} from 'react-dom/server';
import {createRoot} from 'react-dom/client';
import {create} from '@react-three/test-renderer';
import {PerspectiveCamera} from 'three';
import {enable,createController} from '../dist/dom.js';
import {depthView,warp} from '../dist/depth.js';
import {HeadTracking} from '../dist/r3f.js';
import {ThreeDAnything,useParallax} from '../dist/react.js';
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
function dom(t){
  const w=new JSDOM('<main></main>',{pretendToBeVisual:true}).window;
  for(const name of ['window','document','MutationObserver','requestAnimationFrame','cancelAnimationFrame']){
    globalThis[name]=w[name];t.after(()=>delete globalThis[name]);
  }
  t.after(()=>w.close());
  return w.document.querySelector('main');
}
function source(){
  let fn;
  return {eye:{x:0,y:0,z:.6},get live(){return !!fn},
    subscribe(cb){fn=cb;cb(this.eye);return ()=>{fn=null}},
    move(x){this.eye.x=x;fn(this.eye)}};
}
test('DOM responds to changes, preserves transforms and restores styles',async t=>{
  const root=dom(t),shared=source();
  root.innerHTML='<i data-depth="100" style="transform:rotate(5deg);translate:1px"></i>';
  const layer=root.firstChild;
  const view=enable(root,shared);
  shared.move(.1);
  assert.equal(layer.style.translate,'-10px 0px');
  layer.dataset.depth='-50';
  await Promise.resolve();
  assert.equal(layer.style.translate,'5px 0px');
  view.dispose();
  assert.equal(layer.style.translate,'1px');
  assert.equal(layer.style.transform,'rotate(5deg)');
  assert.equal(shared.live,false);
});
test('React viewer SSR and strict-mode parallax cleanup',async t=>{
  assert.match(renderToString(h(ThreeDAnything,{scene:3})),/three-d-anything scene="3"/);
  const el=dom(t),root=createRoot(el),shared=source();
  function App(){const {ref}=useParallax(shared);return h('div',{ref},h('b',{'data-depth':50}))}
  await act(()=>root.render(h(StrictMode,null,h(App))));
  shared.move(.1);
  assert.equal(el.querySelector('b').style.translate,'-5px 0px');
  await act(()=>root.unmount());
  assert.equal(shared.live,false);
});
test('R3F uses a real perspective camera and restores it on unmount',async t=>{
  globalThis.self={cancelAnimationFrame(){}}; t.after(()=>delete globalThis.self);
  const camera=new PerspectiveCamera(60,1,.1,100),shared=source();
  camera.position.set(1,2,3);
  const renderer=await create(h(HeadTracking,{width:.32,height:.18,controller:shared}),{camera});
  const original=camera.projectionMatrix.clone();
  shared.move(.05);
  await renderer.advanceFrames(2,1/60);
  assert.equal(camera.position.x,.05);
  assert.ok(camera.projectionMatrix.elements[8]);
  await renderer.unmount();
  assert.equal(shared.live,false);
  assert.deepEqual(camera.position.toArray(),[1,2,3]);
  assert.ok(camera.projectionMatrix.equals(original));
});
test('depth sampling preserves centre, clamps edges and interpolates opposite planes',()=>{
  const a=Uint8ClampedArray.from([0,0,0,255,100,0,0,255,200,0,0,255]);
  const out=a.slice(),map=Float32Array.of(1,0,-1);
  warp(a,map,out,3,1,0,0);assert.deepEqual(a,out);
  warp(a,map,out,3,1,.5,0);
  assert.deepEqual([out[0],out[4],out[8]],[50,100,150]);
  warp(a,map,out,3,1,-1,0);assert.deepEqual(a,out);
  assert.throws(()=>depthView({},{image:{width:2,height:1},depth:{width:1,height:1}}),/aspect/);
});
test('a depth canvas follows its shared controller and stops drawing after disposal',t=>{
  dom(t);
  const shared=source(),sources=[];
  const image={width:4,height:1},depth={...image};
  const data=Uint8ClampedArray.from([0,0,0,255,100,0,0,255,200,0,0,255,255,0,0,255]);
  const read={drawImage(input){this.input=input},clearRect(){},
    getImageData(){return {data:this.input===image?data:new Uint8ClampedArray(16).fill(255)}}};
  document.createElement=()=>({getContext:()=>read});
  const canvas={getContext:()=>({createImageData:()=>assert.fail("unexpected third image buffer"),
    putImageData:({data})=>sources.push(data.slice())})};
  shared.candidates=[{x:.2,y:.6,size:.18}];
  shared.selectTarget=(x,y)=>x===.2&&y===.6;
  const view=depthView(canvas,{image,depth,strength:.25,controller:shared});
  assert.deepEqual(view.candidates,shared.candidates);
  assert.ok(view.selectTarget(.2,.6));
  assert.deepEqual(sources[0],data);
  shared.move(.12);
  assert.equal(sources[1][0],100);
  shared.move(0);
  assert.deepEqual(sources[2],data);
  shared.move(-.12);
  assert.equal(sources[3][8],100);
  shared.move(-.12);
  assert.equal(sources.length,4);
  view.dispose();
  assert.equal(view.selectTarget(.2,.6),false);
  assert.deepEqual(view.candidates,[]);
  assert.equal(shared.live,false);
});
test('controller leaves camera off by default and releases events and frames',t=>{
  const root=dom(t);
  root.innerHTML='<i data-depth="90"></i>';
  const queue=new Map();
  globalThis.requestAnimationFrame=fn=>{queue.set(1,fn);return 1};
  globalThis.cancelAnimationFrame=id=>queue.delete(id);
  root.getBoundingClientRect=()=>({left:0,top:0,width:100,height:100});
  const view=enable(root);
  assert.equal(view.controller.active,false);
  const move=()=>root.dispatchEvent(new window.MouseEvent('pointermove',{clientX:95,clientY:50}));
  move();queue.get(1)(16);
  assert.ok(view.controller.eye.x>0);
  view.dispose();move();
  assert.equal(queue.size,0);
  assert.equal(root.firstChild.style.translate,'');
});

test('one broken subscriber cannot mutate another view or stop the display clock',t=>{
  const root=dom(t),errors=[],seen=[];
  let next;
  globalThis.requestAnimationFrame=fn=>{next=fn;return 1};
  root.getBoundingClientRect=()=>({left:0,top:0,width:100,height:100});
  const controller=createController(root,e=>errors.push(e.message));
  controller.subscribe(p=>{p.x=99;throw Error('subscriber')});
  controller.subscribe(p=>seen.push(p.x));
  root.dispatchEvent(new window.MouseEvent('pointermove',{clientX:95,clientY:50}));
  for(const time of [16,32]){
    const tick=next;next=undefined;tick(time);
  }
  assert.deepEqual(errors,['subscriber','subscriber','subscriber']);
  assert.equal(seen[0],0);
  assert.ok(seen[2]>seen[1]&&seen[2]<.12);
  controller.dispose();
});

test('Fiber yields to a cutscene and preserves a host resize across tracked frames',async t=>{
  globalThis.self={cancelAnimationFrame(){}}; t.after(()=>delete globalThis.self);
  const camera=new PerspectiveCamera(60,1,.1,100),controller=source();
  const component=enabled=>h(HeadTracking,{width:.32,controller,enabled});
  const renderer=await create(component(true),{camera});
  await renderer.advanceFrames(1,1/60);
  camera.aspect=2;camera.updateProjectionMatrix();
  const resized=camera.projectionMatrix.clone();
  await renderer.advanceFrames(1,1/60);
  await renderer.update(component(false));
  assert.equal(controller.live,false);
  assert.ok(camera.projectionMatrix.equals(resized));
  camera.position.set(3,4,5);
  await renderer.advanceFrames(2,1/60);
  assert.deepEqual(camera.position.toArray(),[3,4,5]);
  controller.eye.x=.08;
  await renderer.update(component(true));
  assert.equal(controller.live,true);
  await renderer.advanceFrames(1,1/60);
  assert.equal(camera.position.x,.08);
  await renderer.unmount();
  assert.deepEqual(camera.position.toArray(),[3,4,5]);
});

test('subscribing during paint produces one initial snapshot, not another call in the same frame',t=>{
  const root=dom(t);
  let frame;
  globalThis.requestAnimationFrame=fn=>{frame=fn;return 1};
  const source=createController(root);
  let childCalls=0,armed=false;
  source.subscribe(()=>{
    if(armed){
      armed=false;
      source.subscribe(()=>childCalls++);
    }
  });
  armed=true;
  frame(10);
  assert.equal(childCalls,1);
  frame(20);
  assert.equal(childCalls,2);
  source.dispose();
});

test('React parallax follows delayed, replaced and removed roots without restarting on rerender',async t=>{
  const host=dom(t),root=createRoot(host),shared=source();
  let api,calls=0;
  const subscribe=shared.subscribe.bind(shared);
  shared.subscribe=fn=>{calls++;return subscribe(fn)};
  function App({id}){
    api=useParallax(shared);
    return id?h('div',{ref:api.ref,key:id},h('b',{'data-depth':50,style:{translate:'2px'}})):null;
  }
  const render=id=>act(()=>root.render(h(App,{id})));
  await render(null);
  await assert.rejects(api.start(),/Attach/);
  await render('a');
  assert.equal(shared.live,true);
  const old=host.querySelector('b');
  shared.move(.1);
  assert.equal(old.style.translate,'-5px 0px');
  await render('a');
  assert.equal(calls,1);
  await render('b');
  assert.equal(old.style.translate,'2px');
  assert.equal(api.ref.current,host.firstChild);
  shared.move(.2);
  assert.equal(host.querySelector('b').style.translate,'-10px 0px');
  await render(null);
  assert.equal(shared.live,false);
  assert.equal(api.ref.current,null);
  await assert.rejects(api.start(),/Attach/);
  await act(()=>root.unmount());
});

test('DOM cleanup respects newer host translations and rolls back a failed subscription',t=>{
  const root=dom(t),shared=source();
  root.innerHTML='<i data-depth="10"></i>';
  const layer=root.firstChild;
  for(const repaint of [false,true]){
    layer.style.translate='1px';
    const view=enable(root,shared);
    layer.style.setProperty('translate','27px','important');
    if(repaint)shared.move(.1);
    view.dispose();
    assert.equal(layer.style.translate,'27px');
    assert.equal(layer.style.getPropertyPriority('translate'),'important');
  }
  const dead=createController(root);
  dead.dispose();
  assert.throws(()=>enable(root,dead),/disposed/);
  assert.equal(layer.style.translate,'27px');
});

test('stationary frames avoid repeated translate writes',t=>{
  const root=dom(t),shared=source();
  root.innerHTML='<i data-depth="10"></i>';
  const view=enable(root,shared),style=root.firstChild.style;
  const descriptor=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(style),'translate');
  let writes=0;
  Object.defineProperty(style,'translate',{get:()=>descriptor.get.call(style),set:v=>{writes++;descriptor.set.call(style,v)}});
  for(let i=0;i<120;i++)shared.move(.1);
  assert.equal(writes,1);view.dispose();
});
test('unrelated subtree changes leave existing layers untouched',async t=>{
  const root=dom(t),shared=source();
  root.innerHTML='<i data-depth="10"></i>';
  const view=enable(root,shared),changes=new MutationObserver(()=>{});
  changes.observe(root.firstChild,{attributes:true});
  root.append(document.createElement('span'));
  await Promise.resolve();
  assert.equal(changes.takeRecords().length,0);view.dispose();
});
test('refresh cannot repaint after disposal',t=>{
  const root=dom(t),shared=source();
  root.innerHTML='<i data-depth="10"></i>';
  const view=enable(root,shared);
  view.dispose();view.refresh();assert.equal(root.firstChild.style.translate,'');
});

test('DOM and React expose live choices without opening a second stream',async t=>{
  const host=dom(t),shared=source(),calls=[];
  shared.candidates=[{x:.2,y:.3,size:.16}];
  shared.selectTarget=(x,y)=>{calls.push([x,y]);return true};
  const view=enable(host,shared);
  assert.deepEqual(view.candidates,shared.candidates);
  assert.ok(view.selectTarget(.2,.3));view.dispose();
  assert.equal(view.selectTarget(.2,.3),false);
  assert.deepEqual(view.candidates,[]);
  const root=createRoot(host);
  let api;
  function App(){api=useParallax(shared);return h('div',{ref:api.ref})}
  await act(()=>root.render(h(App)));
  assert.deepEqual(api.candidates,shared.candidates);
  assert.ok(api.selectTarget(.4,.5));
  await act(()=>root.unmount());
  assert.equal(api.selectTarget(.2,.3),false);
  assert.deepEqual(api.candidates,[]);
  assert.deepEqual(calls,[[.2,.3],[.4,.5]]);
});
