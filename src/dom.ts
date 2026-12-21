import {TrackingController,deliver} from './tracking.js';
import {startBrowser} from './browser.js';
import {Motion, DisplayMotion} from './motion.js';

export type View = {x:number;y:number;z:number};
export type Controller = ReturnType<typeof createController>;
const origin=()=>({x:0,y:0,z:.6});
const bounded=(n:number)=>Math.max(-1,Math.min(1,n));

/** Shared display clock. Camera access only follows an explicit start(). */
export function createController(surface:HTMLElement, onError?:(error:Error)=>void,targetPolicy:'sticky'|'locked'='sticky'){
  let listeners=new Set<(eye:View)=>void>();
  const display=new DisplayMotion();
  let eye=origin(), pointer=origin(),motion=new Motion(9/16,true);
  let frame:number|undefined,session:AbortController|undefined,disposed=false;
  const check=()=>{if(disposed)throw Error('Controller disposed')};
  function wake(){
    if(!disposed && frame===undefined && listeners.size)frame=requestAnimationFrame(tick);
  }
  function tick(time:number){
    frame=undefined;
    const target=session?motion.read(time):pointer;
    eye=display.step(target,time,session?1.15:.8);
    for(const fn of listeners)if(listeners.has(fn))deliver(fn,{...eye},onError);
    if(session||Math.hypot(target.x-eye.x,target.y-eye.y,target.z-eye.z)>.00001)wake();
  }
  function point(e:PointerEvent){
    if(session)return;
    const r=surface.getBoundingClientRect();
    if(!r.width||!r.height)return;
    pointer={x:.12*bounded(2*(e.clientX-r.left)/r.width-1),y:.09*bounded(1-2*(e.clientY-r.top)/r.height),z:.6};
    wake();
  }
  function center(){pointer=origin();wake()}
  let controls:Parameters<typeof startBrowser>[4];
  let starting:Promise<void>|undefined;
  function stop(){
    const previous=session;
    starting=undefined;session=undefined;controls=undefined;
    motion.reset();center();
    previous?.abort();
  }
  function hidden(){if(document.hidden)stop()}
  surface.addEventListener('pointermove',point);
  surface.addEventListener('pointerleave',center);
  document.addEventListener('visibilitychange',hidden);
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
    /** Choose an unmirrored normalized region without reopening the stream. */
    selectTarget(x:number,y:number){
      check();
      if(!Number.isFinite(x)||!Number.isFinite(y)||x<0||x>1||y<0||y>1)
        throw RangeError('Expected normalized video coordinates');
      if(!controls?.choose||tracking.trackingMode!=='face')return false;
      motion.reset();
      display.reset();
      eye=origin();
      controls.choose(x,y);
      return true;
    },
    get eye(){return {...eye}},
    get active(){return !!session},
    subscribe(fn:(eye:View)=>void){
      check();
      // Registration already delivers the current eye. Do not extend an
      // active paint iteration or allocate a listener snapshot every frame.
      listeners=new Set(listeners).add(fn);
      deliver(fn,{...eye},onError);
      wake();
      return ()=>{listeners.delete(fn)};
    },
    async start(){
      check();
      if(starting)return starting;
      if(document.hidden)throw Error('Start the camera in a visible tab');
      const owner=session=new AbortController();
      let resolve!:()=>void,reject!:(error:unknown)=>void;
      const pending=starting=new Promise<void>((ok,fail)=>{resolve=ok;reject=fail});
      async function open(){
        try{
          const page=document.defaultView;
          page?.addEventListener('pagehide',stop);
          owner.signal.addEventListener('abort',()=>page?.removeEventListener('pagehide',stop),{once:true});
          const video=document.createElement('video');
          await startBrowser((s,time)=>motion.push(s&&{...s,span:.115},time,performance.now()),
            error=>{if(session===owner){stop();onError?.(error)}},owner.signal,undefined,
            controls={video,tracking,targetPolicy,onAspect:ratio=>{motion=new Motion(ratio,true)},local:true,faceLock:true,automatic:true,onFallback:()=>motion.reset(),notify(){}});
          if(owner.signal.aborted)throw new DOMException("Camera start cancelled","AbortError");
          wake();
        }catch(error){if(session===owner)stop();throw error}
      }
      open().then(resolve,reject);
      return pending;
    },
    stop,
    recenter(){check();motion.reset();center()},
    dispose(){
      if(disposed)return;
      disposed=true;tracking.dispose();stop();listeners.clear();
      if(frame!==undefined)cancelAnimationFrame(frame);
      surface.removeEventListener('pointermove',point);
      surface.removeEventListener('pointerleave',center);
      document.removeEventListener('visibilitychange',hidden);
    }
  };
}

export function enable(root:HTMLElement=document.body, shared?:Controller){
  const controller=shared??createController(root);
  type Layer={depth:number;translate:string;priority:string;painted?:string;x?:number;y?:number};
  const layers=new Map<HTMLElement,Layer>();
  let disposed=false;
  function paint({x,y}:View){
    for(const [el,state] of layers){
      const style=el.style;
      if(state.painted!==undefined&&(style.translate!==state.painted||style.getPropertyPriority('translate'))){
        state.translate=style.translate;
        state.priority=style.getPropertyPriority('translate');
      }else if(state.x===x&&state.y===y)continue;
      state.x=x;state.y=y;
      style.translate=(-x*state.depth)+'px '+(y*state.depth)+'px';
      state.painted=style.translate;
    }
  }
  function release(el:HTMLElement,state:Layer){
      if(el.style.translate===state.painted&&!el.style.getPropertyPriority('translate'))
        el.style.setProperty('translate',state.translate,state.priority);
  }
  function restore(){
    for(const [el,state] of layers)release(el,state);
    layers.clear();
  }
  function refresh(){
    if(disposed)return;
    for(const [el,state] of layers){
      if(!root.contains(el)||Number(el.dataset.depth)!==state.depth){
        release(el,state);
        layers.delete(el);
      }
    }
    for(const el of root.querySelectorAll<HTMLElement>('[data-depth]')){
      if(layers.has(el))continue;
      const depth=Number(el.dataset.depth);
      if(!Number.isFinite(depth)||!depth)continue;
      layers.set(el,{depth,translate:el.style.translate,priority:el.style.getPropertyPriority('translate')});
    }
    paint(controller.eye);
  }
  const observer=new MutationObserver(refresh);
  let off:(()=>void)|undefined;
  try{
    refresh();
    off=controller.subscribe(paint);
    observer.observe(root,{childList:true,subtree:true,attributes:true,attributeFilter:['data-depth']});
  }catch(error){
    observer.disconnect();off?.();restore();
    if(!shared)controller.dispose();
    throw error;
  }
  return {controller,refresh,start:controller.start,stop:controller.stop,recenter:controller.recenter,reacquire:controller.reacquire,
    get candidates(){return disposed?[]:controller.candidates},
    selectTarget:(x:number,y:number)=>!disposed&&controller.selectTarget(x,y),
    dispose(){disposed=true;observer.disconnect();off?.();restore();if(!shared)controller.dispose()}};
}
