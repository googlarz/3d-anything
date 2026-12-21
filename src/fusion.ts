import {Viewers} from './viewers.js';
import {denoise,liftShadows} from './denoise.js';
import {Patch} from './local.js';
import {maxCaptureInterval,type Sample} from './motion.js';
import {detectorCode} from './worker-data.js';

export interface Box {x:number;y:number;size:number}

export const usableBox=(b:Box)=>b.size>.065&&b.size<.7&&b.x>.04&&b.x<.96&&b.y>.05&&b.y<.95;
const clamp=(v:number,lo:number,hi:number)=>Math.max(lo,Math.min(hi,v));

// Low-rate face detections seed and validate a high-rate image tracker.
// A face box is never mapped directly onto a displayed pose during follow.
const crossingWindowMs=1900;
export type TargetPolicy='sticky'|'locked';
export class FaceLock {
  constructor(private readonly policy:TargetPolicy='sticky'){}
  private aspect=9/16;
  setAspect(ratio:number){
    if(!Number.isFinite(ratio)||ratio<=0||ratio===this.aspect)return;
    this.invalidate();
    this.aspect=ratio;
  }
  private distance(a:Box,b:Box){
    return Math.hypot(a.x-b.x,(a.y-b.y)*this.aspect);
  }
  private viewers=new Viewers();
  private seedId?:number;
  get region(){
    return !this.crowded && !this.misses && this.patch && this.patch.quality>=.9 ? this.box : undefined;
  }
  private explicit=false;
  private acquired=false;
  private crowdAt=-Infinity;
  private get crowded(){return this.lastGood-this.crowdAt<=crossingWindowMs}
  private waitingForChoice=false;
  invalidate(){
    if(this.choice && (this.explicit||this.policy==='locked'))this.acquired=true;
    this.choice=this.box=undefined;
    this.scan=undefined;
    this.viewers.clear();this.seedId=undefined;
    this.crowdAt=this.lastDetection=this.lastGood=this.severalAt=this.lastCandidate=-Infinity;
    this.patch=this.anchor=this.anchorFrame=this.pending=undefined;
    this.ambiguous=this.tied=false;
  }
  get requiresSelection(){return this.waitingForChoice || (this.explicit||this.policy==='locked')&&this.acquired&&!this.patch}
  private patch?:Patch;
  private box?:Box;
  // Only one detector job can be in flight. Preserve its geometry, never
  // a history of frames, and retire it on any break in visual continuity.
  private scan?:{time:number;box:Box};
  startScan(time:number){
    this.scan=this.patch && !this.misses && this.box && time===this.lastGood
      ? {time,box:this.box} : undefined;
  }
  private pending?:Box;
  private pendingAt=-Infinity;
  private anchorFrame?:Uint8Array;
  private lastGood=-Infinity;
  private lockedAt=-Infinity;
  private lastCandidate=-Infinity;
  private misses=0;
  private period=1000/30;
  get quality(){return this.patch?.quality??null}
  get crossingDeadline(){
    if(this.patch && this.misses>0 && this.crossing)return this.lastGood+crossingWindowMs;
    return undefined;
  }
  get hint(){
    if(this.waitingForChoice)return 'ambiguous' as const;
    if(this.requiresSelection)return undefined;
    if(this.ambiguous||this.tied||this.crossingDeadline!==undefined)return 'ambiguous' as const;
    if(this.pending)return 'confirming' as const;
    return undefined;
  }
  private offsetX=0;
  private offsetY=0;
  private patchWidth=.28;
  private anchor?:Box;
  private lastDetection=-Infinity;
  private lastChecked=-Infinity;
  private severalAt=-Infinity;
  // Measure crowd recency at the last live match. A merged detector box
  // during occlusion must not shorten the crossing window mid-recovery.
  private get crossing(){return this.lastGood-this.severalAt<=crossingWindowMs}
  private ambiguous=false;
  private tied=false;
  private choice?:{x:number;y:number;at:number};

  // Let a viewer choose a region when the camera sees several faces.
  // This overrides geometry only, without recognizing anyone.
  choose(x:number,y:number,time:number){
    this.explicit=true;
    this.waitingForChoice=false;
    this.acquired=false;
    this.choice={x,y,at:time};
    this.tied=false;
    this.period=1000/30;
    this.patch=undefined;
    this.box=this.pending=this.anchor=this.anchorFrame=undefined;
    this.ambiguous=false;
    this.scan=undefined;
    this.viewers.clear();this.seedId=undefined;
    this.crowdAt=this.lastDetection=this.lastGood=this.severalAt=-Infinity;
  }

