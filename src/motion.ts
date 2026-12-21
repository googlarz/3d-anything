/** Unmirrored image coordinates, x/width, y/height, eye span/width, yaw in radians. */
export type Sample = { x: number; y: number; span: number; yaw: number };

/** Approximate pinhole model. Use the horizontal FOV of the actual video crop. */
export interface Calibration {
  horizontalFovDeg?:number;
  eyeSeparationMm?:number;
  fixedDepth?:boolean;
}

type Eye = { x: number; y: number; z: number };
// Acquisition and liveness tolerate 3 Hz with jitter. Prediction and
// accelerated catch-up keep their own stricter motion gates.
export const maxCaptureInterval=375;

const shakeThreshold=2.4;
const home = { x: 0, y: 0, z: 0.60 };

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

function median(values: number[]): number {
  values.sort((a, b) => a - b);
  return values[Math.floor(values.length / 2)]!;
}

/** Approximate eye position in metres. Call reset() after changing the viewer or camera. */
export class Motion {
  private readonly aspect: number;
  private baseline: { x: number; y: number; span: number } | undefined;
  private candidates: Array<{ x: number; y: number; span: number }> = [];
  private start = 0;
  private calibrationMisses=0;
  private calibrationHits=0;
  private initial: {x:number;y:number;span:number;at:number}[]=[];
  private latest = -Infinity;
  private seen = -Infinity;
  private eye = home;

  responsive=false;
  private period=1000/30;
  private sampleInterval=0;
  private deliveryMs=0;
  private meanDelay=0;
  private jitter=0;
  private delay=0;
  private coast?:Eye;
  private shake={x:0,y:0};
  private speed={x:0,y:0};
  private glide?:{x:number;y:number;at:number};
  private priorRaw?: {x:number;y:number;span:number};
  private candidate?: {x:number;y:number;span:number;at:number};
  private lastRaw?: {x:number;y:number;span:number};
  private recovery=0;

  private distance=home.z;
  private readonly eyeSpan:number;
  private readonly focal:number;
  private readonly fixedDepth:boolean;

  constructor(frameHeightOverWidth = 9 / 16, private readonly continuous=false, calibration?:Calibration) {
    const fov=calibration?.horizontalFovDeg??65;
    this.eyeSpan=(calibration?.eyeSeparationMm??63)/1000;
    if(!(fov>=25&&fov<=130&&this.eyeSpan>=.035&&this.eyeSpan<=.09))
      throw RangeError('Check horizontal field of view and eye separation');
    this.focal=calibration?1/(2*Math.tan(fov*Math.PI/360)):0;
    this.fixedDepth=!!calibration?.fixedDepth;
    if (!Number.isFinite(frameHeightOverWidth) || frameHeightOverWidth <= 0) {
      throw new RangeError('Expected positive frame height / width');
    }
    this.aspect = frameHeightOverWidth;
  }

  get ready(): boolean { return this.baseline !== undefined; }

  get estimatedDistance(){return this.ready&&this.focal?this.distance:null}

  reset(): void {
    this.distance=home.z;
    this.baseline = undefined;
    this.candidates = [];
    this.latest = this.seen = -Infinity;
    this.initial=[];
    this.calibrationMisses=this.calibrationHits=0;
    this.eye = home;
    this.coast=undefined;
    this.shake={x:0,y:0};
    this.period=1000/30;
    this.sampleInterval=0;
    this.meanDelay=this.jitter=this.deliveryMs=this.delay=0;
    this.speed={x:0,y:0};
    this.glide=undefined;
    this.candidate=this.lastRaw=this.priorRaw=undefined;
    this.recovery=0;
  }

