import {TrackingController} from './tracking.js';
import {applyThreeCamera, type ThreeCamera} from './core.js';
import {Motion,DisplayMotion,type Calibration,type Sample} from './motion.js';
import {startBrowser,type BrowserAssets} from './browser.js';

interface Camera extends ThreeCamera {
  position: ThreeCamera['position'] & {x:number;y:number;z:number};
  quaternion: ThreeCamera['quaternion'] & {x:number;y:number;z:number;w:number;set(x:number,y:number,z:number,w:number):void};
  projectionMatrix: ThreeCamera['projectionMatrix'] & {elements:ArrayLike<number>};
  projectionMatrixInverse: ThreeCamera['projectionMatrixInverse'] & {elements:ArrayLike<number>};
}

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
  const p={...camera.position}, q=camera.quaternion;
  const rotation=[q.x,q.y,q.z,q.w] as const;
  const matrix=Float32Array.from(camera.projectionMatrix.elements);
  const inverse=Float32Array.from(camera.projectionMatrixInverse.elements);
  let stream:AbortController|undefined,disposed=false;
  function check(){if(disposed)throw Error('Controller disposed')}
  let starting:Promise<void>|undefined;
  function stop(){starting=undefined;
    stream?.abort();
    stream=undefined;
    display=new DisplayMotion();
    motion=new Motion(options.frameAspect,true,options.calibration||undefined);
  }
  const tracking=new TrackingController();
  return {
    get status(){return tracking.status},
    get trackingMode(){return tracking.trackingMode},
    get lastSeenMs(){return tracking.lastSeenMs},
    get processingP95Ms(){return tracking.processingP95Ms},
    get confidence(){return tracking.confidence},
    onTrackingChange:tracking.onTrackingChange,
    reacquire(){check();motion.reset();tracking.reacquire()},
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
            motion.push(sample && fixedDepth?{...sample,span:.115}:sample,time);
          },err=>{
            if(stream===session){stop();options.onError?.(err)}
          },session.signal,options.assets,{
            video,tracking,targetPolicy:options.targetPolicy,onAspect:()=>{motion=setup()},local:mode!=='mediapipe',faceLock:mode==='face'||mode==='auto',automatic:mode==='auto',
            onFallback:()=>{manual=true;motion=setup()},
            notify:message=>options.onStatus?.(message)
          });
        }catch(e){if(stream===session)stop();throw e}
      }
      open().then(resolve,reject);
      return pending;
    },
    push(sample:Sample|null,now=performance.now()){check();motion.push(sample,now)},
    update(now=performance.now()){
      check();
      const goal=motion.read(now);
      const eye=stream?display.step(goal,now,smooth[options.smoothing??'smooth']):goal;
      applyThreeCamera(camera,eye,options.width,options.height);
      return eye;
    },
    recenter(){check();motion.reset()},
    recalibrate(){check();motion.reset()},
    stop,
    dispose(){
      if(disposed)return;
      stop();
      disposed=true;tracking.dispose();
      camera.position.set(p.x,p.y,p.z);
      q.set(...rotation);
      camera.updateMatrixWorld(true);
      camera.projectionMatrix.fromArray(matrix);
      camera.projectionMatrixInverse.fromArray(inverse);
    }
  };
}
