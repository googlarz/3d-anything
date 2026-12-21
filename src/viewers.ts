import type {Face} from './faces.js';
type Track=Face & {id:number;time:number;vx:number;vy:number};

// Session-local geometry only. Never transfer a selected ID on a tie.
export class Viewers {
  private tracks:Track[]=[];
  private last=-Infinity;
  private next=1;
  selected?:number;
  get selectedLive(){return this.tracks.some(t=>t.id===this.selected)}
  clear(){this.last=-Infinity;this.tracks=[];this.selected=undefined}
  update(boxes:Face[],time:number,aspect:number){
    if(!Number.isFinite(time)||time<=this.last)return [];
    this.last=time;
    const live=this.tracks.filter(t=>time-t.time<=1200);
    const input=boxes.slice(0,8);
    const edges=live.flatMap(t=>input.map((b,i)=>{
      // A short jitter burst must not project the next search past the
      // stationary viewer. Bound extrapolation in face widths.
      // Large instantaneous scale changes are more likely a foreground occluder.
      if(Math.abs(Math.log(b.size/t.size))>.67)return {t,i,cost:Infinity};
      const speed=Math.hypot(t.vx,t.vy*aspect);
      const dt=Math.min(450,time-t.time,speed ? .75*t.size/speed : Infinity);
      const d=Math.hypot(b.x-t.x-t.vx*dt,(b.y-t.y-t.vy*dt)*aspect)/t.size;
      return {t,i,cost:d+.5*Math.abs(Math.log(b.size/t.size))};
    })).filter(e=>e.cost<.9).sort((a,b)=>a.cost-b.cost);
    const merged=new Set<number>(),blocked=new Set<number>();
    const used=new Set<number>(),assigned=new Map<number,Track>();
    for(const {t,i,cost} of edges){
      if(assigned.has(i)||used.has(t.id)||blocked.has(t.id))continue;
      if(merged.has(i))continue;
      if(edges.some(e=>e.i===i&&e.t!==t&&Math.abs(e.cost-cost)<.06)){
        merged.add(i);
        continue;
      }
      // A tie prevents fallback to a weaker third candidate. Don't retain
      // split boxes as independent predictions against the original track.
      if(edges.some(e=>e.t===t&&e.i!==i&&Math.abs(e.cost-cost)<.06)){
        blocked.add(t.id);
        for(const e of edges)if(e.t===t&&Math.abs(e.cost-cost)<.06)merged.add(e.i);
        continue;
      }
      assigned.set(i,t);used.add(t.id);
    }
    const current=input.map((b,i)=>{
      const t=assigned.get(i),dt=t?Math.max(80,time-t.time):1;
      return {...b,time,id:t?.id??this.next++,vx:t?(b.x-t.x)/dt:0,vy:t?(b.y-t.y)/dt:0};
    });
    const retained=live.filter(t=>!used.has(t.id));
    const selected=retained.findIndex(t=>t.id===this.selected);
    if(selected>0)retained.unshift(...retained.splice(selected,1));
    this.tracks=[...current.filter((_,i)=>!merged.has(i)),...retained].slice(0,12);
    return current;
  }
}
