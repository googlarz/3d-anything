/** Eye relative to screen centre. +X right, +Y up, +Z toward the viewer. */
export type Eye = { x: number; y: number; z: number };

/**
 * Off-axis WebGL projection, column-major, NDC depth [-1, 1].
 * The physical viewport lies in the XY plane at Z = 0. Use the same length
 * units for eye, viewport, clip distances and scene. Apply view translation
 * by -eye separately, without rotating the camera toward the screen centre.
 */
export function project(
  eye: Eye, width: number, height: number, near = 0.01, far = 1000,
): Float32Array {
  const { x, y, z } = eye;
  if (![x, y, z, width, height, near, far].every(Number.isFinite)
      || z <= 0 || width <= 0 || height <= 0 || near <= 0 || far <= near) {
    throw new RangeError('Expected finite inputs, positive eye.z and viewport dimensions, and 0 < near < far');
  }

  // At the near plane, left = (-width/2 - x) * near/z, similarly for
  // the other edges. Substituting these into the frustum matrix cancels
  // near from the scale and offset terms.
  const range = far - near;
  const matrix = new Float32Array([
    2 * z / width, 0, 0, 0,
    0, 2 * z / height, 0, 0,
    -2 * x / width, -2 * y / height, -(far + near) / range, -1,
    0, 0, -2 * near * far / range, 0,
  ]);
  if (!matrix.every(Number.isFinite) || !matrix[0] || !matrix[5] || !matrix[14]) {
    throw new RangeError('Projection exceeds Float32 range');
  }
  return matrix;
}

/** Structural subset of THREE.PerspectiveCamera. No runtime Three.js import. */
export interface ThreeCamera {
  near: number;
  far: number;
  position: { set(x: number, y: number, z: number): void };
  quaternion: { identity(): void };
  projectionMatrix: { fromArray(values: Float32Array): void };
  projectionMatrixInverse: { fromArray(values: Float32Array): void; invert(): void };
  updateMatrixWorld(force: boolean): void;
}

/**
 * Apply immediately before rendering with standard WebGL depth. Use a
 * dedicated, unscaled PerspectiveCamera with automatic matrix updates and
 * the screen frame as its parent coordinate system. This owns the local
 * pose and projection. Reapply after resize or updateProjectionMatrix().
 */
export function applyThreeCamera(
  camera: ThreeCamera, eye: Eye, width: number, height: number,
): void {
  const matrix = project(eye, width, height, camera.near, camera.far);
  camera.position.set(eye.x, eye.y, eye.z);
  camera.quaternion.identity();
  camera.updateMatrixWorld(true);
  camera.projectionMatrix.fromArray(matrix);
  camera.projectionMatrixInverse.fromArray(matrix);
  camera.projectionMatrixInverse.invert();
}
