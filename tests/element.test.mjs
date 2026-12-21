import test from 'node:test';
import assert from 'node:assert/strict';
import { defineThreeDAnything } from '../dist/element.js';

test('registration is safe in a process without a DOM', () => {
  assert.doesNotThrow(defineThreeDAnything);
});

function browser(t, getUserMedia) {
  const registry = new Map(), frames = new Map(), poses = [];
  let raf = 0, observing = 0;
  const counts = [];
  let currentEye;
  const gl = new Proxy({
    drawArrays: (_, __, n) => {counts.push(n);poses.push(currentEye)},
    getUniformLocation: (_,name)=>name,
    uniform3f: (name, x, y, z) => {if(name==='eye')currentEye=[x,y,z]},
  }, { get: (target, key) => target[key] ?? (() => true) });
  class Node extends EventTarget {
    children = [];
    attributes = new Map();
    style={setProperty(){},removeProperty(){}};
    clientWidth = 640;
    clientHeight = 360;
    constructor(tag) { super(); this.tag = tag; this.ownerDocument = document; }
    append(...items) { this.children.push(...items); }
    replaceChildren(...items) { this.children = items; }
    getAttribute(name) { return this.attributes.get(name) ?? null; }
    setAttribute(name, value) {
      this.attributes.set(name, value);
      this.attributeChangedCallback?.();
    }
    attachShadow() { return this.shadowRoot = new Node('root'); }
    getContext() { return gl; }
    setPointerCapture() {}
    getBoundingClientRect() { return { left:0, top:0, width: this.clientWidth, height: this.clientHeight }; }
    play() {}
    pause() {}
    requestVideoFrameCallback() { return 1; }
    cancelVideoFrameCallback() {}
  }
  const doc = Object.assign(new EventTarget(), {
    defaultView: new EventTarget(), createElement: tag => new Node(tag),
  });
  const globals = {
    document: doc, HTMLElement: Node, devicePixelRatio: 1,
    navigator: { mediaDevices: { getUserMedia } },
    customElements: {
      get: tag => registry.get(tag),
      define(tag, ctor) { assert.ok(!registry.has(tag)); registry.set(tag, ctor); },
    },
    ResizeObserver: class {
      observe() { observing++; }
      disconnect() { observing--; }
    },
    requestAnimationFrame(fn) { frames.set(++raf, fn); return raf; },
    cancelAnimationFrame(id) { frames.delete(id); },
  };
  for (const [key, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => old ? Object.defineProperty(globalThis, key, old) : delete globalThis[key]);
  }
  defineThreeDAnything();
  defineThreeDAnything();
  const Viewer = registry.get('three-d-anything');
  const viewer = new Viewer();
  viewer.connectedCallback();
  const section = viewer.shadowRoot.children.find(el => el.tag === 'section');
  const canvas = section.children.find(el => el.tag === 'canvas');
  return {
    viewer, canvas, doc, poses, counts, frames, observing: () => observing,
    frame() {
      const queued = [...frames.values()];
      frames.clear();
      queued.forEach(fn => fn(performance.now()));
    },
  };
}

test('scene changes, drag, keyboard and idle rendering need no camera', t => {
  let requests = 0;
  const b = browser(t, () => { requests++; });
  const { viewer, canvas, poses } = b;
  assert.equal(viewer.scene, 0);
  for (let i = 0; i < 5; i++) {
    viewer.scene = i;
    assert.equal(viewer.scene, i);
    b.frame();
  }
  assert.equal(poses.length, 5);
  assert.equal(b.frames.size, 0);
  viewer.setAttribute('scene', '-2');
  assert.equal(viewer.scene, 0);
  function pointer(type, clientX) {
    canvas.dispatchEvent(Object.assign(new Event(type), { pointerId: 7, button: 0, clientX, clientY: 20 }));
  }
  pointer('pointermove', 60);
  pointer('pointerdown', 80);
  pointer('pointermove', 400);
  pointer('pointerup', 400);
  pointer('pointermove', 10);
  b.frame();
  assert.deepEqual(poses.at(-1), [.17, 0, .6]);
  viewer.recenter();
  canvas.dispatchEvent(Object.assign(new Event('keydown'), { key: 'ArrowUp' }));
  b.frame();
  assert.deepEqual(poses.at(-1), [0, .02, .6]);
  assert.equal(requests, 0);
  viewer.disconnectedCallback();
  assert.equal(b.observing(), 0);
  assert.equal(b.frames.size, 0);
  viewer.connectedCallback();
  assert.equal(b.observing(), 1);
  assert.equal(b.frames.size, 1);
  viewer.disconnectedCallback();
});