  get needsDetection(){return !this.patch||this.misses>1}

  // Once a plausible candidate arrives, ask for a second, independent
  // frame immediately. Empty scenes still use the slower search cadence.
  get detectionInterval(){
    if(!this.needsDetection)return 330;
    return this.pending?30:78;
  }

  observe(boxes:Box[],time:number,frame?:Uint8Array){
    if(this.requiresSelection||!Number.isFinite(time)||time<=this.lastChecked)return;
    if(this.choice && time<this.choice.at)return;
    this.lastChecked=time;
    this.tied=false;
    // A previous face size is only a short-lived geometric prior. A viewer
    // returning farther from the screen must be able to acquire a fresh lock.
    if(time-this.lastGood>2600 && time-this.lastDetection>2600){
      this.scan=undefined;
      this.patch=undefined;
      this.ambiguous=false;
      this.box=undefined;
      this.anchor=undefined;
      this.anchorFrame=undefined;
    }
    // Only usable detections count towards crowd and recovery decisions.
    boxes=boxes.filter(usableBox);
    this.anchor=this.anchorFrame=undefined;
    const tracks=this.viewers.update(boxes,time,this.aspect);
    if(boxes.length)this.lastCandidate=time;
    // A foreground viewer can fully cover the target between two scans.
    // Reuse the acquisition geometry gates only after a live patch miss.
    const single=boxes.length===1?boxes[0]:undefined;
    const displaced=single && this.patch && this.misses>0 && this.box &&
      time>this.lastGood && time-this.lastGood<=700 &&
      single.size>.065 && single.size<.7 && single.x>.04 && single.x<.96 &&
      single.y>.05 && single.y<.95 &&
      (this.distance(single,this.box)>this.box.size*.78 || single.size>this.box.size*1.6);
    if(boxes.length>1)this.crowdAt=time;
    if(boxes.length>1 || displaced)this.severalAt=time;
    // During a crossing, a bounding box alone cannot tell which person
    // emerged on which side. Keep matching the original image instead of
    // immediately creating a new template from the foreground face.
    if(this.patch && this.misses>0 && this.crossing){
      this.pending=undefined;
      this.ambiguous=true;
      return;
    }
    const prev=this.scan?.time===time && this.lastGood-time<=220 ? this.scan.box : this.box;
    this.scan=undefined;
    let best:Box|undefined, cost=Infinity,runnerUp=Infinity;
    for(const box of boxes){
      const d=prev?this.distance(box,prev):Math.hypot(box.x-(this.choice?.x??.5),(box.y-(this.choice?.y??.5))*this.aspect);
      if(this.choice && d>box.size*.74)continue;
      const ratio=prev?Math.abs(Math.log(box.size/prev.size)):0;
      // Preserve the last viewer while two faces cross, without biometric ID.
      if(prev){
        if(ratio>.67 && (time-this.lastGood<540||boxes.length!==1))continue;
        if(d>prev.size*.78 && (time-this.lastGood<920||boxes.length>1))continue;
      }
      // A deliberate click near a center should outrank box size.
      const score=this.choice?d:d+.17*ratio-.08*box.size;
      if(score<cost){runnerUp=cost;best=box;cost=score}
      else runnerUp=Math.min(runnerUp,score);
    }
    // Prefer a geometrically consistent continuation over detection order.
    const selected=tracks.findIndex(t=>t.id===this.viewers.selected);
    if(this.patch && prev && selected>=0 && this.distance(prev,boxes[selected])<prev.size*.24 &&
       Math.abs(Math.log(boxes[selected].size/prev.size))<.35)best=boxes[selected];
    const id=best?tracks[boxes.indexOf(best)]?.id:undefined;
    // Detector IDs can expire before the original image template. Only
    // rebind after live, strong visual confirmation at a unique near box.
    if(this.patch && !this.viewers.selectedLive && prev && best && !this.misses &&
       this.patch.quality>=.9 && this.distance(prev,best)<prev.size*.24 &&
       Math.abs(Math.log(best.size/prev.size))<.25 && runnerUp-cost>=.032 && id!==undefined){
      this.viewers.selected=id;
    }
    if(this.patch && this.crowded && this.viewers.selected!==undefined && id!==this.viewers.selected && runnerUp-cost>=.032){
      this.tied=true;
      return;
    }
    const precision=this.choice && best && cost<best.size*.1;
    this.tied=!!best&&runnerUp-cost<(precision?.012:.032);
    if(!best){this.pending=undefined;return}
    const near=prev && this.distance(prev,best)<Math.max(.026,prev.size*.24);
    // A tie cannot seed or replace a target. It can corroborate an
    // uninterrupted high-quality match at the existing position.
    if(this.tied && !(this.patch && near && this.misses===0 && this.patch.quality>=.9)){
      this.pending=undefined;
      return;
    }
    if(this.patch && near && this.misses===0){
      this.lastDetection=time;
      this.pending=undefined;
      return;
    }
    // Detector boxes validate an existing match but do not prove continuity.
    // Wait for template expiry before collecting fresh confirmation frames.
    if(this.patch||this.requiresSelection||time<=this.lastGood){
      this.pending=undefined;
      return;
    }
    const prior=this.pending;
    if(!prior || time-this.pendingAt>500 || this.distance(prior,best)>best.size*.33 || Math.abs(prior.size/best.size-1)>.24){
      this.pending=best;
      this.pendingAt=time;
      return;
    }
    this.pending=undefined;
    this.lastDetection=time;
    this.seedId=id;
    this.anchor=best;
    this.anchorFrame=frame?.slice();
  }

