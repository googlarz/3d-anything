import {standoff,gallery,galleryEye,diveOffset,lighting} from './neon.js';
import {TrackingController} from './tracking.js';
import {Motion,DisplayMotion,startBrowser,type Sample} from './index.js';
import {init} from './render.js';
import {readGLB,MAX_GLB_BYTES} from './glb.js';
import {Monitor,Continuity,diagnose} from './monitor.js';

const el=(id:string)=>document.getElementById(id)!;
const canvas=document.querySelector('canvas')!;
const hint=el('hint'),status=el('status'),button=el('start'),stats=el('stats');
const provider=el('provider') as HTMLSelectElement,gain=el('gain') as HTMLInputElement;
const choices=[...document.querySelectorAll<HTMLButtonElement>('nav button')];
const home=()=>({x:0,y:0,z:.6});
const display=new DisplayMotion();
const smoothing=el('smoothing') as HTMLSelectElement;
const depth=el('depth') as HTMLInputElement;
const showPreview=el('showPreview') as HTMLInputElement;
const preview=el('preview'),guide=el('guide'),details=el('details'),error=el('error');
const file=el('file') as HTMLInputElement;
const offlineMessage='Move your pointer or drag to explore. Start camera for offline face tracking.';
const scenes=['Neon Standoff','Event Horizon','Duskmaw','Turbo Sunset','Electric Abyss','Spirit Gates','Crimson Ronin','My model'];
const hold=el('hold'),responsive=el('responsive') as HTMLInputElement;
const reducedMotion=globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
let entered=0,dive=0;
let held=false,lastPose=home();
function holdView(value:boolean){
  held=value;
  hold.textContent=value?'Resume view':'Hold view';
  hold.setAttribute('aria-pressed',String(value));
  if(value)tag('View held · camera on','wait');
}
hold.onclick=()=>{if(session)holdView(!held)};
let motion=new Motion(9/16,true),pointer=home(),index=0;
let session:AbortController|undefined;
let draw:ReturnType<typeof init>|undefined;
let continuity=new Continuity();
let cpuMs=0;
let monitor=new Monitor(),lastFace=-Infinity,everDetected=false,ready=false;
let auto=false,tour=false,changedAt=0,modelLoaded=false,upload=0;
let rotation={x:0,y:0,scale:1};
let drag:{x:number;y:number;id:number}|undefined;
let lastState='';
function tag(text:string,state='ok'){
  if(text===lastState)return;
  status.textContent=lastState=text;
  status.parentElement!.dataset.state=state;
}
function showError(message:string){
  error.textContent=message;
  error.hidden=false;
  hint.textContent=message;
}
error.onclick=()=>error.hidden=true;
const tracking=new TrackingController();
const ui:{targetPolicy?:'locked'|'sticky';tracking:TrackingController;onAspect:(ratio:number)=>void;video:HTMLVideoElement;local:boolean;faceLock:boolean;automatic?:boolean;onFallback?:()=>void;notify:(msg:string)=>void;reset?:()=>void;choose?:(x:number,y:number)=>void}={
  tracking,
  onAspect:ratio=>{
    preview.style.aspectRatio=String(1/ratio);
    if(session){
      motion=cameraMotion();resetGuide();
      if(ui.faceLock&&tracking.status==='lost'){
        tag('Click your face or press R','wait');
        hint.textContent='Player lock · The view changed. Click your face in the preview or press R to search again.';
        showingHelp=true;
      }
    }
  },
  video:el('feed') as HTMLVideoElement,local:false,faceLock:false,
  notify(msg){
    hint.textContent=msg;
    tag(msg.includes('permission')?'Camera permission':msg.includes('MediaPipe')?'Loading model':'Finding viewer','wait');
  }
};
type BridgeWindow = Window & {
  webkit?: {messageHandlers?: {vision?: {postMessage(command:string):void}}};
  receiveVision?: (sample:Sample|null)=>void;
  visionEnded?: ()=>void;
};
const host=window as BridgeWindow;
const bridge=host.webkit?.messageHandlers?.vision;
if(bridge){
  provider.remove(4);provider.remove(3);provider.remove(2);provider.remove(1);
  provider.title='Local Apple Vision';
}else{
  if(!['localhost','127.0.0.1'].includes(location.hostname)||!document.querySelector('script[src]')||!/Mac/.test(navigator.platform))
    provider.remove(0);
  provider.value='auto';
}
function sourceInfo(){
  const local=['local','auto','face','locked'].includes(provider.value);
  el('zoomLabel').hidden=!local;
  el('previewLabel').hidden=provider.value==='mac';
  hint.textContent=provider.value==='local'?'Manual target · Center your face in the guide, then hold still.':
    provider.value==='locked'?'Player lock · After losing the target, click your face or press R to start again.':
    local?offlineMessage:
    provider.value==='web'?'MediaPipe downloads a model from Google and jsDelivr. Camera frames stay here.':
    'Apple Vision · Frames stay on this Mac. Look toward the camera to calibrate.';
}
sourceInfo();
provider.onchange=sourceInfo;
let searchingSince=NaN,showingHelp=false;
function resetGuide(){
  searchingSince=NaN;showingHelp=false;
  guide.style.left=guide.style.top='50%';
  guide.classList.remove('locked');
  lastFace=-Infinity;
  ready=everDetected=false;
}
const picker=el('pickFace'),aim=el('aim');
let aimX=50,aimY=50;
const targets=el('targets');
let shown:typeof tracking.candidates=[];
let nextPreview=0;
let numbered:typeof shown[number]|undefined;
function nearbyTarget(box:typeof shown[number]){
  const ratio=ui.video.videoHeight/ui.video.videoWidth||9/16;
  const near=tracking.candidates.filter(b=>Math.hypot(box.x-b.x,(box.y-b.y)*ratio)<box.size*.17 &&
    Math.abs(b.size/box.size-1)<.25);
  return near.length===1?near[0]:undefined;
}
function refreshTargets(time:number){
  if(picker.hidden||time<nextPreview)return;
  nextPreview=time+100;
  const boxes=tracking.candidates.sort((a,b)=>b.x-a.x);
  if(boxes.length<2){targets.hidden=true;shown=[];return}
  shown=boxes;
  targets.hidden=false;
  for(let i=0;i<8;i++){
    const marker=el('target'+i),box=boxes[i];
    marker.hidden=!box;
    if(box){
      marker.style.left=100*(1-box.x)+'%';
      marker.style.top=100*box.y+'%';
    }
  }
}
function moveAim(x:number,y:number){
  numbered=undefined;
  aimX=Math.max(0,Math.min(100,x));
  aimY=Math.max(0,Math.min(100,y));
  aim.style.left=aimX+'%';
  aim.style.top=aimY+'%';
  picker.setAttribute('aria-label',`Select face at ${aimX}% from left, ${aimY}% from top. Move with arrows and press Enter or Space.`);
}
picker.onkeydown=e=>{
  if(e.ctrlKey||e.altKey||e.metaKey)return;
  if(/^[1-8]$/.test(e.key)&&!picker.hidden&&shown.length){
    e.preventDefault();e.stopPropagation();
    const box=shown[Number(e.key)-1];
    if(box && nearbyTarget(box)){
      moveAim(Math.round(100*(1-box.x)),Math.round(100*box.y));
      numbered=box;
      picker.setAttribute('aria-label','Viewer '+e.key+' of '+shown.length+'. Press Enter to select.');
    }
    return;
  }
  const dx=Number(e.key==='ArrowRight')-Number(e.key==='ArrowLeft');
  const dy=Number(e.key==='ArrowDown')-Number(e.key==='ArrowUp');
  if(!dx&&!dy)return;
  e.preventDefault();e.stopPropagation();
  const step=e.shiftKey?1:5;
  moveAim(aimX+dx*step,aimY+dy*step);
};
function setPreview(){
  preview.hidden=!session||provider.value==='mac';
  preview.classList.toggle('concealed',!showPreview.checked);
  picker.hidden=preview.hidden||!showPreview.checked||!ui.faceLock;
  targets.hidden=true;shown=[];nextPreview=0;
  if(picker.hidden)moveAim(50,50);
}
showPreview.onchange=setPreview;
preview.onclick=e=>{
  if(!session||!ui.choose)return;
  let x=1-aimX/100,y=aimY/100;
  if(e.target!==picker||e.detail!==0){
    const r=preview.getBoundingClientRect();
    if(!r.width||!r.height)return;
    x=1-(e.clientX-r.left)/r.width;
    y=(e.clientY-r.top)/r.height;
  }else if(picker.hidden)return;
  else if(numbered){
    const fresh=nearbyTarget(numbered);
    if(!fresh){
      hint.textContent='Viewer moved. Pick a number again or use the arrow keys.';
      return;
    }
    x=fresh.x;y=fresh.y;
  }
  numbered=undefined;
  targets.hidden=true;shown=[];holdView(false);
  motion.reset();resetGuide();
  guide.style.left=(100-100*x)+'%';
  guide.style.top=(100*y)+'%';
  ui.choose(x,y);
  tag('Finding viewer','wait');
  hint.textContent='Look at the camera and hold still for a moment.';
};
function setTour(value:boolean){
  tour=value;
  changedAt=performance.now();
  el('tour').setAttribute('aria-pressed',String(value));
  el('tour').textContent=value?'Stop tour':'Play all scenes';
}
function autoplay(value:boolean){
  auto=value;
  el('auto').setAttribute('aria-pressed',String(value));
  if(!session)tag(value?'Automatic motion':'Pointer control');
}
function select(i:number,manual=true){
  if(i<0||i>=(modelLoaded?8:7))return;
  if(manual)setTour(false);
  index=i;entered=performance.now();dive=0;
  choices.forEach((b,j)=>b.setAttribute('aria-pressed',String(i===j)));
  choices[i].scrollIntoView?.({behavior:'instant',block:'nearest',inline:'nearest'});
  el('name').textContent=scenes[i];
  el('number').textContent='0'+(i+1)+' / 0'+(modelLoaded?8:7);
  canvas.style.cursor=i===7?'grab':'crosshair';
  if(!session)hint.textContent=i===7?'Drag to rotate. Scroll to zoom. The file stays on this device.':offlineMessage;
}
function advance(amount:number,manual=true){
  const n=modelLoaded?8:7;
  select((index+amount+n)%n,manual);
}
choices.forEach((b,i)=>b.onclick=()=>select(i));
el('next').onclick=()=>advance(1);
el('prev').onclick=()=>advance(-1);
el('tour').onclick=()=>{
  setTour(!tour);
  if(tour&&!session)autoplay(true);
};
el('auto').onclick=()=>{
  const next=!auto;
  if(session)stop();
  setTour(false);
  pointer=home();
  autoplay(next);
};
function cameraMotion(){
  const ratio=ui.video.videoHeight/ui.video.videoWidth||9/16;
  const manual=ui.local&&!ui.faceLock;
  const aspect=provider.value==='mac' ? .75 : ratio;
  return new Motion(aspect,true,manual?undefined:{fixedDepth:ui.local&&!depth.checked});
}
function recenter(force=false){
  holdView(false);
  if(auto)autoplay(false);
  setTour(false);
  if(session)motion=cameraMotion();else motion.reset();
  pointer=home();
  rotation={x:0,y:0,scale:1};
  resetGuide();
  if(session){
    tag('Calibrating','wait');
    if(force||!ui.faceLock||tracking.status!=='tracking')ui.reset?.();
    else hint.textContent='Hold still to recenter the current viewer.';
  }
}
depth.onchange=()=>{
  if(session&&ui.local){
    motion=cameraMotion();ready=false;
    hint.textContent='Hold still to calibrate depth for the current viewer.';
  }
};
el('reset').onclick=()=>recenter();
canvas.onpointerdown=e=>{
  if(index!==7||e.button!==0)return;
  drag={x:e.clientX,y:e.clientY,id:e.pointerId};
  canvas.setPointerCapture(e.pointerId);
  canvas.style.cursor='grabbing';
};
canvas.onlostpointercapture=()=>{drag=undefined;canvas.style.cursor=index===7?'grab':'crosshair'};
canvas.onpointermove=e=>{
  if(index===7&&drag&&drag.id===e.pointerId){
    rotation.x+=(e.clientX-drag.x)*.012;
    rotation.y+=(e.clientY-drag.y)*.012;
    drag.x=e.clientX;drag.y=e.clientY;
    return;
  }
  if(session||tour)return;
  if(auto)autoplay(false);
  const r=canvas.getBoundingClientRect();
  pointer.x=(e.clientX-r.left-r.width/2)/r.width*.34;
  pointer.y=-(e.clientY-r.top-r.height/2)/r.height*.20;
};
canvas.onwheel=e=>{
  if(e.ctrlKey)return;
  if(index===7){
    e.preventDefault();
    rotation.scale=Math.min(1.45,Math.max(.25,rotation.scale*Math.exp(-e.deltaY*.001)));
    return;
  }
  if(session)return;
  autoplay(false);
  e.preventDefault();
  pointer.z=Math.min(.87,Math.max(.39,pointer.z+e.deltaY*.0005));
};
el('debug').onclick=()=>{
  stats.hidden=!stats.hidden;
  if(!stats.hidden)stats.textContent='Measuring…';
  el('debug').setAttribute('aria-pressed',String(!stats.hidden));
};
el('settings').onclick=()=>{
  details.hidden=!details.hidden;
  el('settings').setAttribute('aria-expanded',String(!details.hidden));
  if(!details.hidden)details.scrollIntoView?.({block:'nearest'});
};
async function fullscreen(){
  if(document.fullscreenElement){await document.exitFullscreen();return}
  if(document.body.classList.contains('focus')){document.body.classList.remove('focus');return}
  if(bridge||!document.fullscreenEnabled){document.body.classList.add('focus');return}
  try{await document.body.requestFullscreen()}catch{document.body.classList.add('focus')}
}
el('full').onclick=el('leave').onclick=fullscreen;
gain.oninput=()=>document.querySelector('output')!.value=Math.round(+gain.value*100)+'%';
window.addEventListener('keydown',e=>{
  if(e.altKey||e.ctrlKey||e.metaKey||e.repeat)return;
  if(e.key==='Escape'){error.hidden=true;document.body.classList.remove('focus');return}
  if((e.target as HTMLElement)?.matches?.('input,select,textarea,[contenteditable]'))return;
  if(/^[1-8]$/.test(e.key))select(Number(e.key)-1);
  else if(e.key==='ArrowRight')advance(1);
  else if(e.key==='ArrowLeft')advance(-1);
  else if(e.key.toLowerCase()==='r')recenter(e.shiftKey);
  else if(e.key.toLowerCase()==='h'&&session)holdView(!held);
  else if(e.key.toLowerCase()==='m')el('debug').click();
  else if(e.key.toLowerCase()==='f')void fullscreen();
  else if(e.key===' '&&!(e.target instanceof HTMLButtonElement))el('auto').click();
  else return;
  e.preventDefault();
});