test('manual camera, late permission, hide and disconnect stop only their own streams', async t => {
  let grant, requests = 0;
  const track = () => Object.assign(new EventTarget(), { stops: 0, stop() { this.stops++; } });
  const old = track(), active = track();
  const b = browser(t, opts => {
    assert.equal(opts.audio, false);
    return ++requests === 1 ? new Promise(resolve => { grant = resolve; }) : { getTracks: () => [active] };
  });
  const { viewer, doc } = b;
  const pending = viewer.startCamera();
  assert.equal(viewer.startCamera(), pending);
  assert.equal(requests, 1);
  viewer.stopCamera();
  await assert.rejects(pending, {name:'AbortError'});
  await viewer.startCamera();
  assert.equal(viewer.cameraActive, true);
  grant({ getTracks: () => [old] });
  await Promise.resolve();
  assert.equal(old.stops, 1);
  assert.equal(active.stops, 0);
  assert.equal(viewer.cameraActive, true);
  doc.hidden = true;
  doc.dispatchEvent(new Event('visibilitychange'));
  assert.equal(active.stops, 1);
  assert.equal(viewer.cameraActive, false);
  assert.equal(b.frames.size, 0);
  doc.hidden = false;
  doc.dispatchEvent(new Event('visibilitychange'));
  assert.equal(requests, 2);
  await viewer.startCamera();
  viewer.disconnectedCallback();
  assert.equal(active.stops, 2);
  assert.equal(b.frames.size, 0);
  await assert.rejects(viewer.startCamera(), /connected/);
});

test('camera rejection leaves controls usable and the next request can retry', async t => {
  let requests = 0;
  const { viewer, frame, poses } = browser(t, () => {
    requests++;
    throw new DOMException('Denied', 'NotAllowedError');
  });
  await assert.rejects(viewer.startCamera(), /blocked/i);
  assert.equal(viewer.cameraActive, false);
  frame();
  assert.deepEqual(poses.at(-1), [0, 0, .6]);
  await assert.rejects(viewer.startCamera(), /blocked/i);
  assert.equal(requests, 2);
  viewer.disconnectedCallback();
});

test('model override, context restoration, and clearing the override', t => {
  const b = browser(t);
  const { viewer, canvas } = b;
  assert.throws(() => viewer.setModel(new Float32Array(17)), RangeError);
  const triangle = new Float32Array([
    0,0,0,1,0,0,   0,.1,0,0,1,0,   .1,0,0,0,0,1,
  ]);
  viewer.setModel(triangle);
  b.frame();
  assert.equal(b.counts.at(-1), 3);
  canvas.dispatchEvent(new Event('webglcontextlost'));
  assert.equal(b.frames.size, 0);
  canvas.dispatchEvent(new Event('webglcontextrestored'));
  b.frame();
  assert.deepEqual(b.counts, [3, 3]);
  viewer.scene = 2;
  viewer.setModel(null);
  b.frame();
  assert.ok(b.counts.at(-1) > 3);
  viewer.disconnectedCallback();
});

test('embedded face controls keep the player on recenter and switch without reopening capture',async t=>{
  let requests=0,stops=0,restarts=0;
  const track=Object.assign(new EventTarget(),{stop(){stops++}});
  const b=browser(t,()=>{requests++;return {getTracks:()=>[track]}});
  const old=Object.getOwnPropertyDescriptor(globalThis,'Worker');
  Object.defineProperty(globalThis,'Worker',{value:class{terminate(){restarts++}},configurable:true});
  t.after(()=>old?Object.defineProperty(globalThis,'Worker',old):delete globalThis.Worker);
  const viewer=b.viewer;
  try{
    await viewer.startCamera();
    const section=viewer.shadowRoot.children[1];
    const preview=section.children[1],footer=section.children[2];
    const status=footer.children.find(e=>e.tag==='span');
    const control=name=>footer.children.find(e=>e.textContent===name);
    assert.equal(viewer.tracking.trackingMode,'face');
    assert.throws(()=>viewer.selectTarget(NaN,.5),RangeError);
    assert.ok(viewer.selectTarget(.3,.5));
    viewer.tracking.frame(true,100);
    assert.equal(preview.getAttribute('data-live'),'true');
    control('Recenter').onclick();
    assert.equal(restarts,0);
    viewer.tracking.frame(false,310);assert.match(status.textContent,/recover/i);
    assert.equal(preview.getAttribute('data-live'),'false');
    viewer.tracking.frame(false,900);assert.match(status.textContent,/lost/i);
    viewer.tracking.frame(false,950,null,'ambiguous');assert.match(status.textContent,/choose/i);
    const picks=[];
    viewer.selectTarget=(x,y)=>{picks.push([x,y]);return true};
    preview.dispatchEvent(Object.assign(new Event('click'),{clientX:160,clientY:180}));
    assert.deepEqual(picks,[[.75,.5]]);
    viewer.tracking.recordScan([{x:.25,y:.6,size:.2},{x:.75,y:.3,size:.2}],performance.now());
    preview.dispatchEvent(Object.assign(new Event('keydown'),{key:'1'}));
    assert.deepEqual(picks[1],[.75,.3]);
    control('Find again').onclick();
    assert.equal(restarts,1);assert.equal(requests,1);
    viewer.stopCamera();assert.equal(stops,1);
    assert.deepEqual(viewer.tracking.candidates,[]);
  }finally{viewer.disconnectedCallback()}
});

test('static camera poses avoid repeat draws but still respond to scene changes',async t=>{
  const track=Object.assign(new EventTarget(),{stop(){}});
  const b=browser(t,()=>({getTracks:()=>[track]}));
  try{
    await b.viewer.startCamera();
    for(let i=0;i<60;i++)b.frame();
    assert.equal(b.counts.length,1);
    b.viewer.scene=2;b.frame();
    assert.equal(b.counts.length,2);
  }finally{b.viewer.disconnectedCallback()}
});
