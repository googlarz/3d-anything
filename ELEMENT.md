# Embed 3D Anything

Build the repository with `npm ci` and `npm run build`. Serve the generated `dist/` directory alongside your HTML on localhost or HTTPS. Keep its file structure intact. This example needs a WebGL 2 browser and no frontend framework.

```html
<three-d-anything id="viewer" scene="1" style="height: min(60vh, 480px)"></three-d-anything>
<button type="button" id="next">Next scene</button>
<script type="module">
  import { defineThreeDAnything } from './dist/element.js';
  defineThreeDAnything();

  const viewer = document.querySelector('#viewer');
  document.querySelector('#next').onclick = () => {
    viewer.scene = (viewer.scene + 1) % 5;
  };
</script>
```

Registration is explicit and idempotent. Imports are safe during server rendering. Call `defineThreeDAnything()` on the client to upgrade existing and future elements. Each viewer owns a canvas, a WebGL context and its own controls. It fills its container horizontally and defaults to 400 CSS pixels high with a minimum height of 220 pixels.

For a single script, copy the built `dist/3d-anything.min.js` file next to your HTML. It registers the component automatically.

```html
<script defer src="./3d-anything.min.js"></script>
<three-d-anything scene="3"></three-d-anything>
```

## Interaction

Drag inside the scene or focus it and use the arrow keys. Press Home to recenter. A static scene redraws on input and resize, with no continuous idle render loop.

Select **Start camera** to request video access. Center your face in the preview guide, hold still for about two seconds, then move gently sideways. Choose **Recenter** after repositioning. The offline detector finds a face and tracks patches between detections. Without Worker support, a manual centre patch takes over and can latch onto the background. Depth stays fixed. The component requests no microphone, uploads no images and downloads no tracking model.

Click a face in the mirrored preview to choose a player. With the preview focused, press 1–8 for recent detections from left to right or Enter for the center. A solid guide follows a live match. A dashed guide indicates a pending or interrupted match. **Recenter** keeps the player. **Find again** clears the choice without a new permission request.

For an embedded page, the host must permit camera use, including the iframe's `allow="camera"` policy where applicable. Denying access leaves drag and keyboard controls available.

## Programmatic control

| Member | Behavior |
| --- | --- |
| `scene` | Numeric attribute and property. Built-in scenes use 0 through 4. Missing or invalid values display scene 0. |
| `startCamera()` | Call from a user gesture on a connected viewer. Returns a promise. Handle startup rejection. Repeated calls reuse the current request. |
| `cameraActive` | True while a video stream is attached. Calibration may still be in progress. |
| `stopCamera()` | Cancels tracking, releases the stream and returns to a centered manual view. Safe to repeat. |
| `recenter()` | Resets the view and neutral calibration while keeping the target. |
| `reacquire()` | Rebuilds the local tracker and recalibrates without reopening the camera. The Find again button performs this full reset. |
| `selectTarget(x, y)` | Select a normalized, unmirrored location. Returns false outside local face mode. |
| `tracking` | Recent boxes in `tracking.candidates`, read-only capture diagnostics and onTrackingChange subscription. See [Integrations](INTEGRATIONS.md). |
| `setModel(data)` | Overrides the built-in scene with interleaved triangles. Use `setModel(null)` to return to the selected scene. |

Stopping a pending request rejects its promise with `AbortError` and can leave the browser permission prompt visible. A late stream is released immediately. Hiding the tab, leaving the page, losing the graphics context or removing the element stops capture. Returning to the page or reattaching the viewer never restarts capture automatically. For a CSS-only hide, call `stopCamera()` yourself.

## Display a local GLB

Add `<input type="file" id="model" accept=".glb">` and the following code inside the same module as the first example. The selected file stays on the device. This uses the repository's static GLB reader and its format limits.

```js
import { readGLB, MAX_GLB_BYTES } from './dist/glb.js';

document.querySelector('#model').onchange = async event => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    if (file.size > MAX_GLB_BYTES) throw Error('This GLB exceeds the size limit.');
    viewer.setModel(readGLB(await file.arrayBuffer()).data);
  } catch (error) {
    console.error('Could not open this model', error);
  }
};
```

For generated geometry, pass a nonempty `Float32Array` with 18 floats per triangle. Each vertex consists of XYZ in metres followed by RGB in the range 0 to 1. The screen lies at Z = 0 with +Y up and +Z toward the viewer. Keep the array unchanged while the viewer holds it for graphics context recovery. Calling `viewer.setModel(null)` releases this reference.