async function openModel(input:File){
  const ticket=++upload;
  error.hidden=true;
  try{
    if(!draw)throw Error('Model preview requires WebGL 2.');
    if(input.size>MAX_GLB_BYTES)throw Error('Choose a GLB up to 32 MiB.');
    const bytes=await input.arrayBuffer();
    if(ticket!==upload)return;
    const model=readGLB(bytes);
    draw.setModel(model.data);
    modelLoaded=true;
    rotation={x:0,y:0,scale:1};
    el('custom').hidden=el('clear').hidden=false;
    scenes[7]=input.name.replace(/\.glb$/i,'')||'My model';
    select(7);
    hint.textContent=model.triangles.toLocaleString()+' triangles · Drag to rotate, scroll to zoom.'+
      (model.simplified?' Static preview without textures or animation.':'');
  }catch(e){if(ticket===upload)showError(e instanceof Error?e.message:'Unable to open model.')}
}
el('load').onclick=()=>file.click();
file.onchange=()=>{
  const selected=file.files?.[0];
  if(selected)void openModel(selected);
  file.value='';
};
el('clear').onclick=()=>{
  upload++;modelLoaded=false;
  el('custom').hidden=el('clear').hidden=true;
  draw?.setModel(null);
  select(index===7?0:index);
};
window.addEventListener('dragover',e=>{
  if(!e.dataTransfer?.types.includes('Files'))return;
  e.preventDefault();el('drop').hidden=false;
});
window.addEventListener('dragleave',e=>{if(!e.relatedTarget)el('drop').hidden=true});
window.addEventListener('drop',e=>{
  e.preventDefault();el('drop').hidden=true;
  const input=e.dataTransfer?.files[0];
  if(input)void openModel(input);
});

