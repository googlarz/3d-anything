import test from 'node:test';
import assert from 'node:assert/strict';
import {init} from '../dist/render.js';

const eye = {x:.08,y:-.04,z:.60};
import {standoff,gallery,galleryEye,diveOffset,lighting} from '../dist/neon.js';
function setup(opening,scenery,material) {
  const calls = {looks:[],sources:[],views:0, matrices:0, uploads:[], draws:[], deletes:[], programs:0, releases:0};
  let bound, position;
  const gl = new Proxy({
    createBuffer() { return {}; },
    shaderSource(_,source){calls.sources.push(source)},
    uniform1i(_,look){calls.looks.push(look)},
    createProgram() { calls.programs++; return {}; },
    deleteProgram() { calls.releases++; },
    bindBuffer(_, buffer) { bound = buffer; },
    bufferData(_, data) { calls.uploads.push({buffer:bound, data}); },
    vertexAttribPointer(i) { if (i===0) position=bound; },
    deleteBuffer(buffer) { calls.deletes.push(buffer); },
    viewport(){calls.views++},
    uniformMatrix4fv(_, __, matrix) { calls.matrices++;calls.matrix=matrix; },
    drawArrays(_, __, count) { calls.draws.push({buffer:position, count}); },
  }, {get:(target,key)=>target[key] ?? (()=>true)});
  const canvas = Object.assign(new EventTarget(), {
    getContext:()=>gl, clientWidth:961, clientHeight:543,
  });
  return {draw:init(canvas,opening,scenery,material), canvas, calls};
}

test('scene switches reuse uploaded buffers and dispose frees each exactly once',()=>{
  const {draw,calls} = setup();
  for (const index of [0,0,1,0,1]) draw(index,eye);
  assert.equal(calls.uploads.length,2);
  assert.notEqual(calls.uploads[0].buffer,calls.uploads[1].buffer);
  for (const [i,index] of [0,0,1,0,1].entries()) {
    assert.equal(calls.draws[i].buffer,calls.uploads[index].buffer);
    assert.equal(calls.draws[i].count,calls.uploads[index].data.length/6);
  }
  draw.dispose(); draw.dispose(); draw(0,eye);
  assert.equal(calls.draws.length,5);
  assert.equal(calls.releases,1);
  assert.equal(calls.deletes.length,2);
  assert.ok(calls.uploads.every(({buffer})=>calls.deletes.includes(buffer)));
});

test('loss suspends draws, restore recreates GPU state and disposal removes listeners',()=>{
  const {draw,canvas,calls} = setup();
  const model = new Float32Array(18);
  draw.setModel(model);
  draw(5,eye);
  const lost = () => canvas.dispatchEvent(new Event('webglcontextlost',{cancelable:true}));
  assert.equal(lost(),false);
  draw(5,eye);
  assert.equal(calls.draws.length,1);
  canvas.dispatchEvent(new Event('webglcontextrestored'));
  draw(5,eye);
  assert.equal(calls.programs,2);
  assert.equal(calls.uploads.length,2);
  assert.equal(calls.uploads[1].data,model);
  assert.notEqual(calls.draws[0].buffer,calls.draws[1].buffer);
  draw.dispose();
  assert.equal(calls.deletes.length,1);
  assert.equal(calls.deletes[0],calls.draws[1].buffer);
  assert.equal(lost(),true);
  canvas.dispatchEvent(new Event('webglcontextrestored'));
  assert.equal(calls.programs,2);
});

test('replacing or clearing a model invalidates only the custom mesh',()=>{
  const {draw,calls} = setup();
  draw(0,eye);
  draw.setModel(new Float32Array(18));
  draw(5,eye);
  assert.throws(()=>draw.setModel(new Float32Array(17)),RangeError);
  draw.setModel(new Float32Array(36));
  draw(5,eye);
  draw.setModel(null);
  draw(5,eye);
  draw(0,eye);
  assert.equal(calls.uploads.length,3);
  assert.equal(calls.draws.length,4);
  assert.equal(calls.draws[1].count,3);
  assert.equal(calls.draws[2].count,6);
  assert.equal(calls.draws[3].buffer,calls.draws[0].buffer);
  assert.equal(calls.deletes.length,2);
  assert.equal(calls.deletes[0],calls.draws[1].buffer);
  assert.equal(calls.deletes[1],calls.draws[2].buffer);
  draw.dispose();
});

