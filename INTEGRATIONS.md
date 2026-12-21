# 3D Anything integrations

Use Node 22 or newer. From a checkout run `npm ci`, `npm run build:packages` and `npm pack ./dist/packages/dom`. Install the resulting local archive in your project with `npm install ./3d-anything-dom-0.3.41.tgz`. Repeat for react, r3f or depth. The scoped names below are local packages. No npm registry publication is required. Alternatively, run `npm pack` at the root and install that archive for all four entry points. Replace `@3d-anything/dom` with `3d-anything/dom`, and similarly for the others.

Run in a browser on HTTPS or localhost. Allow blob workers. Call start from a click and handle camera denial. Pointer movement works without permission. The examples use one viewer and unscaled, screen-aligned coordinates. Release each view on unmount.

## HTML

```html
<section id="poster">
  <h1 data-depth="90">Foreground</h1>
  <div data-depth="-50">Background</div>
</section>
<button id="start">Start camera</button>
<button id="stop">Stop camera</button>
```

```js
import { enable } from '@3d-anything/dom';
const view = enable(document.querySelector('#poster'));
document.querySelector('#start').onclick = () => view.start().catch(console.error);
document.querySelector('#stop').onclick = view.stop;
// On teardown call view.dispose()
```

The value sets horizontal and vertical displacement in CSS pixels per metre of viewer movement. Positive values move opposite the viewer. Zero holds the screen plane. Translations of nested layers add up. The adapter temporarily controls CSS translate and leaves transform alone. It watches new descendants and data-depth changes.

## React 19

```jsx
'use client';
import { ThreeDAnything, useParallax } from '@3d-anything/react';
export function Product() {
  const { ref, start, stop } = useParallax();
  return <section ref={ref}>
    <h2 data-depth="70">Moonrise</h2>
    <button onClick={() => start().catch(console.error)}>Track heading</button>
    <button onClick={stop}>Stop</button>
    <ThreeDAnything scene={3} style={{height:400}} />
  </section>;
}
```

The viewer wraps the [Web Component](ELEMENT.md) and has its own camera controls. The hook moves annotated HTML descendants. You can render the root conditionally or replace it with a new key. Detaching the ref restores layer styles and stops an owned camera. A shared controller stays active. Call start again after attaching a new root if the hook owns the camera. Use a single camera owner at a time.

## React Three Fiber 9

Install React 19, React DOM 19, Three.js r180 or newer and @react-three/fiber 9 in the host.
For TypeScript with @types/three 0.180, install @webgpu/types and include "@webgpu/types" in compilerOptions.types alongside existing entries if GPUTexture is missing.

```jsx
'use client';
import { useRef } from 'react';
import { Canvas } from '@react-three/fiber';
import { HeadTracking } from '@3d-anything/r3f';
export function WindowView() {
  const input = useRef(null);
  return <>
    <button onClick={() => input.current?.start().catch(console.error)}>Start</button>
    <button onClick={() => input.current?.stop()}>Stop</button>
    <Canvas frameloop="demand">
      <HeadTracking width={0.32} onReady={value => { input.current = value }} />
      <mesh position={[0,0,-0.15]}>
        <boxGeometry args={[0.10,0.10,0.10]} />
        <meshNormalMaterial />
      </mesh>
    </Canvas>
  </>;
}
```

Width is the displayed canvas width in metres. Height defaults to the current aspect ratio. Use a dedicated perspective camera without competing controls. Unmount restores the host camera. The render loop remains owned by Fiber.

## Colour image and depth map

```js
import { depthView } from '@3d-anything/depth';
const [image,depth] = await Promise.all(['photo.jpg','depth.png'].map(async url => {
  const img = new Image();
  img.src = url;
  await img.decode();
  return img;
}));
const photo = depthView(document.querySelector('canvas'), {image,depth,strength:0.03});
document.querySelector('#start').onclick = () => photo.start().catch(console.error);
document.querySelector('#stop').onclick = photo.stop;
// Call photo.dispose() on teardown
```

Use a dedicated canvas and two aligned, same-aspect images readable by Canvas 2D. White is near, black is far and mid-grey is the screen plane. Set invert to true for reverse maps. The renderer samples the red channel with bilinear colour interpolation. The default width cap is 720 pixels and the total cap is one megapixel. This visual effect cannot reconstruct hidden surfaces or infer depth. Large shifts can stretch edges.

## Share one camera

Create one controller with `createController(surface, console.error)` from the DOM package. Pass it as the second argument of enable, the argument of useParallax, the controller prop of HeadTracking or the controller option of depthView. Call start and stop on that controller. Dispose the views first, then the controller. A hidden tab stops capture.

