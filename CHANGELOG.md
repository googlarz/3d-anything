# 3D Anything 0.3.45

- Add Crimson Ronin on key 7. A samurai holds a foreshortened blade in front of layered armor, with a mountain pass and pagodas behind.
- Keep the first six shortcuts and SDK IDs stable, move the imported model shortcut to 8, and keep the seven gallery meshes under 8 MiB.
- Physical camera behavior and hardware frame rates remain unverified.

# 3D Anything 0.3.44

- Build new details in all six gallery scenes with Three.js, including an orbital survey craft, jointed talons, visor optics and curved lighting strips. Batch the geometry into the existing off-axis WebGL renderer.
- Align light halos with the moving viewpoint and preserve highlight color. Keep the gallery self-contained and the script SDK free of Three.js.
- Restore the missing Neon thumbnail on the local server.
- Physical camera behavior and hardware frame rates remain unverified.

# 3D Anything 0.3.43

- Add view-dependent highlights, wet-road and lantern reflections, atmospheric lighting and surface detail across all six web demo scenes.
- Reshape the helmet visor and Duskmaw anatomy, smooth jellyfish highlights and refresh the gallery previews.
- Keep the SDK shader and imported GLB colors unchanged. Physical camera behavior and device frame rates remain unverified.

# 3D Anything 0.3.42

- Keep the viewpoint above the ground in Turbo Sunset and Spirit Gates with a continuous vertical response. Leave tracking, imported models and other scenes unrestricted.
- Replace Dragon Eye with Duskmaw, an original winged predator that dives once on entry and respects reduced motion. Refine all six scenes with baked lighting, materials and depth cues.
- Test low views from -400 to +200 mm and retain the combined 8 MiB mesh limit.
- Physical camera behavior remains unverified.

# 3D Anything 0.3.41

- Redesign Neon Standoff with swept helmet blades, illuminated optics and layered armor. Add Event Horizon, Dragon Eye, Turbo Sunset, Electric Abyss and Spirit Gates in the web demo.
- Refresh the scene picker, preserve SDK scene numbering and enforce an 8 MiB total static gallery mesh budget.
- Physical camera behavior remains unverified.

# 3D Anything 0.3.40

- Open the web demo on Neon Standoff, a procedural cyberpunk scene with a masked figure aiming a fictional pistol at the viewer. Keep all five previous scenes and local GLB imports. Use keys 1–6 for built-in scenes and 7 for an imported model.
- Physical camera behavior remains unverified.

# 3D Anything 0.3.39

- Pick a viewer by click or keyboard in the Web Component and React viewer. Follow live, interrupted and lost states in the preview and status region. Recenter preserves the player and Find again restarts the search.
- Expose fresh candidates and selection on DOM, depth and React parallax handles. Detached views cannot change a shared target.
- Skip identical WebGL draws in the demo and embedded camera view. Keep checking size, render scale, pose, orientation, model changes and context restoration.
- Physical camera behavior remains unverified.

# 3D Anything 0.3.38

- Recover tilted viewers after a gap using the last roll as a local search hint. Require four original corner matches and confirmation on another frame.
- In a synthetic five-frame interruption, second-frame returns rose from 13/19 to 19/19 with no accepted replacements in 19 trials.
- Physical camera behavior remains unverified.

# 3D Anything 0.3.37

- Keep following a solo viewer through head turns and uneven capture intervals. Use recent movement to center local searches and verify uncertain returns against all four original corner templates. Keep the existing crowd and relocation limits.
- Smooth uneven camera delivery with a rolling timing estimate. Clear it on interrupted tracking, large timing changes and reset. Stable feeds retain their existing response.
- Synthetic moving portraits with irregular spacing reduced missed samples from 220 to 66 of 2,828. At 30 Hz and 60 ± 20 ms delivery delay the RMS second difference of displayed position dropped from 0.353 to 0.166 mm. Physical camera behavior remains unverified.

# 3D Anything 0.3.36

