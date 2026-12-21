import type {Box} from './fusion.js';
export type TrackingMode='off'|'manual'|'face'|'mediapipe';
export type TrackingStatus='idle'|'searching'|'confirming'|'tracking'|'uncertain'|'recovering'|'ambiguous'|'lost';
export interface TrackingSnapshot {
  status:TrackingStatus;
  trackingMode:TrackingMode;
  lastSeenMs:number|null;
  confidence:number|null;
}

export function deliver<T>(callback:(value:T)=>void,value:T,report?:(error:Error)=>void){
  try{callback(value)}
  catch(e){
    const error=e instanceof Error?e:new Error(String(e));
    try{if(report)report(error);else console.error(error)}
    catch(handlerError){console.error(handlerError)}
  }
}

/** Capture state, independent of calibration and display refresh rate. */
export class TrackingController {
  private listeners=new Set<(state:TrackingSnapshot)=>void>();
  // Bounded timings only. Excludes asynchronous worker and display latency.
  private times:number[]=[];
  private cursor=0;
  private delays:number[]=[];
  private delayCursor=0;
  private delayP95?:number;
  private frameP95?:number;
  recordCaptureDelay(ms:number){
    if(!Number.isFinite(ms)||ms<0)return;
    this.delayP95=undefined;
    this.delays[this.delayCursor]=ms;
    this.delayCursor=(this.delayCursor+1)%120;
  }
  get captureToCallbackP95Ms():number|null{
    if(!this.delays.length)return null;
    return this.delayP95??=this.delays.slice().sort((a,b)=>a-b)[Math.ceil(this.delays.length*.95)-1];
  }
  recordFrame(ms:number){
    if(!Number.isFinite(ms)||ms<0)return;
    this.frameP95=undefined;
    this.times[this.cursor]=ms;
    this.cursor=(this.cursor+1)%120;
  }
  get processingP95Ms():number|null{
    if(!this.times.length)return null;
    return this.frameP95??=this.times.slice().sort((a,b)=>a-b)[Math.ceil(this.times.length*.95)-1];
  }
  private boxes:Box[]=[];
  private scanAt=-Infinity;
  recordScan(boxes:Box[],time:number){
    if(this.mode!=='face'||time<this.scanAt)return;
    this.scanAt=time;
    this.boxes=boxes.map(({x,y,size})=>({x,y,size}));
  }
  /** Recent unmirrored geometry, never retained across camera sessions. */
  get candidates(){
    if(performance.now()-this.scanAt>700)this.boxes=[];
    return this.boxes.map(b=>({...b}));
  }
  private mode:TrackingMode='off';
  private phase:TrackingStatus='idle';
  private seen:number|null=null;
  private score:number|null=null;
  private resetTarget?:()=>void;

  get status(){return this.phase}
  get trackingMode(){return this.mode}
  get lastSeenMs(){return this.seen}
  get confidence(){return this.score}
  private snapshot():TrackingSnapshot{
    return {status:this.phase,trackingMode:this.mode,lastSeenMs:this.seen,confidence:this.score};
  }
  onTrackingChange=(fn:(state:TrackingSnapshot)=>void)=>{
    this.listeners.add(fn);
    deliver(fn,this.snapshot());
    return ()=>{this.listeners.delete(fn)};
  };
  private revision=0;
  private transition(next:TrackingStatus,force=false){
    if(!force&&this.phase===next)return;
    this.phase=next;
    const state=this.snapshot();
    const revision=++this.revision;
    for(const fn of [...this.listeners]){
      if(this.revision!==revision)break;
      if(this.listeners.has(fn))deliver(fn,{...state});
    }
  }
  begin(mode:TrackingMode,reset?:()=>void,initial:'searching'|'lost'='searching'){
    this.delayP95=this.frameP95=undefined;
    this.delays=[];this.delayCursor=0;
    this.times=[];
    this.cursor=0;
    this.boxes=[];this.scanAt=-Infinity;
    this.mode=mode;
    this.resetTarget=reset;
    this.seen=this.score=null;
    this.transition(mode==='off'?'idle':initial,true);
  }
  reacquire(){this.resetTarget?.()}
  dispose(){this.listeners.clear();this.begin('off')}
  frame(valid:boolean,time:number,quality:number|null=null,hint?:'confirming'|'ambiguous'|'lost'){
    if(this.mode==='off')return;
    if(valid){
      this.seen=time;
      this.score=quality;
      this.transition('tracking');
    }else{
      this.score=null;
      const age=this.seen===null?Infinity:time-this.seen;
      this.transition(hint??(this.seen===null?'searching':age<180?'uncertain':age<=700?'recovering':'lost'));
    }
  }
}