## Recovery and diagnostics

The DOM controller and the object returned by spatialize expose the same browser camera diagnostics. For the Web Component read viewer.tracking and call recovery methods on the element.

```js
const unsubscribe = controller.onTrackingChange(({ trackingMode, status }) => {
  indicator.textContent = trackingMode + ' · ' + status;
});
centerButton.onclick = () => controller.recenter();
retryButton.onclick = () => controller.reacquire();
// Call unsubscribe() before disposing the view.
```

- recenter() keeps the current target and resets neutral calibration. The SDK also accepts recalibrate().
- reacquire() resets calibration and replaces the local face detector or manual template on the existing stream. It never requests camera access. In MediaPipe mode it resets calibration only. The React hook and depth view also forward reacquire().
- trackingMode is off, face, manual or mediapipe. Automatic fallback changes face to manual. Select explicit face mode in the SDK if fallback is unsuitable.
- status is idle, searching, confirming, tracking, uncertain, recovering, ambiguous or lost. The listener receives an initial snapshot and subsequent transitions. Tracking means the camera produced a target. Calibration can still be in progress. These fields describe camera capture only, excluding external samples passed to push().
- During a crossing, local face tracking can report `ambiguous` for up to 1.9 seconds from the last visual match while video keeps arriving. Wait for `tracking` before using a new pose. If the original image match fails and a single detection suddenly moves more than 0.78 face widths or grows by over 60%, the same protection applies even if the detector never saw both people together. A second face cannot extend that deadline. Without a recent crossing the local template expires after 700 ms. A stalled video stream can report `lost` sooner than the crossing deadline.
- lastSeenMs uses the performance.now() clock. confidence is the current local face patch match score from 0 to 1, not an identity probability. Both are null when unavailable. Read live properties for per-frame values.
- processingP95Ms measures synchronous camera callback processing over up to 120 frames, excluding worker execution, camera exposure and rendering. Read it occasionally, outside your render loop. The standalone viewer shows it in the M panel.

### Check a real camera locally

Open the offline HTML, start the camera and press M. After calibration, compare 60 seconds of stationary viewing and slow turns in daylight and dim light. Cover the camera briefly, then for one second. Check return to the same target, recovery after a second person crosses and the effect of rotating the device. Record the camera mode, display frame p95, frame processing p95, valid sample percentage and longest gap separately. These counters do not measure motion-to-display latency. A high sample percentage alone cannot verify that the right person was tracked. No video export is required.

## Keeping a player and handling timing

The local face tracker defaults to `sticky`. Two new boxes at the same coordinates cannot overwrite an active template. After template expiry the tracker can acquire another viewer. Use the stricter mode for single-player games:

```js
const view = spatialize({camera, width: .52, height: .30,
  tracking: 'face', targetPolicy: 'locked'});
retryButton.onclick = () => view.reacquire();
```

Use `controller.selectTarget(x, y)` to choose a face on the existing stream from DOM, depth or Fiber. Coordinates are normalized and unmirrored (use `1 - x` for a mirrored preview). A true result accepts the selection and resets calibration. Wait for tracking to confirm the match. Returns false outside local face mode or while stopped.

For shared DOM, React, depth and Fiber use `createController(surface, onError, 'locked')`. After the first successful match, locked mode requires explicit reacquisition if the original template expires or the video changes aspect. It disables automatic fallback to manual texture tracking. The standalone Player lock option also lets you click a new target or press R. This tracks visual continuity only. Similar images can match, and the score does not establish identity.

Both spatialize() and createController() stop capture on pagehide or when the document becomes hidden, including pending starts. Returning from the back/forward cache requires an explicit start(). Calls during startup share the same outcome. For browser capture the second sample callback argument is capture time in milliseconds when available, otherwise callback arrival time. Use the performance.now() time domain for rendering. Duplicate, reversed and over-220 ms old source frames are skipped. Acquisition tolerates capture intervals up to 375 ms, including 3 Hz video with jitter. The interval between frames and the age of an individual frame at delivery are separate limits.

Depth views use WebGL2 for images of at least 65,536 pixels when available. Choose `renderer: 'cpu'` to avoid an extra graphics context. Read view.renderer to check the active path. Identical offsets skip rendering. Use a dedicated output canvas.

### Camera ownership and timing (0.3.11)

Handle `AbortError` when cancelling a pending SDK or DOM start. Detach automatic restart listeners before intentionally stopping a stream. In Fiber, set `<HeadTracking enabled={false} ... />` during cutscenes to release the camera pose and projection. This leaves capture running but unsubscribes the view from display updates until re-enabled. Call the controller's stop method to turn the webcam off. While enabled, use a dedicated camera or animate its parent. After a resize, update the host projection before the next tracked frame.

