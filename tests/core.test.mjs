import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyThreeCamera, project } from '../dist/core.js';

function ndc(m, eye, point) {
  const v = [point[0] - eye.x, point[1] - eye.y, point[2] - eye.z, 1];
  const row = i => v.reduce((sum, value, j) => sum + m[4 * j + i] * value, 0);
  return [0, 1, 2].map(i => row(i) / row(3));
}

function close(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} != ${expected}`);
}

test('screen anchors stay fixed across lateral, vertical and depth motion', () => {
  for (const eye of [{ x: 0, y: 0, z: 1 }, { x: -0.3, y: 0.2, z: 0.33 }, { x: 0.1, y: -0.08, z: 2 }]) {
    const m = project(eye, 0.4, 0.25);
    assert.ok(m instanceof Float32Array);
    for (const u of [-1, 0, 1]) for (const v of [-1, 0, 1]) {
      const [x, y] = ndc(m, eye, [0.2 * u, 0.125 * v, 0]);
      close(x, u);
      close(y, v);
    }
  }
});

test('parallax reverses across the screen plane', () => {
  const eye = { x: 0.1, y: 0.05, z: 1 };
  const m = project(eye, 1, 1);
  const front = ndc(m, eye, [0, 0, 0.5]);
  const back = ndc(m, eye, [0, 0, -1]);
  close(front[0], -0.2);
  close(front[1], -0.1);
  close(back[0], 0.1);
  close(back[1], 0.05);
});

test('clip distances map to WebGL depth limits', () => {
  const eye = { x: 0.1, y: -0.05, z: 2 };
  const m = project(eye, 1, 1, 0.2, 45);
  close(ndc(m, eye, [0, 0, 1.8])[2], -1);
  close(ndc(m, eye, [0, 0, -43])[2], 1);
});

test('reject invalid inputs and unrepresentable matrices', () => {
  const e = { x: 0, y: 0, z: 1 };
  for (const args of [
    [{ ...e, z: 0 }, 1, 1], [{ ...e, z: -1 }, 1, 1],
    [{ ...e, x: NaN }, 1, 1], [{ ...e, y: Infinity }, 1, 1],
    [e, 0, 1], [e, 1, -1], [e, 1, 1, 0], [e, 1, 1, 1, 1],
    [e, 1, 1, 2, 1], [e, 1, 1, 1, Infinity], [e, 1e-60, 1],
  ]) assert.throws(() => project(...args), RangeError);
});

test('Three adapter owns local pose and refreshes both projection matrices', () => {
  const eye = { x: 0.2, y: -0.1, z: 1.2 };
  const calls = [];
  const camera = {
    near: 0.3, far: 20,
    position: { set: (...xyz) => calls.push(xyz) },
    quaternion: { identity: () => calls.push('identity') },
    updateMatrixWorld: force => calls.push(force),
    projectionMatrix: { fromArray: m => calls.push(m) },
    projectionMatrixInverse: {
      fromArray: m => calls.push(m),
      invert: () => calls.push('invert'),
    },
  };
  assert.throws(() => applyThreeCamera(camera, eye, 0, 1), RangeError);
  assert.deepEqual(calls, []);
  applyThreeCamera(camera, eye, 0.5, 0.25);
  const m = project(eye, 0.5, 0.25, 0.3, 20);
  assert.deepEqual(calls, [[0.2, -0.1, 1.2], 'identity', true, m, m, 'invert']);
});
