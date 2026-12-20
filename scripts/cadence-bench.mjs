// Synthetic 60 Hz presentation. Use capture and arrival events independent
// of display refresh. Errors include hold, smoothing and delivery delay.
import {Motion,DisplayMotion} from '../dist/motion.js';
export function simulate(hz,delay,phases=100){
  const errors=[];
  let sum=0,steps=0,maxStep=0;
  for(let i=0;i<phases;i++){
    const motion=new Motion(9/16,true),display=new DisplayMotion();
    const phase=i*2*Math.PI/phases;
    const goal=t=>t<2000?0:100*(Math.sin((t-2000)*.0015+phase)-Math.sin(phase));
    let frame=0,previous=0;
    for(let j=0;j<=8*60;j++){
      const now=j*1000/60;
      while(frame*1000/hz+delay<=now+1e-6){
        const t=frame++*1000/hz;
        const x=goal(t)+.7*Math.sin(t*.07+i);
        motion.push({x:.5-x*.115/63,y:.5,span:.115,yaw:0},t,t+delay);
      }
      const position=display.step(motion.read(now),now,1.15).x*1000;
      if(now>2000){
        const error=Math.abs(position-goal(now)),step=position-previous;
        errors.push(error);
        sum+=error**2;
        steps+=step**2;
        maxStep=Math.max(maxStep,Math.abs(step));
      }
      previous=position;
    }
  }
  errors.sort((a,b)=>a-b);
  const round=x=>Number(x.toFixed(2));
  return {hz,delay,rmsMM:round(Math.sqrt(sum/errors.length)),p95MM:round(errors[Math.ceil(.95*errors.length)-1]),
    rmsStepMM:round(Math.sqrt(steps/errors.length)),maxStepMM:round(maxStep)};
}
if(process.argv[1]?.endsWith('/cadence-bench.mjs'))
  console.table([0,100].flatMap(delay=>[4,5,6,7,15,24,30,60,90].map(hz=>simulate(hz,delay))));