- Smooth ordinary solo travel between delayed camera frames. Use the actual delivery time to spread movement across the expected capture interval while keeping the displacement cap.
- Add a 5,880-sample solo regression with lateral turns at two speeds, three capture rates and four detector delays. Check target retention, range, peak step and frame-to-frame changes in velocity.
- Synthetic 15 Hz input with 80 ms delivery delay showed lower roughness with 5 ms more fitted lag. Physical camera behavior remains unverified.

# 3D Anything 0.3.35

- Compare delayed detector results with the selected patch at capture time, so continuous lateral travel does not invalidate a good lock. Discard the saved geometry after a missed match or a new selection.
- Hold the estimated presentation position through brief delivery gaps instead of jumping back when prediction stops.
- Dampen repeated small direction changes independently on each axis. Keep the existing response to sustained movement.
- Tested with synthetic moving portraits, missing frames and stationary noise at 15, 30 and 60 Hz. Physical camera behavior remains unverified.

# 3D Anything 0.3.34

- Number recent detections in the mirrored preview. Focus it and press a number then Enter to select a nearby viewer. Reject stale or ambiguous numbered choices. DOM and spatialize expose short-lived candidate snapshots.
- Preserve explicit Auto selections across occlusion and rotation by requiring reselection after expiry. Resolve precise clicks between close boxes. Recenter or change depth without restarting a healthy lock. Shift+R clears the selection.
- Hold the perspective with H while capture continues. Resume with H or end capture with Stop camera.
- Accelerate stable calibration, search earlier after textured occlusion and offer opt-in Extra prediction for low-delay input.
- Synthetic tests only. Physical camera performance remains unverified.

# 3D Anything 0.3.33

- Keep a tied viewer from falling through to a third face. Discard ambiguous split predictions, reject sudden foreground scale jumps and reserve a slot for the selected track within its existing 1.2 second lifetime.
- Respond to repeated slow frames even when mean frame time is low. Reuse unchanged WebGL viewport and projection state until resize, motion or context restoration. Avoid reuploading the same immutable mesh.
- Cache timing percentiles between samples. Flag long interruptions even in a window with no new samples or high valid coverage.
- Verified with synthetic geometry, timing traces and WebGL fixtures. Physical camera behavior remains unverified.

# 3D Anything 0.3.32

- Withhold both geometric IDs during a symmetric merge and preserve the original tracks for separation. Cap motion prediction at 0.75 face widths and discard stale geometry updates.
- Ignore unusable boxes before crowd detection. Cancel an unread acquisition when a newer ambiguous scan arrives.
- Skip redundant translation writes, preserve unchanged layers across DOM mutations and make refresh inert after disposal.
- Reject stale diagnostic samples. Show completed recoveries and the longest time from the first missed sample to the next valid sample. Initial acquisition and pending misses are excluded.
- Verified with synthetic input and DOM fixtures. Physical camera behavior remains unverified.

# 3D Anything 0.3.31

- Confirm a moving return across two high-confidence frames when the viewer continues in the same direction. Keep the tighter limit for crowds, reversals and sideways changes.
- Allow consecutive slow frames with irregular timing to confirm a pose jump within the existing 375 ms ceiling.
- Compute integral images only over the active search windows. Regression tests alternate regions, scales and full scans.
- Tested with synthetic input. Real camera behavior remains unverified.

# 3D Anything 0.3.30

- Focus detector work around a stable viewer, with periodic full scans, edge change checks and full fallback on uncertainty.
- Associate multiple detections by motion and geometry within the session. A single viewer controls the perspective. Reconnect expired geometry tracks only after visual confirmation.
- Use measured delivery delay to adjust bounded prediction. Balance display quality against sustained frame pressure and camera processing time.
- Press M for live diagnostics. The synthetic tracking benchmark and browser smoke checks now run in CI.
- Add 3d-anything.js for websites. Pointer interaction works without camera access. The host must explicitly request camera start.

Tests use synthetic tracking input. No biometric identity or physical camera accuracy is claimed.

# 3D Anything 0.3.29