  /** Capture time and optional arrival time must use the same monotonic clock. */
  push(sample: Sample | null, nowMs: number, arrivalMs=nowMs): void {
    if (!Number.isFinite(nowMs) || nowMs <= this.latest) return;
    const previous=this.latest;
    const interval=nowMs-previous;
    const priorInterval=this.sampleInterval;
    if(interval<=maxCaptureInterval)this.sampleInterval=interval;
    this.latest = nowMs;
    if (!sample || !(sample.x >= 0 && sample.x <= 1 && sample.y >= 0 && sample.y <= 1 &&
        sample.span >= 0.025 && sample.span <= 0.6 && Math.abs(sample.yaw) <= 0.85)) {
      // Hold the estimated presentation position through a short dropout.
      // Resetting transport compensation alone would move the scene
      // backwards as soon as the first missing sample arrives.
      if(this.ready && this.continuous && this.seen===previous && interval<=90 && this.delay>0){
        this.coast=this.read(Math.min(nowMs+this.delay,this.seen+this.delay+this.period*.5));
        this.speed={x:0,y:0};
        this.glide=undefined;
      }
      this.meanDelay=this.jitter=this.delay=0;
      this.candidates = [];
      this.candidate=undefined;
      if(!this.baseline)this.calibrationMisses++;
      return;
    }

    // Undo foreshortening before estimating distance. Use an approximate pinhole
    // model referenced to the image centre, then subtract the neutral offset.
    const span = (this.fixedDepth && this.baseline) ? this.baseline.span : sample.span / Math.cos(sample.yaw);
    const x = (0.5 - sample.x) * this.eyeSpan / span;
    const y = (0.5 - sample.y) * this.aspect * this.eyeSpan / span;
    if (!this.baseline) {
      if (Math.abs(sample.yaw) > 0.25) {
        this.calibrationMisses++;
        this.candidates = [];
        return;
      }
      if(this.continuous){
        // Some viewers start moving as soon as the preview lights up. After
        // a second of continuous movement, use the median instead of getting
        // stuck restarting the calibration window on every movement.
        // Require two usable samples per miss for the moving fallback.
        // Restart the window on sparse input so old observations expire.
        if(nowMs-this.seen>maxCaptureInterval||2*this.calibrationMisses>this.calibrationHits){
          this.initial=[];
          this.calibrationMisses=this.calibrationHits=0;
        }
        this.calibrationHits++;
        // Keep enough elapsed time even for high-rate external trackers.
        const tail=this.initial[this.initial.length-1];
        if(!tail||nowMs-tail.at>=8)this.initial.push({x,y,span,at:nowMs});
      }
      const first = this.candidates[0];
      if (!first || nowMs - this.seen > (this.continuous ? maxCaptureInterval : 250) ||
          Math.hypot(x - first.x, y - first.y) > 0.025 ||
          Math.abs(span / first.span - 1) > 0.10) {
        this.candidates = [];
        this.start = nowMs;
      }
      this.seen = nowMs;
      this.candidates.push({ x, y, span });
      const moving=this.initial.length>=10&&nowMs-this.initial[0].at>=1100;
      // A tightly clustered neutral pose can start sooner. Keep the
      // full window for head motion, zoom, sparse capture and noisy input.
      const steady=this.continuous && nowMs-this.start>=180 && this.candidates.length>=7 &&
        this.candidates.every(p=>Math.hypot(p.x-x,p.y-y)<.003 && Math.abs(p.span/span-1)<.025);
      if (steady || moving || (nowMs-this.start>=(this.continuous?310:400)&&this.candidates.length>=6)) {
        if(moving)this.candidates=this.initial;
        this.baseline = {
          x: median(this.candidates.map(p => p.x)),
          y: median(this.candidates.map(p => p.y)),
          span: median(this.candidates.map(p => p.span)),
        };
        if(this.focal){
          this.distance=clamp(this.eyeSpan*this.focal/this.baseline.span,.32,1.1);
          this.eye={...home,z:this.distance};
        }
        this.initial=[];
        this.candidates = [];
      }
      return;
    }

    const gap=nowMs-this.seen;
    const regularSlow=this.continuous&&gap>160&&gap===interval&&gap<=275&&
      Math.abs(gap-priorInterval)<=priorInterval*.25;
    let slowX=false,slowY=false;
    if(this.continuous){
      // A single large discontinuity is often a different track. Wait for
      // confirmation instead of moving the scene to a spurious position.
      const last=this.lastRaw??this.baseline;
      const jump=Math.hypot(x-last.x,y-last.y);
      if(jump>Math.min(.070,.024+.0011*gap)||Math.abs(span/last.span-1)>.14){
        const c=this.candidate;
        // Accommodate low-rate input without accepting an unbounded stale jump.
        const jitterMargin=priorInterval>250?1.375:1.25;
        const windowMs=clamp(priorInterval*jitterMargin,200,maxCaptureInterval);
        if(!c||nowMs-c.at>windowMs||Math.hypot(c.x-x,c.y-y)>.042||Math.abs(c.span/span-1)>.12){
          this.candidate={x,y,span,at:nowMs};
          return;
        }
        this.recovery=nowMs+155;
      }
      // Require sustained delay. Drop compensation immediately on recovery,
      // invalid clocks or faster delivery so a single late frame cannot steer.
      const latency=arrivalMs-nowMs;
      this.deliveryMs=latency>=0&&latency<=220?latency:0;
      // Estimate transport variation independently of the conservative
      // delay used for stale-frame protection. Never learn across a gap.
      const variation=Math.abs(this.deliveryMs-this.meanDelay);
      if(!this.meanDelay||!this.deliveryMs||gap!==interval||gap>90||nowMs<this.recovery||variation>45){
        this.meanDelay=this.deliveryMs;
        this.jitter=0;
      }else{
        this.jitter=mix(this.jitter,variation,.25);
        this.meanDelay=mix(this.meanDelay,this.deliveryMs,.15);
      }
      this.delay=gap>90||nowMs<this.recovery||!(latency>=0&&latency<=220)
        ? 0 : Math.min(latency,mix(this.delay,Math.min(80,latency),.2));
      // At 4–6 Hz a normal frame can be >160 ms apart. Allow a larger
      // lateral step only after two movements agree on the same axis.
      // Keep isolated spikes, depth and the first frame after loss bounded.
      if(gap>160){
        if(regularSlow&&this.priorRaw){
          // Compare travel over equal time spans. Same direction alone
          // can be misleading around a rapid reversal at low sample rates.
          const agrees=(a:number,b:number)=>Math.abs(a)>.012&&a*b>0&&
            Math.abs(b)>=.021&&Math.abs(b)<=.042&&Math.abs(b-a*gap/priorInterval)<=.012;
          slowX=agrees(last.x-this.priorRaw.x,x-last.x);
          slowY=agrees(last.y-this.priorRaw.y,y-last.y);
        }
        if(!slowX&&!slowY)this.recovery=nowMs+155;
      }
      // Repeated tiny reversals suggest localization noise. A single
      // reversal or sustained travel must keep normal response.
      for(const axis of ['x','y'] as const){
        const delta=(axis==='x'?x:y)-last[axis];
        if(!this.priorRaw||gap!==interval||gap>90||this.candidate||Math.abs(delta)>.009){
          this.shake[axis]=0;
          continue;
        }
        const previousDelta=last[axis]-this.priorRaw[axis];
        const turn=previousDelta*delta<0 && Math.abs(previousDelta)<.009;
        this.shake[axis]=clamp(this.shake[axis]+(turn?1:-.7),0,4);
      }
      this.priorRaw=gap===interval&&gap<=275?last:undefined;
      this.lastRaw={x,y,span};
      this.candidate=undefined;
    }
    const prior = this.held(nowMs);
    this.coast=undefined;
    const dt = Math.min(nowMs - this.seen, 50);
    // Frequent samples allow a faster positional response. Average their
    // noisier finite differences over more frames before predicting.
    const highRate=clamp((32-this.period)/12,0,1);
    const follow = (from: number, to: number, speed: number, steady=false) => {
      // Damp small jitter, respond faster to large moves, cap single-frame jumps.
      const error = to - from;
      const amplitude=Math.abs(error);
      const tau = this.continuous
        ? (speed<1 ? 105 : 16-6*highRate+64/(1+(amplitude/.005)**2)+94/(1+(amplitude/.0013)**4))
        : 75 - 52 * Math.min(1, Math.abs(error) / 0.03);
      if(nowMs<this.recovery)speed=Math.min(speed,.42);
      else if(this.continuous&&gap>160)speed=Math.min(speed,steady ? .84 : .42);
      const step = speed * dt / 1000;
      const quiet=this.continuous?Math.min(1,amplitude/(speed<1 ? .002 : .00085)):1;
      return from + clamp(error * quiet * -Math.expm1(-dt / tau), -step, step);
    };
    this.eye = {
      x: follow(prior.x, clamp(x - this.baseline.x, -0.35, 0.35), 1.2, slowX),
      y: follow(prior.y, clamp(y - this.baseline.y, -0.25, 0.25), 1.2, slowY),
      z: follow(prior.z, clamp(this.distance * this.baseline.span / span, 0.28, 1.2), 0.9),
    };
    if(this.continuous){
      for(const axis of ['x','y'] as const){
        if(this.shake[axis]>=shakeThreshold && Math.abs(this.eye[axis]-prior[axis])<.006){
          this.eye[axis]=mix(prior[axis],this.eye[axis],.24);
        }
      }
      // A missed frame should not immediately change the prediction window.
      if(gap>=8 && gap<=90)this.period=mix(this.period,gap,.2);
      for(const axis of ['x','y'] as const){
        const delta=this.eye[axis]-prior[axis];
        const speed=delta/Math.max(1,gap);
        const old=this.speed[axis];
        // At low camera rates account for acceleration, but never amplify
        // small stationary noise or extrapolate a change of direction.
        const slow=clamp((this.period-42)/22,0,1);
        const moving=clamp(Math.abs(speed)/.00006,0,1);
        const gain=.7-.3*highRate+.55*slow*moving;
        const estimate=mix(old,clamp(speed,-.00075,.00075),gain);
        this.speed[axis]=this.shake[axis]>=shakeThreshold||gap>90||nowMs<this.recovery||speed*old<0||estimate*speed<0
          ? 0 : clamp(estimate,-.00075,.00075);
      }
    }
    // Present larger low-rate steps progressively from delivery time.
    // The full 42 mm step settles in 125 ms, before the next slow sample.
    // Ease the first correction after an interruption too. Preserve
    // the existing speed limit and finish the 21 mm step within 38 ms.
    const reentry=this.continuous && gap>160 && (gap>interval || gap>maxCaptureInterval);
    this.glide=regularSlow||reentry?{
      // Keep a fifth of short, unconfirmed corrections immediate so a
      // reversal is not delayed as much as an extended travel step.
      x:(slowX||reentry?1:.8)*(this.eye.x-prior.x),
      y:(slowY||reentry?1:.8)*(this.eye.y-prior.y),
      at:arrivalMs>=nowMs&&arrivalMs-nowMs<=220?arrivalMs:nowMs
    }:undefined;
    this.seen = nowMs;
  }

