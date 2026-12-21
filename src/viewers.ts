import type {Face} from './faces.js';
type Track=Face & {id:number;time:number;vx:number;vy:number};

// Session-local geometry only. Never transfer a selected ID on a tie.
export class Viewers {
  private tracks:Track[]=[];
  private next=1;
  selected?:number;
  get selectedLive(){return this.tracks.some(t=>t.id===this.selected)}
  clear(){this.tracks=[];this.selected=undefined}
  update(boxes:Face[],time:number,aspect:number){
    const live=this.tracks.filter(t=>time-t.time<=1200);
    const input=boxes.slice(0,8);
    const edges=live.flatMap(t=>input.map((b,i)=>{
      const dt=Math.min(450,time-t.time);
      const d=Math.hypot(b.x-t.x-t.vx*dt,(b.y-t.y-t.vy*dt)*aspect)/t.size;
      return {t,i,cost:d+.5*Math.abs(Math.log(b.size/t.size))};
    })).filter(e=>e.cost<.9).sort((a,b)=>a.cost-b.cost);
    const used=new Set<number>(),assigned=new Map<number,Track>();
    for(const {t,i,cost} of edges){
      if(assigned.has(i)||used.has(t.id))continue;
      if(edges.some(e=>e.t===t&&e.i!==i&&Math.abs(e.cost-cost)<.06))continue;
      assigned.set(i,t);used.add(t.id);
    }
    const current=input.map((b,i)=>{
      const t=assigned.get(i),dt=t?Math.max(80,time-t.time):1;
      return {...b,time,id:t?.id??this.next++,vx:t?(b.x-t.x)/dt:0,vy:t?(b.y-t.y)/dt:0};
    });
    this.tracks=[...current,...live.filter(t=>!used.has(t.id))].slice(0,12);
    return current;
  }
}
