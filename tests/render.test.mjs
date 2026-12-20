import test from 'node:test';
import assert from 'node:assert/strict';
import {init} from '../dist/render.js';

const eye = {x:.08,y:-.04,z:.60};
function setup() {
  const calls = {uploads:[], draws:[], deletes:[], programs:0, releases:0};
  let bound, position;
  const gl = new Proxy({
    createBuffer() { return {}; },
    createProgram() { calls.programs++; return {}; },
    deleteProgram() { calls.releases++; },
    bindBuffer(_, buffer) { bound = buffer; },
    bufferData(_, data) { calls.uploads.push({buffer:bound, data}); },
    vertexAttribPointer(i) { if (i===0) position=bound; },
    deleteBuffer(buffer) { calls.deletes.push(buffer); },
    uniformMatrix4fv(_, __, matrix) { calls.matrix=matrix; },
    drawArrays(_, __, count) { calls.draws.push({buffer:position, count}); },
  }, {get:(target,key)=>target[key] ?? (()=>true)});
  const canvas = Object.assign(new EventTarget(), {
    getContext:()=>gl, clientWidth:961, clientHeight:543,
  });
  return {draw:init(canvas), canvas, calls};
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