- Avoid a second canvas read and detector work when the entire local tracking image has insufficient contrast for a match.
- Discard stale confirmation across a blank frame. Start a fresh scan on the first usable frame once the previous worker job drains.
- Keep capture deadlines, manual selection and crowd protection active. Tests use synthetic frames and do not establish physical camera latency.

# 3D Anything 0.3.28

- Keep manual target selection in Auto and Face lock while waiting for the viewer. An unrelated face outside the chosen region no longer takes over after three seconds. Press R to reset.
- Skip interpolation for pixel-aligned template matching at unit scale. Subpixel and zoomed tracking retain bilinear sampling.
- Tested on synthetic images. Physical camera verification is pending.

# 3D Anything 0.3.27

- Resume the search immediately when texture returns after one blank frame. Displaced matches still need confirmation.
- After even a short interruption in a crowd, check tilted candidates against all four local regions and confirm on a second frame. Require a stronger match for upright returns.
- Add synthetic regression coverage for 120 brief crossings, tilted returns and lateral motion. Physical camera verification remains pending.

# 3D Anything 0.3.26

- Keep a strong, uninterrupted local match when overlapping detector boxes tie near the current viewer. Tied boxes still cannot select a new target.
- Ease the first lateral correction after an interruption from delivery time. Regular slow video retains its existing timing.
- Skip unproductive searches on frames with insufficient contrast across the entire tracking image. Resume matching when texture returns.
- Synthetic checks cover overlapping boxes, delayed delivery and displaced returns. Physical camera verification is pending.

# 3D Anything 0.3.25

- Recover a tilted viewer after an occlusion in a crowd using four local template regions and a second confirmation frame. Keep the existing eight-pixel crowd radius on the 160 by 90 tracking image.
- Start relocation earlier at 3–5 Hz. For moderate single-viewer jumps at normal rates, try a bounded local search before the next full scan.
- Keep existing lock timeouts and explicit selection after ambiguous crowd loss.
- The new synthetic cases cover both motion directions, brightness changes, nearby distractors and slow delivery. They do not measure physical camera latency or establish identity.

# 3D Anything 0.3.24

- Keep local tracking near the original viewer when multiple faces are present, avoiding expensive full-frame searches and distant lookalikes.
- After an unresolved crowd crossing, select your face or press R. Single-viewer automatic recovery remains available.
- Apple Vision waits for a single eligible face after losing a viewer in a crowd.
- Synthetic tracking tests cover remote lookalikes and prolonged occlusion. Physical camera verification is pending.

# 3D Anything 0.3.23

- Protect the selected viewer when someone steps in front of them, even if the detector sees only one face. Crossing recovery lasts up to 1.9 seconds from the last match. This uses visual continuity and cannot guarantee identity.
- Improve slow camera motion, calibration at 3–4 Hz and recovery after a displaced return at 5 Hz. Detect repeated video stalls.
- Select a viewer with the keyboard in the mirrored preview or with selectTarget on a shared controller. Clear invalid selections on rotation.
- Stop pending and active SDK capture on pagehide. Restart requires an explicit start.
- Improve React root changes and shared controller cleanup.

Tracking checks use synthetic input. Physical camera behavior remains unverified.

# 3D Anything 0.3.22

This cumulative release includes the following milestones.

- 0.3.16 handles regular 4 Hz video and jitter without treating each slow frame as a stall.
- 0.3.17 limits crossing grace to 1.9 seconds since the last live match. Repeated bystanders cannot renew it.
- 0.3.18 retries immediately when a detector snapshot fails live validation. An explicit selection survives the retry.
- 0.3.19 adjusts lateral response and velocity smoothing at high frame rates. In the seeded 60 Hz simulation, lag fell from 48 to 44 ms at 0.6 Hz and from 42 to 38 ms at 1.1 Hz. Fast-motion RMS second difference increased slightly from 0.826 to 0.837 mm. These are filter measurements, not physical camera latency.
- 0.3.20 avoids a separate CPU output image and defers the float map until a non-neutral CPU warp is needed.
- 0.3.21 adds spatialize().selectTarget(x, y) for local face tracking. See INTEGRATIONS.md for coordinate mapping.
- 0.3.22 checks SDK motion against the reference filter in a simulated hour at 4, 15, 30, 60 and 120 Hz with delivery delays up to 150 ms.