  read(gray:Uint8Array,time:number):Sample|null{
    const anchor=this.anchor;
    if(anchor){
      this.anchor=undefined;
      if(time-this.lastDetection>maxCaptureInterval){this.anchorFrame=undefined;return null}
      // Seed from the frame the detector saw, then validate against live
      // pixels. It is the only low-resolution snapshot retained in flight.
      const cx=clamp(Math.round(anchor.x*160),16,142);
      const cy=clamp(Math.round(anchor.y*90-anchor.size*10*(9/16)/this.aspect),12,76);
      const next=new Patch(cx,cy);
      const stored=this.anchorFrame;
      this.anchorFrame=undefined;
      if(stored && !next.read(stored))return null;
      this.patch=next;
      this.offsetX=anchor.x-cx/160;
      this.offsetY=anchor.y-cy/90;
      this.patchWidth=anchor.size;
      this.box=anchor;
      this.lockedAt=time;
      this.misses=0;
    }
    if(!this.patch||!this.box)return null;
    // Match the display hold time, independent of frame rate. Preserve
    // the original template longer during crossings to avoid a handoff.
    const gap=time-this.lastGood;
    // Only a live match renews the grace period, never another bystander.
    const grace=this.crossing?crossingWindowMs:700;
    if(time-Math.max(this.lastGood,this.lockedAt)>grace){
      this.waitingForChoice=this.policy==='sticky' && (this.explicit||this.crowded);
      this.scan=undefined;
      this.patch=undefined;
      this.ambiguous=false;
      return null;
    }
    // Reserve the extra relocation sweep for long gaps on slow streams.
    const sample=this.patch.read(gray,!anchor && gap>=(this.misses?300:200),this.crowded);
    if(!sample){
      // A detector snapshot alone is not a validated player. Retry at
      // search cadence without losing an explicit selection.
      if(anchor){
        this.patch=this.box=undefined;
        this.lastDetection=this.lockedAt=-Infinity;
        return null;
      }
      this.scan=undefined;
      this.misses++;
      return null;
    }
    if(this.ambiguous){
      this.ambiguous=false;
      this.lastDetection=time;
    }
    const box={
      x:sample.x+this.offsetX,
      y:sample.y+this.offsetY,
      size:this.patchWidth*sample.span/.115
    };
    // A frontal detector can go quiet on a sustained tilt. Keep an
    // uninterrupted match to the original template while the field is
    // otherwise empty. A gap or a competing detection requires validation.
    const tolerance=this.patch.quality>=.9?clamp(this.period*2.5,200,450):150;
    const continuous=gap<tolerance && this.misses===0 && time-this.lastCandidate>1200;
    if(!continuous && time-this.lastDetection>2200 && time-this.lockedAt>2200){
      this.waitingForChoice=this.policy==='sticky' && (this.explicit||this.crowded);
      this.scan=undefined;
      this.patch=undefined;
      return null;
    }
    // Include regular 3 Hz video with jitter, excluding stalls and missed matches.
    if(!this.misses&&gap>0&&gap<=maxCaptureInterval&&!anchor)this.period+=.2*(gap-this.period);
    this.misses=0;
    this.choice=undefined;
    if(anchor)this.viewers.selected=this.seedId;
    this.acquired=true;
    this.box=box;
    this.lastGood=time;

    return {x:box.x,y:box.y,span:clamp(box.size*.39,.04,.32),yaw:0};
  }
}

