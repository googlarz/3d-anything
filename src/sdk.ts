import {TrackingController,deliver} from './tracking.js';
import {cameraOwner} from './ownership.js';
import {Motion,DisplayMotion,type Calibration,type Sample} from './motion.js';
import {startBrowser,type BrowserAssets} from './browser.js';

type Camera=Parameters<typeof cameraOwner>[0];

export interface SpatialOptions {
  camera: Camera;
  /** Physical viewport in metres, centred at the origin. */
  width:number;
  height:number;
  assets?:BrowserAssets;
  calibration?:Calibration|false;
  targetPolicy?:'sticky'|'locked';
  tracking?:'auto'|'face'|'manual'|'mediapipe';
  /** Enable approximate distance from face size for offline tracking. */
  trackDepth?:boolean;
  responsive?:boolean;
  smoothing?:'fast'|'smooth'|'steady';
  onStatus?:(message:string)=>void;
  frameAspect?:number;
  onError?:(error:Error)=>void;
}

/** One controller per camera. Call update immediately before the host renders. */
export function spatialize(options:SpatialOptions){
  const {camera}=options;
  let motion=new Motion(options.frameAspect,true,options.calibration||undefined);
  let display=new DisplayMotion();
  const smooth={fast:.65,smooth:1.15,steady:1.55};
  const owner=cameraOwner(camera);
  let stream:AbortController|undefined,disposed=false;
  function check(){if(disposed)throw Error('Controller disposed')}
  let controls:Parameters<typeof startBrowser>[4];
  let starting:Promise<void>|undefined;
  function stop(){starting=undefined;
    const previous=stream;
    stream=undefined;
    controls=undefined;
    display=new DisplayMotion();
    motion=new Motion(options.frameAspect,true,options.calibration||undefined);
    previous?.abort();
  }
  const tracking=new TrackingController();
  return {
    get candidates(){return tracking.candidates},
    get status(){return tracking.status},
    get trackingMode(){return tracking.trackingMode},
    get lastSeenMs(){return tracking.lastSeenMs},
    get captureToCallbackP95Ms(){return tracking.captureToCallbackP95Ms},
    get processingP95Ms(){return tracking.processingP95Ms},
    get confidence(){return tracking.confidence},
    onTrackingChange:tracking.onTrackingChange,
    reacquire(){check();motion.reset();tracking.reacquire()},
    /** Select a region in unmirrored source coordinates without reopening capture. */
    selectTarget(x:number,y:number){
      check();
      if(!Number.isFinite(x)||!Number.isFinite(y)||x<0||x>1||y<0||y>1)
        throw RangeError('Expected normalized video coordinates');
      if(!controls?.choose||tracking.trackingMode!=='face')return false;
      motion.reset();
      display.reset();
      controls.choose(x,y);
      return true;
    },
    get ready(){return motion.ready},
    get estimatedDistance(){return motion.estimatedDistance},
    async start(){
      check();
      if(starting)return starting;
      if(document.hidden)throw Error('Start the camera in a visible tab');
      const session=stream=new AbortController();
      let resolve!:()=>void,reject!:(error:unknown)=>void;
      const pending=starting=new Promise<void>((ok,fail)=>{resolve=ok;reject=fail});
      async function open(){
        try{
          document.addEventListener?.('visibilitychange',()=>{
            if(document.hidden&&stream===session)stop();
          },{signal:session.signal});
          const page=document.defaultView;
          page?.addEventListener('pagehide',stop);
          session.signal.addEventListener('abort',()=>page?.removeEventListener('pagehide',stop),{once:true});
          const video=document.createElement('video');
          const mode=options.tracking??(options.assets?'mediapipe':'auto');
          if(options.targetPolicy==='locked'&&mode!=='face'&&mode!=='auto')
            throw Error('Locked targets require local face tracking');
          let manual=mode==='manual';
          const setup=()=>new Motion(options.frameAspect??(video.videoHeight/video.videoWidth||9/16),true,
            manual||options.calibration===false?undefined:{fixedDepth:mode!=='mediapipe'&&!options.trackDepth,...options.calibration});
          motion=setup();
          await startBrowser((sample,time)=>{
            const fixedDepth=(manual||options.calibration===false)&&mode!=='mediapipe'&&!options.trackDepth;
            motion.push(sample && fixedDepth?{...sample,span:.115}:sample,time,performance.now());
          },err=>{
            if(stream===session){stop();options.onError?.(err)}
          },session.signal,options.assets,controls={
            video,tracking,targetPolicy:options.targetPolicy,onAspect:()=>{motion=setup()},local:mode!=='mediapipe',faceLock:mode==='face'||mode==='auto',automatic:mode==='auto',
            onFallback:()=>{manual=true;motion=setup()},
            notify:message=>{if(options.onStatus)deliver(options.onStatus,message,options.onError)}
          });
          if(session.signal.aborted)throw new DOMException("Camera start cancelled","AbortError");
        }catch(e){if(stream===session)stop();throw e}
      }
      open().then(resolve,reject);
      return pending;
    },
    push(sample:Sample|null,now=performance.now(),arrival=now){check();motion.push(sample,now,arrival)},
    update(now=performance.now()){
      check();
      motion.responsive=!!options.responsive;
      const goal=motion.read(now);
      const eye=stream?display.step(goal,now,smooth[options.smoothing??'smooth']):goal;
      owner.apply(eye,options.width,options.height);
      return eye;
    },
    recenter(){check();motion.reset()},
    recalibrate(){check();motion.reset()},
    stop,
    dispose(){
      if(disposed)return;
      disposed=true;tracking.dispose();
      stop();
      owner.restore();
    }
  };
}