function stop(message='Camera off. Move your pointer to look around.'){
  session?.abort();session=undefined;holdView(false);hold.hidden=true;
  setPreview();resetGuide();
  provider.disabled=false;pointer=home();
  button.classList.remove('live');
  el('startLabel').textContent='Start camera';
  hint.textContent=message;
  tag('Pointer control');
}
async function native(push:(s:Sample|null)=>void,signal:AbortSignal){
  if(bridge){
    return new Promise<void>((resolve,reject)=>{
      host.receiveVision=push;
      host.visionEnded=()=>reject(Error('Apple Vision stopped. Check camera permission.'));
      signal.addEventListener('abort',()=>{
        delete host.receiveVision;
        delete host.visionEnded;
        bridge.postMessage('stop');
        resolve();
      },{once:true});
      bridge.postMessage('start');
    });
  }
  const res=await fetch('/native',{method:'POST',headers:{'X-Tracking':'start'},signal});
  if(!res.ok||!res.body)throw Error(res.status===409?'Camera in use.': 'Apple Vision unavailable. Choose Face lock in Settings.');
  const reader=res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf='';
  for(;;){
    const chunk=await reader.read();
    if(chunk.done)throw Error('Apple Vision stopped. Check Camera permissions in System Settings.');
    const lines=(buf+chunk.value).split('\n');
    buf=lines.pop()!;
    if(lines.length)push(JSON.parse(lines[lines.length-1]));
  }
}
button.onclick=async()=>{
  if(session)return stop();
  error.hidden=true;
  autoplay(false);
  session=new AbortController();hold.hidden=false;
  const {signal}=session,mac=provider.value==='mac';
  ui.automatic=provider.value==='auto';
  ui.targetPolicy=provider.value==='locked'?'locked':'sticky';
  ui.faceLock=ui.automatic||provider.value==='face'||ui.targetPolicy==='locked';
  ui.onFallback=()=>{
    if(signal.aborted)return;
    motion=cameraMotion();resetGuide();continuity=new Continuity();
    preview.classList.remove('selectable');preview.title='Manual target';setPreview();
  };
  ui.local=provider.value==='local'||ui.faceLock;
  preview.classList.toggle('selectable',ui.faceLock);
  preview.title=ui.faceLock?'Click a face or focus here, use a viewer number or arrows, then Enter':'Mirrored preview';
  resetGuide();setPreview();
  continuity=new Continuity();
  monitor=new Monitor();
  tag('Starting camera','wait');
  motion=cameraMotion();
  provider.disabled=true;button.classList.add('live');
  el('startLabel').textContent='Stop camera';
  hint.textContent='Allow camera access, then hold still facing the screen.';
  let received=false;
  function push(s:Sample|null,frameTime?:number){
    if(signal.aborted)return;
    received=true;
    const time=performance.now();
    monitor.sample(time,!!s);
    continuity.sample(time,!!s);
    if(ui.faceLock){
      if(s){
        searchingSince=NaN;
        if(showingHelp){
          showingHelp=false;
          hint.textContent=ready?'Move left or right to explore. Click a face in the preview to select it.':'Hold still for a moment.';
        }
      }else if(!Number.isFinite(searchingSince))searchingSince=time;
      else if(!showingHelp && time-searchingSince>3200){
        showingHelp=true;
        hint.textContent=tracking.status==='ambiguous'?'Select your face in the preview or press R to search again.':
          ui.targetPolicy==='locked'?'Player lock · Click your face in the preview or press R to search again.':
            'Face the light and look straight ahead. Still searching? Stop camera, choose Manual target in Settings and restart.';
      }
    }
    if(s){
      lastFace=time;
      everDetected=true;
      if(!mac){
        guide.style.left=(100-100*s.x)+'%';
        guide.style.top=(100*s.y)+'%';
        guide.classList.add('locked');
      }
    }else if(time-lastFace>140)guide.classList.remove('locked');
    motion.push(s&&ui.local&&!ui.faceLock&&!depth.checked?{...s,span:.115}:s,frameTime??time,time);
    if(motion.ready&&!ready){
      ready=true;
      hint.textContent=ui.faceLock?'Move left or right to explore. Click a face in the preview to select it.':
        'Move left or right to look around. Recenter to set a new starting position.';
    }
  }
  function fail(e:unknown){
    if(signal.aborted)return;
    stop();
    tag('Camera stopped','error');
    showError(e instanceof Error?e.message:String(e));
  }
  try{
    if(mac){
      const timeout=setTimeout(()=>{
        if(!received&&!signal.aborted)hint.textContent='No camera frames. Check Terminal camera access in macOS settings.';
      },8000);
      signal.addEventListener('abort',()=>clearTimeout(timeout),{once:true});
      await native(push,signal);
    }else await startBrowser(push,fail,signal,undefined,ui);
  }catch(e){fail(e)}
};
document.addEventListener('visibilitychange',()=>{
  if(document.hidden&&session)stop('Camera stopped while tab was hidden.');
});
window.addEventListener('pagehide',e=>{stop();if(!e.persisted)draw?.dispose()});
canvas.addEventListener('webglcontextlost',()=>tag('Recovering graphics','wait'));
canvas.addEventListener('webglcontextrestored',()=>tag(session?'Resuming camera':'Graphics restored'));
autoplay(!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
function frame(time:number){
  if(!draw)return;
  if(tour&&time-changedAt>9000){advance(1,false);changedAt=time}
  if(auto){
    const t=time*.00088;
    pointer={x:.115*Math.sin(t),y:.045*Math.sin(t*2),z:.6+.07*Math.sin(t*.5)};
  }
  if(session&&ui.faceLock)refreshTargets(time);
  motion.responsive=responsive.checked;
  const target=session?motion.read(time):pointer;
  const k=+gain.value;
  const goal={x:target.x*k,y:target.y*k,z:Math.max(.32,.6+(target.z-.6)*k)};
  const pose=held?lastPose:display.step(goal,time,session?Number(smoothing.value)||1:.72);
  lastPose=pose;
  if(index===7)draw.orient(rotation.x,rotation.y,rotation.scale);
  if(!held)dive=index===2&&!reducedMotion?.matches?diveOffset(time-entered):0;
  draw(index===0?6:index===6?7:index-1,galleryEye(index-1,pose),time,session?cpuMs:0,true,dive);
  if(held)tag('View held · camera on','wait');
  else if(session&&tracking.status==='ambiguous')tag('Select your face or press R','wait');
  else if(session&&everDetected){
    if(ui.targetPolicy==='locked'&&tracking.status==='lost')tag('Click your face or press R','wait');
    else if(time-lastFace>700)tag('Looking for viewer','wait');
    else if(time-lastFace>180&&tracking.status!=='tracking')tag('Holding position','wait');
    else if(!ready)tag('Calibrating','wait');
    else tag(ui.local&&!ui.faceLock?'Manual target':'Tracking live');
  }
  const report=monitor.tick(time);
  if(report)cpuMs=session?tracking.processingP95Ms??0:0;
  if(report&&!stats.hidden){
    const {fps,p95,samples,coverage,gap}=report;
    const total=session?continuity.summary(time):null;
    const processing=tracking.processingP95Ms, delay=tracking.captureToCallbackP95Ms;
    stats.textContent=(session?diagnose(report,cpuMs,delay)+'\n':'')+fps+' FPS · p95 '+p95+' ms'+
      (session?'\n'+samples+' samples/s · '+(coverage??0)+'% valid\nLongest gap '+gap+' ms':'')+
      (total?'\nSession '+total.seconds+'s · '+total.validPercent+'% valid\nMiss runs '+continuity.missingRuns+' · recovered '+continuity.recoveries+' · worst recovery '+continuity.worstRecoveryMs+'ms\nIntervals >200ms '+total.gaps+' · max '+total.longestMs+'ms':'')+
      '\nXYZ cm  '+[pose.x,pose.y,pose.z].map(v=>(v*100).toFixed(1)).join('  ')+
      (session?'\n'+(ui.targetPolicy==='locked'?'Player lock':ui.faceLock?'Face lock':ui.local?'Manual target':provider.value==='mac'?'Apple Vision':'MediaPipe')+
        (tracking.confidence===null?'':' · match '+Math.round(100*tracking.confidence)+'%')+
        (motion.estimatedDistance?' · ~'+Math.round(motion.estimatedDistance*100)+' cm neutral':''):'')+
      (delay===null?'':'\nCapture to callback p95 '+delay.toFixed(1)+' ms')+
      (processing===null?'':'\nFrame processing p95 '+processing.toFixed(1)+' ms')+
      '\nRender scale '+draw.quality().toFixed(2)+'×';
  }
  requestAnimationFrame(frame);
}
try{
  draw=init(canvas,standoff,gallery,lighting);
  frame(performance.now());
}catch(e){showError(String(e));hint.textContent='Enable graphics acceleration to view the 3D scene.'}