test('sustained load changes pixel density with hysteresis and stable perspective',()=>{
  const {draw,calls,canvas} = setup();
  let time=0;
  const frames = (n,ms) => {for (let i=0;i<n;i++) draw(0,eye,time+=ms);};
  frames(1,0);
  const original = calls.matrix, max = draw.quality();
  frames(1,5000); // tab resume
  frames(39,25);
  assert.equal(draw.quality(),max);
  frames(1,25);
  assert.equal(draw.quality(),.875*max);
  frames(120,25);
  assert.equal(draw.quality(),.75*max);
  assert.deepEqual(calls.matrix,original);
  frames(150,20); // dead band
  frames(180,16);
  assert.equal(draw.quality(),.75*max);
  frames(400,16);
  assert.equal(draw.quality(),max);
  canvas.clientWidth=4096;
  canvas.clientHeight=2160;
  draw(0,eye,time+=16);
  assert.ok(canvas.width*canvas.height<=1_800_000);
  assert.ok(canvas.width*canvas.height>1_790_000);
  draw.dispose();
});

test('viewport changes only on size change or context restore',()=>{
  const {draw,canvas,calls}=setup();
  for(let i=0;i<120;i++)draw(0,eye,16*i);
  assert.equal(calls.views,1);
  canvas.clientWidth++;draw(0,eye,1920);assert.equal(calls.views,2);
  canvas.dispatchEvent(new Event('webglcontextlost'));
  canvas.dispatchEvent(new Event('webglcontextrestored'));
  draw(0,eye,1936);assert.equal(calls.views,3);
});
test('reuse static projection until pose, dimensions or context changes',()=>{
  const {draw,canvas,calls}=setup(),pose={...eye};
  for(let i=0;i<120;i++)draw(i%2,pose,16*i);
  assert.equal(calls.matrices,1);
  pose.x+=.01;draw(0,pose);canvas.clientHeight++;draw(0,pose);
  canvas.dispatchEvent(new Event('webglcontextlost'));
  canvas.dispatchEvent(new Event('webglcontextrestored'));
  draw(0,pose);assert.equal(calls.matrices,4);
});
test('reassigning the same immutable mesh keeps its GPU buffer',()=>{
  const {draw,calls}=setup(),data=new Float32Array(18);
  for(let i=0;i<10;i++){draw.setModel(data);draw(5,eye)}
  assert.equal(calls.uploads.length,1);draw.dispose();assert.equal(calls.deletes.length,1);
});

test('idle camera rendering resumes on every visible change',()=>{
  const {draw,canvas,calls}=setup();
  let time=0;
  const frame=(index=0,p=eye)=>draw(index,p,time+=16,0,true);
  for(let i=0;i<120;i++)frame();
  assert.equal(calls.draws.length,1);
  frame(1);frame(1,{...eye,x:.09});
  canvas.clientHeight++;frame(1);
  assert.equal(calls.draws.length,4);
  draw.setModel(new Float32Array(18));frame(5);frame(5);
  draw.orient(.5,.2,1.1);frame(5);frame(5);
  draw.setModel(new Float32Array(36));frame(5);
  assert.equal(calls.draws.length,7);
  canvas.dispatchEvent(new Event('webglcontextlost'));
  canvas.dispatchEvent(new Event('webglcontextrestored'));
  frame(5);assert.equal(calls.draws.length,8);
  draw.setModel(null);frame(5);frame(1);frame(5);frame(1);
  assert.equal(calls.draws.length,10);
});

test('Neon Standoff has depth and reuses its mesh across projection changes',()=>{
  const {draw,canvas,calls}=setup(standoff);
  canvas.clientWidth=1500;
  draw(6,eye);
  const data=calls.uploads[0].data;
  assert.equal(data.length%18,0);
  assert.ok(data.every((v,i)=>Number.isFinite(v)&&(i%6<3||v>=0&&v<=1)));
  assert.ok(data.some((v,i)=>i%6===2&&v>.15));
  assert.ok(data.some((v,i)=>i%6===2&&v< -1));
  assert.deepEqual(data,standoff());
  const projection=calls.matrix;
  draw(0,eye);
  assert.notDeepEqual(calls.matrix,projection);
  draw(6,eye);
  assert.deepEqual(calls.matrix,projection);
  assert.equal(calls.uploads.length,2);
});