The standalone HTML and package archives are available as GitHub release assets. No camera footage is included.

# 3D Anything 0.3.15

Cumulative GitHub release. The intermediate milestones below are included in this download.

- 0.3.12 keeps explicit Player Lock selections until live validation and allows confirmation of large movements at 4 Hz.
- 0.3.13 uses source proportions for face selection, matching and vertical seed placement. Rotation discards stale geometry.
- 0.3.14 adapts prediction decay to measured delivery delay. External trackers can pass an optional arrival timestamp.
- 0.3.15 runs a simulated hour of motion, interrupted input, projection restoration and heap checks in CI. These tests do not measure physical camera latency.

# 3D Anything 0.3.11

- Isolate SDK status callback exceptions and report them via onError without disabling face tracking. Release the raw detector worker if its initial notification fails.
- Mark unavailable timing percentiles as nullable in TypeScript. Expose capture-to-callback delay on the viewer and in the standalone diagnostics panel.

# 3D Anything 0.3.10

- Preserve camera ownership during synchronous stop/restart callbacks. SDK, DOM and Web Component callers now receive AbortError when a pending start is cancelled.
- Restore the latest host projection after a resize. Set enabled={false} on HeadTracking to yield the camera during cutscenes.
- Reject sparse calibration windows during motion and report capture-to-callback delay separately from processing time.
- Includes the tracking, target lock, motion and depth renderer updates since the previous release.

# 3D Anything 0.3.9

This cumulative release covers the tracking roadmap since 0.3.0. The numbers below identify milestones included together in 0.3.9.

| Milestone | Behaviour |
| --- | --- |
| 0.3.1 | Damping for stationary noise and single-sample jump rejection. |
| 0.3.2 | Estimate frame period from recent measurements and adapt prediction for slow cameras. |
| 0.3.3 | Apply bounded gain to dim, sufficiently textured frames after spatial denoising. |
| 0.3.4 | Retry tilted faces at ±22.5° and ±45° on alternating misses. Compensate for yaw when a landmark provider reports it. |
| 0.3.5 | Hold through short gaps, keep a continuous patch match, confirm jumps and recover a stalled detector once. |
| 0.3.6 | Estimate the neutral eye distance on calibration and recenter. |
| 0.3.7 | Use velocity and limited acceleration compensation, stop prediction by 120 ms and cap displacement per axis at 28.5 mm. |
| 0.3.8 | Space out costly worker scans while keeping the patch tracker at camera cadence. Adapt drawing resolution using frame time. |
| 0.3.9 | Auto prefers local face detection and can switch to a centre patch without opening another stream. Native bridge windows use Vision. MediaPipe requires an explicit selection or custom assets. |

## Calibration

In the playground press M for the active mode and estimated neutral distance. Recenter while facing forward. With Track depth off, the view retains the calibrated distance. A single RGB camera cannot determine absolute scale independently. The face detector approximates eye separation from box width, which is less accurate than landmarks. Strong rotations, full occlusion, multiple viewers and changing camera crops can still cause errors.

For the Three.js controller, set these options to match the video crop and viewer. The numbers are illustrative.

```ts
const view = spatialize({
  camera, width: 0.32, height: 0.18,
  tracking: 'auto',
  calibration: {horizontalFovDeg: 65, eyeSeparationMm: 63},
  trackDepth: true,
  onStatus: console.log
});
```

Read `view.estimatedDistance` in metres after calibration. It is null before calibration or in manual mode. Use `calibration: false` for the previous 60 cm reference. The estimate is bounded to 32–110 cm. With fixed depth the reference remains stable through box-size noise. For low-level input, pass calibration as the third Motion constructor parameter.

## Validation

Run `npm test`, `npm run bench` and `node scripts/worker-soak.mjs 90 15 dim`. These tests use synthetic motion and images. Check actual device frame rate, sensor-to-display latency and tracking coverage separately. No 60 FPS, 50 ms or 99% hardware guarantee is implied.
