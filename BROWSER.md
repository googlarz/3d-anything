# Browser camera provider

For the offline path, use the demo, the custom element or `spatialize({camera,width,height,tracking:"face"})`. Build with `npm run build` so the offline worker is embedded in the distribution.

## Low-level MediaPipe adapter

Call `startBrowser(onSample, onError, signal)` after an explicit user action on localhost or HTTPS. Catch startup rejections (including permission denial). The returned promise resolves after playback begins or startup is cancelled. Abort the signal to release the stream and model. A pending browser permission prompt may remain visible until answered. Runtime failures stop capture and call `onError`.

The default setup fetches MediaPipe Tasks Vision 0.10.14 from jsDelivr and Face Landmarker float16 revision 1 from Google Storage. The adapter processes frames locally. For offline use, serve the same package's ESM bundle, full wasm directory and model file yourself and pass the fourth argument below. Use trusted sources because the module executes in your page.

```ts
await startBrowser(onSample, onError, controller.signal, {
  moduleUrl: '/vision/vision_bundle.mjs',
  wasmRoot: '/vision/wasm',
  modelUrl: '/vision/face_landmarker.task',
});
```

One viewer, unmirrored input. Lost detection yields null. The position is based on eye corners and yaw is an approximation from relative landmark depth. Capture requests 640 × 360 at 30 fps. Actual dimensions may differ, affecting vertical motion calibration. Inference is synchronous on the main thread. The adapter skips intermediate frames instead of accumulating work. Test responsiveness on each target device.

## 0.1.1 camera troubleshooting

The web playground defaults to Local motion. This uses a small image patch centred on the guide, not face detection. Keep your face centred for two seconds and use Recenter after a large movement. No external files are needed. MediaPipe is still available in the selector. Both modes request camera permission before any model download and display a mirrored preview. The SDK default remains MediaPipe.

On macOS, Web-Camera.command serves just the generated HTML on loopback using Python 3, then opens the system browser. Close the tab and stop the process with Ctrl+C. For embedded previews where the host forbids camera use, open in a standalone browser instead.

### Keyboard face selection

With the preview visible in Auto (face mode), Face lock or Player lock, Tab to the preview. Move the white ring with the arrow keys (5% per step, or 1% with Shift). Press Enter or Space to select the face. The ring follows the mirrored image. Arrow keys elsewhere still change scenes. Press R to restart the search.
