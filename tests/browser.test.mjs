import test from 'node:test';
import assert from 'node:assert/strict';
import {startBrowser} from '../dist/browser.js';

test('browser capture lifecycle with simulated video and model',async t=>{
  const assets={moduleUrl:'data:text/javascript,'+encodeURIComponent(`
    export const FilesetResolver={forVisionTasks:()=>({})};
    export const FaceLandmarker={createFromOptions:()=>({
      close(){globalThis.closedModel=true},
      detectForVideo(){return {faceLandmarks:[]}}
    })};
  `),wasmRoot:'',modelUrl:''};
  let frame,ended,stops=0;
  const track={stop(){stops++},addEventListener(_,fn){ended=fn},removeEventListener(){}};
  const video={readyState:2,play(){},pause(){},requestVideoFrameCallback(fn){frame=fn},cancelVideoFrameCallback(){}};
  globalThis.document={baseURI:'https://example.com/',createElement:()=>video};
  const prev=Object.getOwnPropertyDescriptor(globalThis,'navigator');
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{mediaDevices:{
    getUserMedia(opts){assert.equal(opts.audio,false);return {getTracks:()=>[track]}}
  }}});
  t.after(()=>{delete globalThis.document;delete globalThis.closedModel;delete globalThis.navigator;if(prev)Object.defineProperty(globalThis,'navigator',prev)});
  let error;
  const samples=[];
  const ctl=new AbortController();
  await startBrowser(s=>samples.push(s),e=>error=e,ctl.signal,assets);
  frame();
  assert.deepEqual(samples,[null]);
  ended();
  assert.match(error.message,/disconnected/);
  ctl.abort();
  assert.equal(stops,1);
  assert.ok(globalThis.closedModel);
  assert.equal(video.srcObject,null);
});

test('permission requested synchronously before any model download',async t=>{
  const prev=Object.getOwnPropertyDescriptor(globalThis,'navigator');
  const log=[];
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{mediaDevices:{
    getUserMedia(){log.push('permission');throw new DOMException('Denied','NotAllowedError')}
  }}});
  globalThis.document={createElement:()=>({pause(){}})};
  t.after(()=>{delete globalThis.document;delete globalThis.navigator;if(prev)Object.defineProperty(globalThis,'navigator',prev)});
  const pending=startBrowser(()=>{},()=>{},new AbortController().signal,{get moduleUrl(){throw Error('premature download')}});
  assert.deepEqual(log,['permission']);
  await assert.rejects(pending,/Camera blocked/);
});

test('local patch follows translation and rejects blank frames',async()=>{
  const {Patch}=await import('../dist/local.js');
  const tracker=new Patch();
  const gray=new Uint8Array(160*90);
  assert.equal(tracker.read(gray),null);
  for(let i=0;i<gray.length;i++)gray[i]=Math.round(128+100*Math.sin(i*.0123)*Math.cos(i*.21));
  assert.equal(tracker.read(gray).x,.5);
  const next=new Uint8Array(gray.length);
  next.set(gray.slice(0,-326),326);
  const result=tracker.read(next);
  assert.equal(result.x,86/160);
  assert.equal(result.y,47/90);
  assert.equal(tracker.read(new Uint8Array(gray.length)),null);
});

test('offline camera shows video and stops without loading MediaPipe',async t=>{
  const prev=Object.getOwnPropertyDescriptor(globalThis,'navigator');
  let stopped=false;
  const track={stop(){stopped=true},addEventListener(){},removeEventListener(){}};
  const stream={getTracks:()=>[track]};
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{mediaDevices:{getUserMedia:()=>stream}}});
  globalThis.document={createElement:()=>({getContext:()=>({})})};
  t.after(()=>{delete globalThis.document;delete globalThis.navigator;if(prev)Object.defineProperty(globalThis,'navigator',prev)});
  const video={pause(){},play(){},requestVideoFrameCallback(){return 1},cancelVideoFrameCallback(){}};
  const ui={video,local:true,notify(){}};
  const ctl=new AbortController();
  await startBrowser(()=>{},()=>{},ctl.signal,{get moduleUrl(){throw Error('unexpected download')}},ui);
  assert.equal(video.srcObject,stream);
  ui.reset();
  ctl.abort();
  assert.ok(stopped);
  assert.equal(video.srcObject,null);
});
