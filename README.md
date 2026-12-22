# 3D Anything 0.3.45

[Open live demo](https://googlarz.github.io/3d-anything/) · [Integration examples](INTEGRATIONS.md) · [Download standalone demo](https://github.com/googlarz/3d-anything/releases/download/v0.3.45/3D-Anything.html)

A single-viewer head-coupled perspective prototype. Move sideways to reveal surfaces behind an occluder. Objects on the physical screen plane stay fixed. Both eyes see the same image.

[Tracking changes and calibration](CHANGELOG.md)

## Add depth to a website

Mark the layers you want to move and include this script once.

```html
<div data-depth="90">Foreground</div>
<div data-depth="-30">Background</div>
<script defer data-auto src="https://googlarz.github.io/3d-anything/3d-anything.js"></script>
```

Pointer movement works immediately. For production, self-host the script from a pinned GitHub release. See [integration details](INTEGRATIONS.md#single-script-setup).

## Try it

**Offline web demo** — download `3D-Anything.html` and open it directly in a modern desktop browser with WebGL 2 and local camera support. Use a separate window if an embedded preview blocks permission. Choose **Start camera**, allow video and face the centre briefly. Move sideways about 10 cm. Select **Recenter** after moving your chair. The default **Auto** runs Face lock in a local worker. If a worker cannot run, it switches to Manual target in the same camera session. Centre yourself in the guide. Manual target tracks texture and can follow the background. The native bridge uses Apple Vision. The demo releases the camera when hidden or stopped.

**Motion** — start with **Smooth**. Choose **Steady** for extra damping or **Fast** for quicker response. Leave **Track depth** off for a stable distance. Click a face in the mirrored preview to select a viewer. The tracker matches regions of the image and can switch viewers after a full occlusion. It briefly holds the last pose through missing samples, then eases home. This does not imply continuous detection. Press M for frame rate, frame interval p95, valid sample rate and longest gap in each reporting window. The session totals start at the first valid sample. A miss run counts consecutive unmatched samples once. The separate interval counter increments once when more than 200 ms pass between valid samples, including an ongoing gap. Valid percentage measures received samples, so a stalled camera can still show 100% alongside a long gap. These describe frame delivery and sample availability, not sensor latency or identity.

**Multiple viewers** — focus the preview, press a displayed number (left to right), then Enter. Numbers mark recent positions and can change. Arrows adjust the aim. A deliberate selection in Auto waits for another choice after the lock expires. R recenters a live viewer or restarts a lost search. Shift+R starts a fresh search even while tracking. Changing depth recalibrates without dropping the chosen viewer.

**Hold view** — use H or Settings to freeze the perspective. Capture and tracking continue. Press H again to resume, or Stop camera to end capture. **Extra prediction** is optional for prompt 30–60 Hz input. It can reduce motion lag at the cost of slightly higher error on reversals.

The offline gallery builds its three-dimensional details with Three.js. It batches them into one WebGL draw per scene, retaining the off-axis camera and adaptive resolution. The standalone script SDK does not bundle Three.js.

**Explore** — move the pointer or drag on touchscreens. The web demo opens on Neon Standoff, a masked figure aiming a fictional pistol toward you in a neon city. Explore Event Horizon, Duskmaw, Turbo Sunset, Electric Abyss, Spirit Gates and Crimson Ronin. Duskmaw lunges toward you once when selected. Press 3 to replay. The system reduced-motion setting skips the lunge. The SDK keeps its original scene numbers. Press 7 to view the samurai with a katana pointed toward you, or 8 for your imported model. Use 1–7 or the arrow keys to browse scenes, R to recenter and F for fullscreen. Open `examples/Aurora.glb` to try an imported model. Drag to rotate and scroll to zoom. See [embedding and model support](ELEMENT.md).

**Mac** — open 3D-Anything.command in Finder or run `sh native/window.sh` for the Apple Vision bridge. This needs Xcode Command Line Tools on first run. For a standalone SceneKit app, run `npm ci`, then `sh native/demo.sh` and open 3D-Anything.app. This local build is ad hoc signed.

**Development server** — with Node 22+ run `npm ci`, then `npm start` and open http://127.0.0.1:4173. On Mac, `npm run native` also builds a tracker for this loopback server. See [browser setup](BROWSER.md) for the optional MediaPipe provider. Use the server only for local development.

## Use in a Three.js project

Run `npm run build` then `npm pack`. Install the resulting local tarball in the consuming project. No registry release is required. The host provides its own Three.js PerspectiveCamera with standard WebGL depth. Use a dedicated camera with unit scale. Place the screen centre at the origin and use metres. Positive Z points toward the viewer. Keep the scene near or behind Z=0.

```ts
import { spatialize } from '3d-anything';

const view = spatialize({ camera, width: 0.32, height: 0.18, onError: console.error });
startButton.onclick = () => view.start().catch(console.error);
stopButton.onclick = () => view.stop();
renderer.setAnimationLoop(() => {
  view.update();
  renderer.render(scene, camera);
});
// When unmounting, stop your render loop and call view.dispose().
```

Camera tracking defaults to offline face lock when workers are available. Set `tracking` to `'auto'`, `'face'`, `'manual'` or `'mediapipe'`. Providing custom `assets` selects MediaPipe if tracking is unspecified. The camera accepts `smoothing` values `'fast'`, `'smooth'` (default) or `'steady'`. Set `trackDepth: true` to estimate offline depth. Use `onStatus` for setup hints.

Pass the displayed canvas dimensions in metres. Update the options object's width and height after resize. Run update after any controls or projection changes. An existing camera framing will change. Dispose restores the initial pose and matrices. The SDK takes no ownership of your renderer or its animation loop.

For custom input, omit start() and feed view.push({x,y,span,yaw}, performance.now()) using unmirrored normalized image coordinates, eye distance as a fraction of image width and yaw in radians. Set frameAspect to frame height divided by width. Use push(null) on loss. For directly measured positions use applyThreeCamera or project from 3d-anything/core. Project returns a column-major matrix, with view translation by the negative eye position applied separately.

## Scope and verification

- The demo uses WebGL 2 and generated meshes. Three integration is structurally typed and tested against a camera double.
- The playground and spatialize camera estimate a neutral distance using an assumed 65° horizontal field of view and 63 mm eye separation. Manual target and unconfigured Motion use 60 cm. The demo uses a nominal viewport. It does not measure monitor size, window offset or camera intrinsics. No multi-viewer support.
- Apple Vision processes frames on the Mac. Only numeric samples or null enter the web view. The optional local server sends these over loopback. In offline Face lock mode, a worker runs the face detector and the main thread matches small patches between detections. Neither path records video or requests audio.
- Run `npm test` to compile, regenerate the standalone file and run synthetic tests. On macOS run `sh native/window.sh --build-only`, then `native/.build/tracker --self-test` and `native/.build/window --self-test`.
- Hardware checklist: verify direction on all three axes, a stationary observer, face loss and recovery, camera light after stop, tab hiding, repeated starts, low light and a second observer. Measure actual end-to-end delay with high-speed video. FPS alone cannot establish latency.
- Live performance, browser compatibility, real Three.js scenes and camera permissions still require device verification. The custom element works without React. See [React and Fiber integrations](INTEGRATIONS.md) for the optional bindings.


Run `npm run bench` to compare filters with generated 15–60 Hz measurements and 60 Hz presentation. Lag is the best-fit phase delay on a sinusoid. Roughness is RMS second difference in millimetres. Neither result measures the webcam or GPU. Run `node scripts/soak.mjs 60` after building for a one-minute generated patch test. Run `node scripts/worker-soak.mjs 60` to exercise the actual detector bundle on a Node worker with a procedural face and periodic occlusion. Its miss count includes initial acquisition and returns.

The framework is MIT licensed. The embedded OpenCV cascade has its own terms in [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES).

### Low-frame-rate checks

Run `node scripts/worker-soak.mjs 90 15 dim` after building to exercise the detector at 15 samples per second with a simulated 60 Hz display, periodic occlusions, 48% brightness and seeded grayscale noise. The input is a generated test pattern. The valid count includes initial acquisition and returns in the visible-frame denominator. Use `npm run bench` to measure the filter separately. Its reported phase delay excludes exposure, detection, drawing and display latency.

### Session stability

After building, run `node --expose-gc scripts/session-soak.mjs` to simulate 60 one-minute sessions at 120 Hz display cadence with varying input rates, delivery delays and interruptions. CI checks finite output, motion after gaps, projection restoration and an 8 MiB retained V8 heap growth budget after warmup. Response time starts when synthetic input resumes and ends when the display differs by 5 mm in the direction of the updated target from a parallel simulation with continued signal loss. It measures filter response, excluding face search. This accelerated test excludes webcam, worker, GPU and native allocations. The real-time synthetic tests remain available separately.

### Testing a slow camera against a faster display

After building, run `node scripts/cadence-bench.mjs`. The simulation samples a synthetic lateral trajectory at 4–90 Hz, adds 0.7 mm sinusoidal noise and renders at 60 Hz with either 0 or 100 ms of delivery delay. Each row covers 100 starting phases. RMS and p95 error compare the displayed position with the current target without shifting time to compensate for lag. The last two columns measure frame-to-frame movement, including intended travel. Check both error and peak step because a completely stationary view can score a perfect zero on step size. These results exclude camera optics, detector cost and physical display latency.

Add `--stress` for 216 combinations of capture rate, direction reversal frequency, amplitude and noise. Each runs 20 deterministic trials with ±9.9% capture interval jitter and 35–95 ms delivery delay. These challenging cases include motions too fast to follow accurately at 4–6 Hz. Compare identical configurations across revisions, especially at reversals.
