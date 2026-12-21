/** Rolling counters only. Never retain camera frames or viewer coordinates. */
export class Monitor {
  private intervals:number[]=[];
  private last=NaN;
  private since=NaN;
  private seen=0;
  private received=0;
  private frames=0;
  private maxGap=0;
  private previous=NaN;
  private latest=-Infinity;
  sample(now:number,valid:boolean){
    if(!Number.isFinite(now)||now<=this.latest)return;
    this.latest=now;
    this.received++;
    if(valid){
      this.seen++;
      if(Number.isFinite(this.previous))this.maxGap=Math.max(this.maxGap,now-this.previous);
      this.previous=now;
    }
  }
  tick(now:number){
    if(!Number.isFinite(this.since))this.since=now;
    if(Number.isFinite(this.last)&&now>this.last){
      this.intervals.push(now-this.last);
      this.frames++;
    }
    this.last=now;
    const duration=now-this.since;
    if(duration<1000)return;
    const hz=1000/duration;
    const sorted=this.intervals.sort((a,b)=>a-b);
    const report={
      fps:Math.round(this.frames*hz),p95:Math.round(sorted[Math.ceil(.95*sorted.length)-1]??0),
      samples:Math.round(this.seen*hz),coverage:this.received?Math.round(this.seen*100/this.received):null,
      gap:Math.round(Math.max(this.maxGap,Number.isFinite(this.previous)?now-this.previous:0))
    };
    this.frames=this.seen=this.received=this.maxGap=0;
    this.intervals=[];
    this.since=now;
    return report;
  }
}

/** One camera session. Exclude initial acquisition from interruption counts. */
export class Continuity {
  private last=NaN;
  private first=NaN;
  private longest=0;
  private interruptions=0;
  private missing=false;
  private misses=0;
  private latest=-Infinity;
  private missingSince=0;
  private recovered=0;
  private worst=0;
  get recoveries(){return this.recovered}
  get worstRecoveryMs(){return Math.round(this.worst)}
  get missingRuns(){return this.misses}
  private samples=0;
  private valid=0;

  sample(time:number,valid:boolean){
    if(!Number.isFinite(time)||time<=this.latest)return;
    this.latest=time;
    if(!Number.isFinite(this.first)){
      if(!valid)return;
      this.first=this.last=time;
    }
    this.samples++;
    if(!valid&&!this.missing){this.misses++;this.missingSince=time}
    if(valid&&this.missing){
      this.recovered++;
      this.worst=Math.max(this.worst,time-this.missingSince);
    }
    this.missing=!valid;
    if(valid){
      const gap=time-this.last;
      if(gap>200)this.interruptions++;
      this.longest=Math.max(this.longest,gap);
      this.last=time;
      this.valid++;
    }
  }

  summary(time:number){
    if(!this.samples)return null;
    const age=Math.max(0,time-this.last);
    return {
      seconds:Math.floor(Math.max(0,time-this.first)/1000),
      validPercent:Math.round(1000*this.valid/this.samples)/10,
      gaps:this.interruptions+Number(age>200),
      longestMs:Math.round(Math.max(age,this.longest))
    };
  }
}

export function diagnose(r:{p95:number;coverage:number|null;gap?:number},cpuMs:number,delay:number|null){
  if((r.gap??0)>700 && (r.coverage===null||r.coverage>=80))return 'Tracking stalled · check video and framing';
  if(r.coverage===null)return 'Waiting for samples';
  if(r.coverage<80)return 'Tracking gaps · check lighting and framing';
  if(cpuMs>12)return 'Slow camera processing';
  if(r.p95>24)return 'Uneven display frames';
  if(delay!==null && delay>80)return 'Delayed camera delivery';
  return 'Stable sample window';
}
