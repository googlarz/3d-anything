import {Motion, DisplayMotion} from '../dist/motion.js';
// Compare presentation paths under a deterministic 60 Hz render clock. No
// hardware or end-to-end delay is inferred from this filter-only benchmark.
export function run(continuous,Hz=30,frequency=.6,noise=.0007,smoothing=1,latency=0,adaptive=false,responsive=false){
  const motion=new Motion(9/16,continuous),display=new DisplayMotion();
  motion.responsive=responsive;
  let next=0,seed=43;
  const goal=t=>t<1000?0:.088*Math.sin((t-1000)/1000*frequency*2*Math.PI);
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296-.5)*2;
  const values=[];
  for(let i=0;i<60*15;i++){
    const t=i*1000/60;
    if(t+.0001>=next+latency){
      const capture=t-latency;
      const x=goal(capture)+random()*noise;
      motion.push({x:.5-x*.115/.063,y:.5,span:.115,yaw:0},capture,adaptive?t:capture);
      next+=1000/Hz;
    }
    const p=display.step(motion.read(t),t,smoothing);
    values.push(p.x);
  }
  let best=Infinity,lag=0;
  for(let delay=0;delay<=400;delay++){
    let sq=0;
    for(let i=120;i<values.length;i++)sq+=(goal(i*1000/60-delay)-values[i])**2;
    if(sq<best){best=sq;lag=delay}
  }
  let curvature=0;
  for(let i=120;i<values.length;i++)curvature+=(values[i]-2*values[i-1]+values[i-2])**2;
  const rms=q=>+(1000*Math.sqrt(q/(values.length-120))).toFixed(3);
  return {Hz,frequency,continuous,smoothing,lagMs:lag,rmseMM:rms(best),roughnessMM:rms(curvature)};
}
if(process.argv[1]?.endsWith('/motion-bench.mjs')){
  const rows=[];
  for(const Hz of [15,24,30,60])for(const frequency of [0,.6,1.1])
    for(const mode of [false,true])rows.push(run(mode,Hz,frequency,.0007,mode?1.15:1));
  console.table(rows);
}
