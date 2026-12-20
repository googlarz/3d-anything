# Local macOS camera provider

From the repository root on macOS with Xcode Command Line Tools installed, run

```sh
sh native/build.sh
native/.build/tracker --self-test
```

The self-test checks landmark geometry without opening the camera. For a live test, run `native/.build/tracker`, approve camera access when prompted, and press Ctrl-C to finish. An embedding process should terminate the child with SIGTERM on disconnect, stop or exit. If permission is blocked, check System Settings → Privacy & Security → Camera for the launching app, such as Terminal. Use an upright, front-facing webcam above the display. This helper selects the default system video device.

Each stdout line contains a JSON measurement, for example `{"x":0.45,"y":0.43,"span":0.11,"yaw":0.02}`, or `null` when the frame has no unique usable face. The midpoint between the eye contours is normalized to the unmirrored frame, with x increasing rightwards and y downwards from its top left. Eye separation is measured in frame widths. Vision yaw is in radians, defaulting to zero when unavailable. The receiver timestamps each sample and should treat stale readings as lost. No identity matching is performed.

The helper uses AVFoundation and Vision locally, requests video only, discards late frames, and writes no images to disk or network. Diagnostics go to stderr. Keep measurements local and avoid logging them.

## Local macOS window

Run `sh native/window.sh` from the repository root to compile and open the local `3D-Anything.html`. The bridge only accepts `start` and `stop` from the main frame of that page. It runs the tracker as a child process on start and terminates it on stop or normal window close. The HTML should be built from trusted local project sources.

Use `sh native/window.sh --build-only` followed by `native/.build/window --self-test` to validate the bridge parser without opening a window or camera.
