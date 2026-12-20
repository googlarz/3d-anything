// One simulated hour, no permission prompt, camera frames or real-time waits.
import assert from 'node:assert/strict';
import {Motion,DisplayMotion,TrackingController} from '../dist/index.js';
import {PerspectiveCamera} from 'three';
import {spatialize} from '../dist/sdk.js';
import {getHeapStatistics} from 'node:v8';

assert.ok(global.gc,'Run with node --expose-gc');
const tracking=new TrackingController(),motion=new Motion(9/16,true),display=new DisplayMotion();
const camera=new PerspectiveCamera(65,1,.1,100);
const heap=[];
let frames=0,samples=0,gaps=0,recovered=0,transitions=0;
const off=tracking.onTrackingChange(()=>transitions++);
for(let minute=0;minute<60;minute++){
  const hz=[4,15,30,60,120][minute%5],latency=[0,50,100,150][Math.floor(minute/5)%4];
  motion.reset();display.reset();tracking.begin('face');
  const view=spatialize({camera,width:.52,height:.30});
  let waiting=false,low=Infinity,high=-Infinity;
  for(let i=0;i<60*120;i++){
    const t=i*1000/120;
    if(i%(120/hz)===0){
      const lost=t%10000>=9000;
      const sample=lost?null:{x:.5+.09*Math.sin(t*.004),y:.5,span:.115,yaw:0};
      motion.push(sample,t,t+latency);
      view.push(sample,t,t+latency);
      tracking.frame(!lost,t);
      tracking.recordCaptureDelay(latency);
      tracking.recordFrame(samples%9);
      if(!lost&&waiting)waiting=false;
      if(lost&&!waiting){gaps++;waiting=true}
      samples++;
    }
    const p=display.step(motion.read(t+latency),t+latency);
    assert.ok(Number.isFinite(p.x+p.y+p.z)&&Math.abs(p.x)<.4&&p.z>0);
    if(i%1200<1080){
      low=Math.min(low,p.x);high=Math.max(high,p.x);
    }
    if(i%1200===1079){
      assert.ok(motion.ready&&high-low>.06,'Expected lateral response between gaps');
      if(i>=1200)recovered++;
      low=Infinity;high=-Infinity;
    }
    if(i%1200===1199)assert.equal(tracking.status,'lost');
    if(i%1200===120&&i>=1200)assert.equal(tracking.status,'tracking');
    if(i%120===0){
      camera.aspect=1+t/60000;
      camera.updateProjectionMatrix();
      assert.deepEqual(view.update(t+latency),motion.read(t+latency));
    }
    frames++;
  }
  assert.equal(tracking.captureToCallbackP95Ms,latency);
  assert.equal(tracking.processingP95Ms,8);
  view.dispose();
  assert.ok(Math.abs(camera.projectionMatrix.elements[0]*camera.aspect-1/Math.tan(65*Math.PI/360))<1e-10);
  if(minute%5===4){
    global.gc();heap.push(getHeapStatistics().used_heap_size);
  }
}
off();tracking.dispose();
assert.equal(gaps,360);
assert.equal(recovered,300); // Final gap of each minute ends in a session reset.
const retainedBytes=heap.at(-1)-heap[1];
assert.ok(retainedBytes<8*1024*1024,'Retained heap grew by over 8 MiB after warmup');
console.log({frames,samples,gaps,recovered,transitions,retainedBytes});
