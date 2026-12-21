import type {TrackingController} from './tracking.js';
import {cameraReader,type TargetPolicy} from './fusion.js';
import {localReader} from './local.js';
import { maxCaptureInterval,type Sample } from './motion.js';

export interface BrowserAssets {
  moduleUrl: string;
  wasmRoot: string;
  modelUrl: string;
}

const base = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
const defaults: BrowserAssets = {
  moduleUrl: base + '/vision_bundle.mjs',
  wasmRoot: base + '/wasm',
  modelUrl: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
};

interface Point { x: number; y: number; z: number }
interface Tracker {
  detectForVideo(video: HTMLVideoElement, timeMs: number): { faceLandmarks: Point[][] };
  close(): void;
}
interface Vision {
  FilesetResolver: { forVisionTasks(root: string): Promise<unknown> };
  FaceLandmarker: {
    createFromOptions(files: unknown, options: {
      baseOptions: { modelAssetPath: string };
      runningMode: 'VIDEO';
      numFaces: number;
    }): Promise<Tracker>;
  };
}

// Eye corners are less sensitive to gaze direction than iris positions.
function measure(face: Point[] | undefined, width: number, height: number): Sample | null {
  const a = face?.[33], b = face?.[133], c = face?.[362], d = face?.[263];
  if (!a || !b || !c || !d || width <= 0 || height <= 0) return null;
  const x = (a.x + b.x + c.x + d.x) / 4;
  const y = (a.y + b.y + c.y + d.y) / 4;
  const dx = (c.x + d.x - a.x - b.x) / 2;
  const dy = (c.y + d.y - a.y - b.y) / 2 * height / width;
  const dz = (c.z + d.z - a.z - b.z) / 2;
  const span = Math.hypot(dx, dy);
  const yaw = Math.atan2(dz, span);
  if (![x, y, span, yaw].every(Number.isFinite) || span <= 0) return null;
  return { x, y, span, yaw };
}