/** Avoid saturating one CPU core when a full scan is expensive.
 * Preserve quick confirmation and full-rate patch tracking. */
export class DetectionBudget {
  private cost=0;
  record(ms:number){
    if(ms>0&&ms<=220)this.cost+=.25*(ms-this.cost);
  }
  interval(base:number){
    if(base<=30)return base;
    return base>=330?Math.max(base,Math.min(600,this.cost*7)):
      Math.max(base,Math.min(165,this.cost*2));
  }
}

interface Response {faces:Box[]; time:number}
export function cameraReader(emit:(value:Sample|null)=>void,notify:(message:string)=>void,onFailure:(error:Error)=>void,policy:TargetPolicy='sticky',initialAspect=9/16,onScan?:(boxes:Box[],time:number)=>void){
  const small=document.createElement('canvas');
  small.width=160;small.height=90;
  const fine=document.createElement('canvas');
  fine.width=256;fine.height=144;
  const coarse=small.getContext('2d',{willReadFrequently:true});
  const full=fine.getContext('2d',{willReadFrequently:true});
  if(!coarse||!full)throw Error('Camera tracking needs Canvas 2D.');
  function spawn():Worker{
    try{
      if(!detectorCode)throw Error('Missing worker bundle');
      const url=URL.createObjectURL(new Blob([detectorCode],{type:'text/javascript'}));
      try{return new Worker(url)}finally{URL.revokeObjectURL(url)}
    }catch{throw Error('Face detection is blocked here. Choose Manual target in Settings.')}
  }
  // Compare aggregate edge brightness between scans. No frames are kept.
  const borders=new Float32Array(4);
  function changedEdges(){
    let changed=false;
    for(let edge=0;edge<4;edge++){
      let total=0;
      for(let y=0;y<90;y+=3)for(let x=0;x<160;x+=4){
        if(edge===0?x<40:edge===1?x>=120:edge===2?y<21:y>=69)total+=gray[y*160+x];
      }
      const mean=total/(edge<2?300:280);
      if(Math.abs(mean-borders[edge])>5)changed=true;
      borders[edge]=mean;
    }
    return changed;
  }
  let lastFull=-Infinity;
  let worker=spawn(),lastRestart=-Infinity;
  // Capture identifies the source frame. Only dispatch measures worker cost.
  let stopped=false,busy=false,capturedAt=-Infinity,dispatchedAt=-Infinity;
  const lock=new FaceLock(policy),budget=new DetectionBudget();
  lock.setAspect(initialAspect);
  const snapshot=new Uint8Array(160*90);
  // Count actual work on consecutive late replies, excluding camera pauses.
  let lateWorkMs=0,selectedAt=-Infinity,retired=false;
  const raw=new Uint8Array(160*90),gray=new Uint8Array(160*90);
  function close(){
    if(stopped)return;
    stopped=true;
    worker.terminate();
    lock.invalidate();
    borders.fill(0);gray.fill(0);raw.fill(0);snapshot.fill(0);
    small.width=fine.width=0;
  }
  function fail(){
    if(stopped)return;
    close();
    onFailure(Error('Face detection could not start here. Choose Manual target in Settings.'));
  }
  function recover(now:number){
    // One restart per ten seconds. Keep the stream, template and calibration.
    if(now-lastRestart<10000){fail();return}
    let replacement:Worker;
    try{replacement=spawn()}catch{fail();return}
    const old=worker;
    worker=replacement;
    old.terminate();
    snapshot.fill(0);
    lastRestart=now;
    lateWorkMs=0;
    busy=false;
    capturedAt=-Infinity;
    attach(worker);
  }
  function attach(owner:Worker){
    const interrupted=()=>{
      if(!stopped&&worker===owner)recover(performance.now());
    };
    owner.onerror=interrupted;
    owner.onmessageerror=interrupted;
    owner.onmessage=({data}:MessageEvent<Response>)=>{
      if(stopped||worker!==owner||!busy||data.time!==capturedAt)return;
      busy=false;
      if(retired){
        capturedAt=-Infinity;
        return;
      }
      const now=performance.now();
      const cost=now-dispatchedAt;
      if(cost<=220){
        lateWorkMs=0;
        budget.record(cost);
        lock.observe(data.faces,data.time,snapshot);
        onScan?.(data.faces.filter(usableBox).slice(0,8),data.time);
      }else lateWorkMs+=cost;
      snapshot.fill(0);
    };
  }
  attach(worker);
  try{notify('Face the camera for a moment. Tracking starts automatically.')}
  catch(error){close();throw error}
  return {
    close,
    invalidate(ratio?:number){
      if(ratio===undefined)lock.invalidate();else lock.setAspect(ratio);
      lateWorkMs=0;
      // Retire any in-flight result from the previous geometry.
      busy=false;capturedAt=-Infinity;snapshot.fill(0);
    },
    get quality(){return lock.quality},
    get crossingDeadline(){return lock.crossingDeadline},
    get hint(){return lock.hint??(lock.requiresSelection?'lost' as const:undefined)},
    choose(x:number,y:number){
      selectedAt=performance.now();
      lock.choose(x,y,selectedAt);
      // A click can share a timestamp with an older capture. Drain that job
      // without reusing its pixels or queuing extra work on repeated clicks.
      if(busy){
        retired=true;
        snapshot.fill(0);
      }else capturedAt=-Infinity;
    },
    tick(video:HTMLVideoElement,frameTime=performance.now()){
      if(stopped)return;
      const now=performance.now();
      // Only a pending job or repeated late replies indicate detector trouble.
      // The video source has its own watchdog in startBrowser.
      if((busy && now-dispatchedAt>1200)||lateWorkMs>3500)recover(now);
      if(stopped)return;
      const ratio=video.videoHeight/video.videoWidth||9/16;
      lock.setAspect(ratio);
      if(frameTime<selectedAt||lock.requiresSelection){emit(null);return}
      coarse.drawImage(video,0,0,160,90);
      const data=coarse.getImageData(0,0,160,90).data;
      for(let i=0;i<gray.length;i++)raw[i]=(data[4*i]+2*data[4*i+1]+data[4*i+2])/4;
      // The normalized blur cannot increase the input range. Below six
      // levels neither shadow gain nor the patch variance gate can pass.
      // Exit on the first edge so ordinary frames pay only a short check.
      let lo=255,hi=0;
      for(let i=0;i<raw.length && hi-lo<6;i++){
        lo=Math.min(lo,raw[i]);hi=Math.max(hi,raw[i]);
      }
      if(hi-lo<6){
        onScan?.([],frameTime);
        // Keep capture deadlines running and invalidate stale confirmation
        // frames without drawing the larger canvas or dispatching a scan.
        lock.read(raw,frameTime);
        if(lock.quality===null){
          lock.observe([],frameTime);
          if(busy){
            retired=true;
            snapshot.fill(0);
          }else capturedAt=-Infinity;
        }
        emit(null);
        return;
      }
      liftShadows(denoise(raw,160,90,gray));
      const sample=lock.read(gray,frameTime);
      // The current frame can expire a locked template during read().
      if(lock.requiresSelection){emit(null);return}
      // Switch to the acquisition cadence as soon as the patch is lost,
      // even if the next periodic validation is still hundreds of ms away.
      if(!busy && frameTime-capturedAt>=budget.interval(lock.detectionInterval)){
        busy=true;retired=false;
        capturedAt=frameTime;
        lock.startScan(frameTime);
        snapshot.set(gray);
        const w=Math.min(256,Math.round(256/ratio)),h=Math.min(256,Math.round(256*ratio));
        if(fine.width!==w)fine.width=w;
        if(fine.height!==h)fine.height=h;
        full.drawImage(video,0,0,w,h);
        const pixels=full.getImageData(0,0,w,h).data;
        dispatchedAt=performance.now();
        const region=!changedEdges() && frameTime-lastFull<660?lock.region:undefined;
        if(!region)lastFull=frameTime;
        worker.postMessage({pixels,time:frameTime,w,h,region},[pixels.buffer]);
      }
      emit(sample);
    }
  };
}