  read(nowMs:number):Eye{
    const p=this.held(nowMs);
    if(!this.continuous||!this.ready||!Number.isFinite(nowMs))return p;
    if(this.glide){
      const limit=.012+.00024*Math.max(0,nowMs-this.glide.at);
      for(const axis of ['x','y'] as const){
        const delta=this.glide[axis];
        p[axis]+=clamp(delta,-limit,limit)-delta;
      }
    }
    // Bridge the interval between samples. Stop predicting on stale input.
    const elapsed=Math.max(0,nowMs-this.seen);
    const compensation=Math.min(this.delay,elapsed);
    const age=clamp(elapsed-compensation,0,120);
    const extra=clamp(this.period-42,0,14);
    // Compensate for display smoothing only on regular, moving tracks.
    const boost=clamp((41-this.period)/8,0,1)*8;
    // Use a bounded fraction of measured transport delay for moving
    // tracks. Retain the displacement cap and the stale-frame fade.
    // Advance a fraction of a capture interval on prompt, regular feeds.
    // Fade out at slow rates or when transport compensation takes over.
    const ahead=this.responsive?clamp((43-this.period)/10,0,1)*clamp(this.period*.30-1,4,9)*clamp(1-this.delay/30,0,1):0;
    const transport=Math.min(6,compensation*.12)*clamp((50-this.period)/15,0,1);
    let lead=Math.min(38+ahead*.6+extra+transport,elapsed+9+ahead+boost*clamp((38-elapsed)/12,0,1))
      *clamp((120-age)/(72-extra),0,1);
    // Delayed frames can arrive already at the lead cap. Holding that
    // value until the next sample turns smooth travel into a staircase.
    // Spread displacement over one expected interval from actual delivery.
    // Keep prompt feeds, high rates and expired predictions unchanged.
    const blend=clamp((this.period-18)/15,0,1)*clamp((compensation-18)/20,0,1)
      *clamp((160-this.deliveryMs)/40,0,1);
    if(blend>0){
      const sinceDelivery=Math.max(0,elapsed-this.deliveryMs);
      const phase=Math.min(sinceDelivery,this.period);
      const midpoint=this.period/2-1000/120;
      const travel=(.44+.46*extra/14)*(phase-midpoint);
      const ramp=38+extra*.65+transport+travel;
      lead=mix(lead,ramp*clamp((100-sinceDelivery)/35,0,1),blend);
    }
    // With uneven delivery, restarting the ramp at every callback
    // produces alternating pauses and jumps. Use capture-relative time
    // around a smoothed delivery offset while the source stays fresh.
    if(this.jitter>0 && this.delay>20 && this.deliveryMs<=120 && this.meanDelay>20){
      const phase=elapsed-this.meanDelay;
      // At high capture rates there is less time to bridge before the
      // next measurement. Reduce lead around direction changes.
      const center=this.period/2-1000/120+7*clamp((45-this.period)/28,0,1);
      const ramp=38+extra*.65+transport+clamp(phase-center,-32,45);
      const fresh=clamp((100-elapsed+this.deliveryMs)/35,0,1);
      lead=mix(lead,ramp*fresh,clamp(this.jitter/5,0,1));
    }
    const factor=Math.min(1,Math.hypot(this.speed.x,this.speed.y)/.00005);
    p.x+=clamp(this.speed.x*lead*factor,-.0285,.0285);
    p.y+=clamp(this.speed.y*lead*factor,-.0285,.0285);
    return p;
  }

