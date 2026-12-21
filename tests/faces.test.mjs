import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Faces } from '../dist/faces.js';
import { CASCADE, CASCADE_LICENSE } from '../dist/cascade.js';

test('packed alt2 data and redistribution notice match the pinned source', () => {
  const sha256 = value => createHash('sha256').update(value).digest('hex');
  assert.equal(sha256(CASCADE_LICENSE), '341f397efc80e66cdbf6eae68d3bad9108b9f8b6a6af2cf046870a0d72737ab7');
  assert.equal(sha256(Buffer.from(CASCADE, 'base64')), '57c9ab12b11fca12de325332b3d0f2206bcea07b4708cb200d24268d3d0cdd76');
});

import {portrait} from './portrait.mjs';

function check(face, cx, cy, size) {
  assert.ok(Math.abs(face.x * 256 - cx) < 5);
  assert.ok(Math.abs(face.y * 144 - cy) < 5);
  assert.ok(Math.abs(face.size * 256 - size) < size * .25);
}

test('frontal detections follow translation and scale without stale detections', () => {
  const detector = new Faces();
  const frame = new Uint8Array(256 * 144);
  for (const [cx, cy, size] of [[128,72,60], [80,55,60], [170,80,40], [128,72,90]]) {
    portrait(frame.fill(65), cx, cy, size);
    const copy = frame.slice();
    const faces = detector.detect(frame, 256, 144);
    assert.deepEqual(frame, copy);
    assert.equal(faces.length, 1);
    check(faces[0], cx, cy, size);
    assert.deepEqual(detector.detect(frame.fill(0), 256, 144), []);
  }
});

test('nearby windows merge but distinct faces remain separate', () => {
  const frame = new Uint8Array(256 * 144).fill(65);
  portrait(frame, 80, 55, 60);
  portrait(frame, 170, 80, 50);
  const hits = new Faces().detect(frame, 256, 144).sort((a,b) => a.x - b.x);
  assert.equal(hits.length, 2);
  check(hits[0], 80, 55, 60);
  check(hits[1], 170, 80, 50);
});

test('flat, undersized, non-face and malformed inputs', () => {
  const detector = new Faces();
  for (const [w,h] of [[216,216],[200,112],[10,10],[40,200]]) {
    assert.deepEqual(detector.detect(new Uint8Array(w*h).fill(255), w, h), []);
  }
  const ramp = Uint8Array.from({ length: 256*144 }, (_,i) => i % 256);
  assert.deepEqual(detector.detect(ramp, 256, 144), []);
  for (const [w,h] of [[0,2],[Infinity,0],[.5,8],[42,42],[-2,-2]]) {
    assert.throws(() => detector.detect(new Uint8Array(4), w, h), RangeError);
  }
});

test('focused integrals match a clean detector across alternating regions and scales',()=>{
  const detector=new Faces(),frame=new Uint8Array(256*144);
  for(const [x,y,size] of [[128,72,60],[37,33,40],[213,110,40],[85,65,75],[188,42,45]]){
    portrait(frame.fill(65),x,y,size);
    const region={x:x/256,y:y/144,size:size/256};
    detector.detect(frame,256,144);
    const result=detector.detect(frame,256,144,region);
    assert.ok(result.length);
    assert.deepEqual(result,new Faces().detect(frame,256,144,region));
    assert.deepEqual(detector.detect(frame,256,144),new Faces().detect(frame,256,144));
  }
});
