import {startBrowser} from './browser.js';
import {Motion, DisplayMotion} from './motion.js';

export type View = {x:number;y:number;z:number};
export type Controller = ReturnType<typeof createController>;
const origin=()=>({x:0,y:0,z:.6});
const bounded=(n:number)=>Math.max(-1,Math.min(1,n));

/** Shared display clock. Camera access only follows an explicit start(). */
export function createController(surface:HTMLElement, onError?:(error:Error)=>void){
  const listeners=new Set<(eye:View)=>void>();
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
    for(const fn of listeners)fn(eye);
    if(session||Math.hypot(target.x-eye.x,target.y-eye.y)>.00001)wake();
  }
  function point(e:PointerEvent){
    if(session)return;
    const r=surface.getBoundingClientRect();
    if(!r.width||!r.height)return;
    pointer={x:.12*bounded(2*(e.clientX-r.left)/r.width-1),y:.09*bounded(1-2*(e.clientY-r.top)/r.height),z:.6};
    wake();
  }
  function center(){pointer=origin();wake()}
  function stop(){session?.abort();session=undefined;motion.reset();center()}
  function hidden(){if(document.hidden)stop()}
  surface.addEventListener('pointermove',point);
  surface.addEventListener('pointerleave',center);
  document.addEventListener('visibilitychange',hidden);
  return {
    get eye(){return {...eye}},
    get active(){return !!session},
    subscribe(fn:(eye:View)=>void){
      check();listeners.add(fn);fn(eye);wake();
      return ()=>{listeners.delete(fn)};
    },
    async start(){
      check();if(session)return;
      const owner=session=new AbortController();
      const video=document.createElement('video');
      video.onloadedmetadata=()=>{
        if(session===owner&&video.videoWidth&&video.videoHeight)
          motion=new Motion(video.videoHeight/video.videoWidth,true);
      };
      try{
        await startBrowser(s=>motion.push(s&&{...s,span:.115},performance.now()),
          error=>{if(session===owner){stop();onError?.(error)}},owner.signal,undefined,
          {video,local:true,faceLock:true,automatic:true,onFallback:()=>motion.reset(),notify(){}});
        if(session===owner)wake();
      }catch(error){if(session===owner)stop();throw error}
    },
    stop,
    recenter(){check();motion.reset();center()},
    dispose(){
      if(disposed)return;
      disposed=true;stop();listeners.clear();
      if(frame!==undefined)cancelAnimationFrame(frame);
      surface.removeEventListener('pointermove',point);
      surface.removeEventListener('pointerleave',center);
      document.removeEventListener('visibilitychange',hidden);
    }
  };
}

export function enable(root:HTMLElement=document.body, shared?:Controller){
  const controller=shared??createController(root);
  const layers=new Map<HTMLElement,{depth:number;translate:string;priority:string}>();
  function paint({x,y}:View){
    for(const [el,{depth}] of layers)
      el.style.translate=(-x*depth)+'px '+(y*depth)+'px';
  }
  function restore(){
    for(const [el,state] of layers)el.style.setProperty('translate',state.translate,state.priority);
    layers.clear();
  }
  function refresh(){
    restore();
    for(const el of root.querySelectorAll<HTMLElement>('[data-depth]')){
      const depth=Number(el.dataset.depth);
      if(!Number.isFinite(depth)||!depth)continue;
      layers.set(el,{depth,translate:el.style.translate,priority:el.style.getPropertyPriority('translate')});
    }
    paint(controller.eye);
  }
  refresh();
  const off=controller.subscribe(paint);
  const observer=new MutationObserver(refresh);
  observer.observe(root,{childList:true,subtree:true,attributes:true,attributeFilter:['data-depth']});
  return {controller,refresh,start:controller.start,stop:controller.stop,recenter:controller.recenter,
    dispose(){observer.disconnect();off();restore();if(!shared)controller.dispose()}};
}