  private held(nowMs: number): Eye {
    if (!this.ready || !Number.isFinite(nowMs)) return { ...home };
    if(this.coast && nowMs-this.seen<700){
      // Release the small prediction offset before the ordinary home fade.
      const progress=clamp((nowMs-this.seen-250)/450,0,1);
      const blend=progress*progress*(3-2*progress);
      return {x:mix(this.coast.x,this.eye.x,blend),y:mix(this.coast.y,this.eye.y,blend),z:this.eye.z};
    }
    // Decay even when the camera stops delivering frames altogether.
    const t = clamp((nowMs - this.seen - (this.continuous?700:150)) / (this.continuous?1050:450), 0, 1);
    const blend = t * t * (3 - 2 * t);
    return {
      x: mix(this.eye.x, home.x, blend),
      y: mix(this.eye.y, home.y, blend),
      z: mix(this.eye.z, this.distance, blend),
    };
  }
}

// Integrate a critically damped spring at display cadence. The exact solution
// for a held target also works when camera and screen refresh rates differ.
export class DisplayMotion {
  private position={...home};
  private velocity={x:0,y:0,z:0};
  private last=-Infinity;
  reset(){
    this.position={...home};
    this.velocity={x:0,y:0,z:0};
    this.last=-Infinity;
  }
  step(goal:Eye,time:number,smooth=1):Eye{
    if(!Number.isFinite(time)||time<=this.last||!Number.isFinite(smooth)||smooth<=0||
       !Number.isFinite(goal.x)||!Number.isFinite(goal.y)||!Number.isFinite(goal.z)||goal.z<=0)
      return {...this.position};
    smooth=clamp(smooth,.1,10);
    const dt=clamp(time-this.last,0,40)/1000;
    this.last=time;
    for(const axis of ['x','y','z'] as const){
      const offset=this.position[axis]-goal[axis];
      const rate=(axis==='z'?29:44)/smooth;
      const decay=Math.exp(-rate*dt);
      const c=this.velocity[axis]+rate*offset;
      this.position[axis]=goal[axis]+(offset+c*dt)*decay;
      this.velocity[axis]=(this.velocity[axis]-rate*c*dt)*decay;
    }
    if(!Number.isFinite(this.position.x+this.position.y+this.position.z+
        this.velocity.x+this.velocity.y+this.velocity.z))this.reset();
    return {...this.position};
  }
}