The SDK and DOM controller expose `captureToCallbackP95Ms` over the last 120 valid capture timestamps, including late arrivals rejected by tracking. It is null without timestamp support. This excludes detection and rendering. Do not add independent percentiles to estimate end-to-end latency.

### Delayed samples and explicit selection (0.3.15)

External trackers may call `view.push(sample, captureMs, arrivalMs)` with both times in the same monotonic clock as `view.update(nowMs)`. Omit arrival time when capture timing is unknown. Sustained delivery delay extends the prediction fade by up to 80 ms. The displacement limit remains 28.5 mm per lateral axis. Camera adapters supply timing automatically when available.

In Auto, Face lock and Player lock, a manual selection stays active on the current video geometry until a successful live match, another selection or a reset. Press R to resume automatic search in the demo. In Player lock, when a video aspect change invalidates a locked target or pending selection, the SDK immediately reports `lost` with null confidence and lastSeenMs. Scanning pauses until you call `selectTarget(x, y)` or `reacquire()` (click the preview or press R in the demo). Rotation during the initial search keeps scanning. This is a geometric constraint, not identity recognition.

### Selecting a player from Three.js

After `await view.start()`, call `view.selectTarget(x, y)` on a controller returned by `spatialize`. Use normalized coordinates in the original video (top left is 0,0). For a mirrored preview use `1 - x` after accounting for any crop or letterboxing.

The call returns true when local face tracking accepts the region. Wait for `view.ready` before assuming calibration has finished. Selecting resets pose, calibration and session diagnostics without reopening the camera. It returns false while stopped or in manual or MediaPipe mode. Invalid coordinates throw RangeError. Use `targetPolicy: 'locked'` to prevent automatic handoff after loss.

When local tracking has seen multiple faces, it suspends distant template searches during the crossing. If the template expires in that situation, Auto and Face lock report `ambiguous` and pause until `selectTarget(x,y)` or `reacquire()`. In the demo, select your face or press R. Ordinary single-viewer loss still allows automatic recovery. Apple Vision waits for a single eligible face after a previous selection expires in a crowd.

## Single script setup

Download `3d-anything.js` from the release. Include it once with `defer data-auto` to apply pointer parallax to descendants of the page body with numeric `data-depth` values. Omit `data-auto` to call `ThreeDAnything.enable(root)` yourself and keep its return value. Use a wrapper for any host element that already animates CSS translate.

```html
<script defer data-auto src="/3d-anything.js"></script>
<div data-depth="80">Move your pointer here</div>
<button id="start-view">Start camera</button>
<button id="stop-view">Stop camera</button>
<p id="view-message" role="status"></p>
<script>
  window.addEventListener('DOMContentLoaded', () => {
    const view = ThreeDAnything.view;
    document.getElementById('start-view').onclick = async () => {
      try { await view.start(); }
      catch (error) { document.getElementById('view-message').textContent = error.message; }
    };
    document.getElementById('stop-view').onclick = () => view.stop();
  });
</script>
```

Call `view.dispose()` on teardown to remove handlers and restore translations. Camera mode needs HTTPS or localhost, permission and support for blob workers. The library does not request access on page load.

## Tracking diagnostics

Press M in the demo. Once per second the panel flags low coverage, slow processing, irregular display frames or high capture delay when available. It cannot confirm who is being tracked. Resolution uses frame cadence as an indirect rendering load signal plus camera processing P95, not a GPU utilization counter.

Use `npm run bench:tracking` for repeatable synthetic detector and motion checks. The focused scan benchmark isolates the fast path. Live tracking still schedules full scans on edge changes, crowds and uncertain matches, or at the first scan due at least 660 ms after a full scan. Geometry IDs are temporary and can be ambiguous during overlaps. Only one view is rendered.

### Recent face candidates

Read `controller.candidates` on DOM and spatialize controllers for a copy of the most recent local detections. Each item has normalized unmirrored x and y plus size in frame widths. Up to eight boxes expire after 700 ms. Order is temporary and conveys no identity. Select with `controller.selectTarget(box.x, box.y)`. Explicit choices require reselection after expiry, including Auto. Call `reacquire()` to clear the choice.

The handles returned by `enable()`, `depthView()` and `useParallax()` also expose `candidates` and `selectTarget(x, y)`. Read candidates at selection time. Disposed views and detached React refs return an empty list and decline selections. For the Web Component and React viewer ref, use `viewer.tracking.candidates` and `viewer.selectTarget(x, y)`.

For low-delay cameras try `responsive: true` in spatialize or set `motion.responsive = true` on a continuous Motion instance. The default is off.