/** Resolves once streaming starts. Startup errors reject, runtime failures call onError. */
export async function startBrowser(
  onSample: (s: Sample | null, frameTimeMs:number) => void,
  onError: (e: Error) => void,
  signal: AbortSignal,
  assets: BrowserAssets = defaults,
  ui?: {targetPolicy?:TargetPolicy; tracking?:TrackingController; onAspect?:(ratio:number)=>void; video: HTMLVideoElement; local:boolean; faceLock?:boolean; automatic?:boolean; onFallback?:()=>void; notify:(message:string)=>void; reset?:()=>void; choose?:(x:number,y:number)=>void},
): Promise<void> {
  if (signal.aborted) return;
  const policy=(document as Document & {permissionsPolicy?:{allowsFeature:(name:string)=>boolean};featurePolicy?:{allowsFeature:(name:string)=>boolean}});
  if((policy.permissionsPolicy ?? policy.featurePolicy)?.allowsFeature('camera')===false)
    throw Error('This preview blocks camera access. Open the downloaded file in a separate browser window.');
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Webcam access requires a supported browser on localhost or HTTPS.');
  }
  const video = ui?.video ?? document.createElement('video');
  let selected=false;
  let face:ReturnType<typeof cameraReader>|undefined;
  let local: ReturnType<typeof localReader> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let promptHint: ReturnType<typeof setTimeout> | undefined;
  let warmup = 0;
  let startedAt=0,lastFrame=0,frameTime=0,previousFrame=-Infinity;
  let loading = false;
  const state=ui?.tracking;
  let aspect=0;
  let restarting=false;
  let freshness:ReturnType<typeof setTimeout>|undefined;
  let silenceDeadline=0,freshnessDue=0;
  function scheduleFreshness(deadline:number){
    // A resumed stream may go quiet again before the old loss timer fires.
    // Keep an earlier wakeup to avoid replacing a timer on every frame.
    if(freshness!==undefined&&freshnessDue<=deadline)return;
    clearTimeout(freshness);
    freshnessDue=deadline;
    freshness=setTimeout(checkFreshness,Math.max(1,Math.ceil(deadline-performance.now())));
  }
  function checkFreshness(){
    freshness=undefined;
    if(stopped||!state||state.lastSeenMs===null)return;
    const now=performance.now(),loss=state.lastSeenMs+701;
    // A live crossing can outlast the pose hold. Keep the ambiguity hint
    // without extending lastSeenMs or masking a stalled video source.
    const crossing=face?.crossingDeadline;
    if(crossing!==undefined && now<=crossing && now<silenceDeadline){
      scheduleFreshness(Math.min(silenceDeadline,crossing+1));
      return;
    }
    // A delivered frame with no match cannot extend the last valid pose.
    if(now>=silenceDeadline||now>=loss)state.frame(false,now);
    if(!stopped&&state.lastSeenMs!==null&&now<loss){
      const next=now<silenceDeadline?Math.min(silenceDeadline,loss):loss;
      scheduleFreshness(next);
    }
  }
  function geometry(){
    if(stopped||!video.videoWidth||!video.videoHeight)return;
    const next=video.videoHeight/video.videoWidth;
    if(next===aspect)return;
    const changed=aspect!==0;
    aspect=next;
    const reconfigure=changed&&running&&ui?.local;
    const locked=reconfigure&&(selected||ui?.targetPolicy==='locked')&&face;
    // A host may select a player synchronously inside onAspect.
    if(locked){
      locked.invalidate(next);
      clearTimeout(freshness);
      freshness=undefined;
      // An invalidated selection cannot search until the host chooses or resets.
      state?.begin('face',restart,locked.hint==='lost'?'lost':'searching');
      if(stopped)return;
    }
    ui?.onAspect?.(next);
    if(reconfigure&&!locked)restart();
  }
  function emit(sample:Sample|null){
    if(stopped)return;
    onSample(sample,frameTime);
    if(!stopped&&state){
      state.frame(!!sample,frameTime,face?.quality,face?.hint);
      if(sample&&!stopped&&state.lastSeenMs!==null)scheduleFreshness(Math.min(silenceDeadline,state.lastSeenMs+701));
    }
  }
  function restart(){
    if(stopped||restarting||!running)return;
    selected=false;
    restarting=true;
    try{enableLocal()}catch(error){fail(error)}finally{restarting=false}
  }
  function fallback(error:unknown){
    if(stopped)return;
    if(selected||!ui?.automatic||ui.targetPolicy==='locked')return fail(error);
    ui.faceLock=false;
    ui.choose=undefined;
    ui.onFallback?.();
    try{enableLocal()}catch(reason){fail(reason)}
  }
  function enableLocal() {
    if (stopped) return;
    face?.close();
    face=undefined;
    local=undefined;
    clearTimeout(freshness);
    freshness=undefined;
    if(ui?.faceLock){
      try{face=cameraReader(emit,ui.notify,fallback,ui.targetPolicy,aspect||9/16,(boxes,time)=>state?.recordScan(boxes,time))}
      catch(error){fallback(error);return}
      if(stopped){face.close();return}
      ui.choose=(x,y)=>{
        if(stopped||!face)return;
        selected=true;
        face.choose(x,y);
        clearTimeout(freshness);
        freshness=undefined;
        state?.begin('face',restart);
      };
      // Hosts may select a region synchronously on the first search event.
      state?.begin('face',restart);
      return;
    }
    state?.begin('manual',restart);
    if(stopped)return;
    local = localReader();
    warmup = performance.now() + 1200;
    ui?.notify('Manual target · Center your face inside the guide and hold still. Recenter to retry.');
  }
  video.muted = true;
  video.playsInline = true;
  let tracker: Tracker | undefined;
  let stream: MediaStream | undefined;
  const perFrame = typeof video.requestVideoFrameCallback === 'function';
  let frame: number | undefined;
  let lastTime = -1;
  let stopped = false;
  let running = false;

  // Browser permission prompts, play() and model creation cannot all be
  // cancelled. Settle the caller independently and release late resources.
  let ready!: () => void;
  let rejectStartup!: (error: Error) => void;
  const startup = new Promise<void>((resolve, reject) => {
    ready = resolve;
    rejectStartup = reject;
  });

  function stop() {
    if (stopped) return;
    stopped = true;
    clearTimeout(freshness);
    video.removeEventListener?.('resize',geometry);
    face?.close();
    face=undefined;
    clearTimeout(timer);
    clearTimeout(promptHint);
    if (ui?.reset === restart){ ui.reset = undefined; ui.choose=undefined; }
    signal.removeEventListener('abort', abort);
    if (frame !== undefined) {
      if (perFrame) video.cancelVideoFrameCallback(frame);
      else cancelAnimationFrame(frame);
    }
    for (const track of stream?.getTracks() ?? []) {
      track.removeEventListener('ended', disconnected);
      track.stop();
    }
    // A restart can reuse the same preview element.
    if (stream && video.srcObject === stream) {
      video.pause();
      video.srcObject = null;
    }
    stream = undefined;
    tracker?.close();
    tracker = undefined;
    state?.begin('off');
  }

  function abort() {
    stop();
    ready();
  }

  function fail(error: unknown) {
    if (stopped) return;
    stop();
    const reason = error instanceof Error ? error : new Error(String(error));
    if (running) onError(reason);
    else rejectStartup(reason);
  }

  function disconnected() {
    fail(new Error('Webcam disconnected or permission revoked.'));
  }

  function schedule() {
    if (stopped) return;
    frame = perFrame ? video.requestVideoFrameCallback(tick) : requestAnimationFrame(tick);
  }

  function checkFrames(){
    if(stopped)return;
    const age=performance.now()-Math.max(previousFrame,startedAt);
    if(age>=5000)return fail(Error('The camera stopped delivering video. Close other camera apps and try again.'));
    timer=setTimeout(checkFrames,Math.max(1,Math.ceil(5000-age)));
  }
  function tick(_now:number,metadata?:VideoFrameCallbackMetadata) {
    frame = undefined;
    if (stopped) return;
    try {
      if (video.readyState >= 2 && (perFrame || video.currentTime !== lastTime)) {
        geometry();
        if(stopped)return;
        lastFrame=performance.now();
        // Source timestamps use the DOM high resolution clock when supplied.
        const capture=metadata?.captureTime;
        if(capture!==undefined&&capture>=0&&capture<=lastFrame)state?.recordCaptureDelay(lastFrame-capture);
        frameTime=capture!==undefined&&capture>=0&&capture<=lastFrame?capture:lastFrame;
        if(lastFrame-frameTime>220||frameTime<=previousFrame){
          schedule();
          return;
        }
        // Avoid reporting recovery between regular slow frames. A stall
        // cannot extend the next timeout or change the 701 ms loss deadline.
        const interval=frameTime-previousFrame;
        // Delivery silence starts at the accepted callback. Keep the hard
        // loss deadline anchored to capture, even for delayed streams.
        silenceDeadline=lastFrame+(interval<=maxCaptureInterval?Math.max(180,interval*1.25):180);
        previousFrame=frameTime;
        lastTime = video.currentTime;
        if(tracker){
          const result = tracker.detectForVideo(video, performance.now());
          emit(measure(result.faceLandmarks[0], video.videoWidth, video.videoHeight));
        }else if(face)face.tick(video,frameTime);
        else if(local && performance.now()>=warmup)emit(local(video));
        if(!stopped)state?.recordFrame(performance.now()-lastFrame);
      }
      // Schedule only after detection, skipping frames missed during inference.
      schedule();
    } catch (error) {
      fail(error);
    }
  }

  async function initialize() {
    ui?.notify('Waiting for camera permission…');
    if (stopped) return;
    promptHint = setTimeout(() => ui?.notify(
      'No prompt? Open in a separate browser window and check site camera permissions.'
    ), 7000);
    timer = setTimeout(() => fail(Error('Camera permission timed out. Check site permissions and retry.')), 60000);
    const granted = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: 'user', width: { ideal: 640 }, height: { ideal: 360 },
        aspectRatio: { ideal: 16 / 9 }, frameRate: { ideal: 30 },
      },
    });
    if (stopped) {
      for (const track of granted.getTracks()) track.stop();
      return;
    }
    stream = granted;
    clearTimeout(promptHint);
    clearTimeout(timer);
    const tracks = stream.getTracks();
    if (!tracks.length || tracks.some(track => track.readyState === 'ended')) return disconnected();
    for (const track of tracks) track.addEventListener('ended', disconnected);
    video.addEventListener?.('resize',geometry);
    video.srcObject = stream;
    timer = setTimeout(() => fail(Error('Camera playback timed out. Close other camera apps and retry.')), 12000);
    await video.play();
    if (stopped) return;
    clearTimeout(timer);
    geometry();
    if (stopped) return;
    if (ui?.local) {
      ui.reset = restart;
      enableLocal();
    } else {
      state?.begin('mediapipe');
      ui?.notify('Camera on. Loading MediaPipe…');
      if (stopped) return;
      loading = true;
      timer = setTimeout(() => fail(Error('Model download timed out. Choose Face lock or Manual target.')), 18000);
      const url = new URL(assets.moduleUrl, document.baseURI).href;
      const vision: Vision = await import(/* @vite-ignore */ url);
      if (stopped) return;
      const files = await vision.FilesetResolver.forVisionTasks(assets.wasmRoot);
      if (stopped) return;
      const created = await vision.FaceLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: assets.modelUrl },
        runningMode: 'VIDEO',
        numFaces: 1,
      });
      if (stopped) return created.close();
      tracker = created;
      clearTimeout(timer);
      loading = false;
      ui?.notify('Camera on. Hold still for calibration.');
    }
    if (stopped) return;
    schedule();
    running = true;
    startedAt=performance.now();
    timer=setTimeout(checkFrames,5000);
    ready();
  }

  signal.addEventListener('abort', abort, { once: true });
  initialize().catch(error => {
    if (stopped) return;
    if (loading) return fail(Error('Camera opened, but MediaPipe failed to load. Choose Face lock or Manual target.'));
    const name = error instanceof Error ? error.name : '';
    if (name === 'NotAllowedError') return fail(Error('Camera blocked. Open outside the preview and allow camera access in the browser and macOS Privacy & Security.'));
    if (name === 'NotFoundError') return fail(Error('No camera detected. Connect a camera and retry.'));
    if (name === 'NotReadableError') return fail(Error('Camera busy or unavailable. Close other camera apps and retry.'));
    fail(error);
  });
  return startup;
}
