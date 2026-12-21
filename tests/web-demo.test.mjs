import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {portrait} from './portrait.mjs';

const html=readFileSync('3D-Anything.html','utf8');
const source=html.split('<script>')[1].split('</script>')[0];

test('offline HTML starts camera, locks on, bridges loss and reacquires in the same session',async()=>{
  let t=200,render,frame,closed=0,terminated=0,cameras=0,workerCode='',runs=0;
  let gray=new Uint8Array(256*144);
  let pose;
  const gl=new Proxy({
    getUniformLocation:(_,n)=>n,
    uniform3f:(name,...args)=>{if(name==='eye')pose=args}
  },{get:(target,key)=>target[key]??(()=>true)});
  const elements={},events={};
  const element=id=>elements[id]??={
    clientWidth:960,clientHeight:540,style:{},parentElement:{dataset:{}},
    addEventListener(){},setAttribute(){},remove(){},classList:{add(){},toggle(){},remove(){}},
    getContext:()=>gl,value:id==='gain'||id==='smoothing'?'1':'',
    play(){},pause(){},readyState:4,
    requestVideoFrameCallback(cb){frame=cb;return 1},
    cancelVideoFrameCallback(){frame=null},
  };
  const nav=Array.from({length:7},(_,i)=>element('scene'+i));
  const document={
    hidden:false,body:element('body'),
    getElementById:element,querySelector:s=>s==='script[src]'?null:element(s),
    querySelectorAll:()=>nav,addEventListener:(type,cb)=>events[type]=cb,
    createElement(tag){
      assert.equal(tag,'canvas');
      const surface={getContext:()=>({drawImage(){},getImageData(){
        const data=new Uint8ClampedArray(surface.width*surface.height*4);
        for(let y=0;y<surface.height;y++)for(let x=0;x<surface.width;x++){
          const v=gray[Math.floor(y*144/surface.height)*256+Math.floor(x*256/surface.width)];
          const i=4*(y*surface.width+x);
          data[i]=data[i+1]=data[i+2]=v;data[i+3]=255;
        }
        return {data};
      }})};
      return surface;
    }
  };
  let people=false,stall=false,late,processing=30,delay=200;
  class Worker {
    constructor(){
      this.context={self:{postMessage:data=>this.onmessage({data})},atob};
      runInNewContext(workerCode,this.context);
    }
    postMessage(data){
      runs++;
      if(people){
        this.onmessage({data:{time:data.time,faces:[.3,.7].map(x=>({x,y:.5,size:.16}))}});
        return;
      }
      if(stall){late=()=>this.onerror?.();return}
      t+=processing;
      this.context.self.onmessage({data});
    }
    terminate(){terminated++}
  }
  const track={stop(){closed++},addEventListener(){},removeEventListener(){}};
  const navigator={platform:'MacIntel',mediaDevices:{getUserMedia(){
    cameras++;return Promise.resolve({getTracks:()=>[track]});
  }}};
  const env={
    navigator,document,window:{addEventListener(){}},location:{hostname:''},Worker,
    URL:{createObjectURL(blob){workerCode=blob.data;return 'blob:test'},revokeObjectURL(){}},
    Blob:class {constructor([data]){this.data=data}},
    requestAnimationFrame:cb=>render=cb,performance:{now:()=>t},atob,
    AbortController,setTimeout,clearTimeout,devicePixelRatio:1,
  };
  runInNewContext(source,env);
  assert.equal(element('provider').value,'auto');
  assert.equal(cameras,0);
  await element('start').onclick();
  try{
    assert.equal(cameras,1);
    assert.ok(workerCode.includes('Open Source Computer Vision Library'));
    function step(cx){
      gray.fill(65);
      if(cx!==null)portrait(gray,cx,72,60);
      t+=1000/60;render(t);
      t+=1000/60;frame(t,{captureTime:t-delay});render(t);
    }
    // A genuinely late worker cannot seed a lock, even on a fresh stream.
    processing=230;delay=0;
    for(let i=0;i<6;i++)step(128);
    assert.equal(element('status').textContent,'Finding viewer');
    assert.equal(terminated,0);
    processing=30;delay=200;
    // 200 ms delivery + 30 ms detector time must not look like a slow worker.
    for(let i=0;i<30;i++)step(128);
    assert.equal(element('status').textContent,'Tracking live');
    assert.equal(terminated,0);
    processing=delay=0;
    for(let i=0;i<30;i++)step(128);
    assert.equal(element('status').textContent,'Tracking live');
    for(let i=1;i<=30;i++)step(128+i);
    assert.ok(pose[0]<-.035);
    const previous=pose[0];
    element('hold').onclick();
    for(let i=1;i<=8;i++)step(158-i);
    assert.equal(element('status').textContent,'View held · camera on');
    assert.equal(pose[0],previous);
    element('hold').onclick();
    for(let i=1;i<=8;i++)step(150+i);
    assert.equal(element('status').textContent,'Tracking live');
    for(let i=0;i<12;i++)step(null);
    assert.equal(element('status').textContent,'Holding position');
    assert.ok(Math.abs(pose[0]-previous)<.02);
    for(let i=0;i<24;i++)step(null);
    for(let i=0;i<22;i++)step(95);
    assert.equal(element('status').textContent,'Tracking live');
    assert.ok(pose[0]>.025);
    assert.ok(runs>5&&runs<70);
    const beforeCover=runs;
    for(let i=0;i<103;i++)step(null);
    assert.equal(runs,beforeCover,'covered frames should not start face scans');
    assert.match(element('hint').textContent,/Manual target/);
    for(let i=0;i<30;i++)step(128);
    assert.doesNotMatch(element('hint').textContent,/Manual target/);
    assert.equal(element('status').textContent,'Tracking live');
    // The preview should agree with the SDK between normal slow frames.
    for(let i=0;i<5;i++){
      t+=250;frame();render(t);
      render(t+210);
      assert.equal(element('status').textContent,'Tracking live');
    }
    // A delayed camera frame should not be mistaken for a failed detector.
    t+=3900;
    step(128);
    assert.equal(closed,0);
    assert.equal(terminated,0);
    // Keep receiving video while a single detector job hangs.
    stall=true;
    for(let i=0;i<15;i++)step(128);
    assert.ok(late);
    stall=false;
    for(let i=0;i<110;i++)step(128);
    assert.equal(terminated,1);
    late();
    for(let i=0;i<15;i++)step(128);
    assert.equal(element('status').textContent,'Tracking live');
    assert.equal(cameras,1);
  }finally{
    if(!closed)await element('start').onclick();
  }
  assert.equal(terminated,2);
  assert.equal(closed,1);
  assert.equal(frame,null);

  // The locked preview must not claim to be live after a geometry change.
  element('provider').value='locked';
  element('showPreview').checked=true;
  const video=element('feed');
  video.videoWidth=640;video.videoHeight=360;
  await element('start').onclick();
  try{
    const advance=()=>{t+=50;frame(t,{captureTime:t});render(t)};
    for(let i=0;i<32;i++)advance();
    assert.equal(element('status').textContent,'Tracking live');
    const previousWorker=terminated;
    element('depth').checked=true;
    element('depth').onchange();
    assert.equal(terminated,previousWorker);
    for(let i=0;i<12;i++)advance();
    element('reset').onclick();
    assert.equal(terminated,previousWorker);
    for(let i=0;i<12;i++)advance();
    assert.equal(element('status').textContent,'Tracking live');
    const before=runs;
    video.videoHeight=480;
    advance();
    assert.equal(element('status').textContent,'Click your face or press R');
    assert.match(element('hint').textContent,/press R/);
    assert.equal(runs,before);
    element('reset').onclick();
    assert.doesNotMatch(element('hint').textContent,/press R/);
    advance();
    assert.ok(runs>before);
    const picker=element('pickFace');
    assert.equal(picker.hidden,false);
    let handled=0;
    for(const key of ['ArrowRight','ArrowRight','ArrowDown']){
      picker.onkeydown({key,preventDefault(){handled++},stopPropagation(){}});
    }
    assert.equal(handled,3);
    assert.equal(element('aim').style.left,'60%');
    element('preview').onclick({target:picker,detail:0});
    assert.equal(element('guide').style.left,'60%');
    assert.ok(Math.abs(parseFloat(element('guide').style.top)-55)<.001);
    assert.equal(element('status').textContent,'Finding viewer');
    people=true;
    for(let i=0;i<6;i++)advance();
    assert.equal(element('targets').hidden,false);
    picker.onkeydown({key:'1',preventDefault(){},stopPropagation(){}});
    assert.equal(element('aim').style.left,'30%');
    picker.onkeydown({key:'2',preventDefault(){},stopPropagation(){}});
    assert.equal(element('aim').style.left,'70%');
    t+=750;
    element('preview').onclick({target:picker,detail:0});
    assert.match(element('hint').textContent,/moved/);
    for(let i=0;i<5;i++)advance();
    picker.onkeydown({key:'2',preventDefault(){},stopPropagation(){}});
    element('preview').onclick({target:picker,detail:0});
    assert.equal(element('guide').style.left,'70%');
    assert.equal(element('targets').hidden,true);
    element('showPreview').checked=false;
    element('showPreview').onchange();
    assert.equal(picker.hidden,true);
    assert.equal(cameras,2);
  }finally{
    await element('start').onclick();
  }
});