test('gallery meshes stay finite, deterministic and within the static buffer budget',()=>{
  let bytes=0;
  for(let i=0;i<7;i++){
    const a=gallery(i);
    assert.deepEqual(a,gallery(i));
    assert.equal(a.length%18,0);
    assert.ok(a.every((v,j)=>Number.isFinite(v)&&(j%6<3||v>=0&&v<=1)));
    assert.ok(a.some((v,j)=>j%6===2&&v>.075));
    assert.ok(a.some((v,j)=>j%6===2&&v<-.5));
    bytes+=a.byteLength;
  }
  assert.ok(bytes<8*1024*1024);
});

test('low views stay above the road and shrine without clipping other scenes',()=>{
  for(const index of [2,4]){
    const floor=index===2?-.076:-.085;
    let previous=-Infinity;
    for(let i=-400;i<=200;i++){
      const input=Object.freeze({...eye,y:i/1000});
      const view=galleryEye(index,input);
      assert.ok(view.y>=floor+.018);
      assert.ok(view.y>=previous);
      assert.equal(view.x,input.x);
      assert.equal(view.z,input.z);
      if(i>=-25)assert.equal(view,input);
      previous=view.y;
    }
    const below=galleryEye(index,{...eye,y:-.02501});
    assert.ok(Math.abs(below.y+.02501)<1e-10);
  }
  for(const i of [-1,0,1,3,5])assert.equal(galleryEye(i,eye),eye);
});

test('Duskmaw dives once, reuses geometry and stops repainting after landing',()=>{
  const {draw,calls}=setup();
  let prev=-1;
  for(const ms of [0,320,500,745,910,1170,1300,5000]){
    const z=diveOffset(ms);
    assert.ok(z>=prev&&z<=0);
    prev=z;
    draw(1,eye,ms,0,true,z);
  }
  assert.equal(diveOffset(0),-.54);
  assert.equal(Math.abs(prev),0);
  assert.equal(calls.draws.length,5);
  assert.equal(calls.uploads.length,1);
});

test('gallery lighting is isolated from SDK and imported meshes across context loss',()=>{
  const sdk=setup();
  sdk.draw(0,eye);
  assert.ok(!sdk.calls.sources.some(source=>source.includes('vec3 material')));
  const {draw,canvas,calls}=setup(standoff,gallery,lighting);
  draw.setModel(new Float32Array(18));
  for(const index of [6,0,1,2,3,4,7,5])draw(index,eye);
  assert.deepEqual(calls.looks,[6,1,2,3,4,5,7,0]);
  canvas.dispatchEvent(new Event('webglcontextlost'));
  canvas.dispatchEvent(new Event('webglcontextrestored'));
  draw(6,eye);
  assert.equal(calls.looks.at(-1),6);
  assert.equal(calls.sources.filter(source=>source.includes('vec3 material')).length,2);
});

test('all seven Three.js sets upload once and stay in a single draw per moving frame',()=>{
  const {draw,calls}=setup(standoff,gallery,lighting);
  for(const index of [6,0,1,2,3,4,7]){
    draw(index,eye,0,0,true);
    draw(index,eye,1,0,true);
    draw(index,{...eye,x:-.10},2,0,true);
  }
  assert.equal(calls.uploads.length,7);
  assert.equal(calls.draws.length,14);
  for(let i=0;i<7;i++)assert.equal(calls.draws[2*i].buffer,calls.draws[2*i+1].buffer);
});

test('Ronin blade projects in front of the mask and shifts against the distant skyline',()=>{
  const data=gallery(6);
  let nearest=-Infinity,far=Infinity;
  for(let i=2;i<data.length;i+=6){
    nearest=Math.max(nearest,data[i]);
    far=Math.min(far,data[i]);
  }
  assert.ok(nearest>.22&&nearest<.24);
  assert.ok(far< -1.5);
  const x=(eyeX,z)=>-eyeX*z/(.6-z);
  assert.ok(x(.1,nearest)<-.05 && x(.1,far)>.05);
});
