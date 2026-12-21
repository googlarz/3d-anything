import {depthGPU} from './depth-gpu.js';
import {createController,type Controller,type View} from './dom.js';

type Source=HTMLImageElement|HTMLCanvasElement|ImageBitmap;
export interface DepthOptions{
  image:Source;
  depth:Source;
  controller?:Controller;
  /** Maximum displacement as a fraction of image width. Default 3%. */
  strength?:number;
  invert?:boolean;
  maxWidth?:number;
  renderer?:'auto'|'cpu';
}

function size(source:Source){
  const w='naturalWidth' in source?source.naturalWidth:source.width;
  const h='naturalHeight' in source?source.naturalHeight:source.height;
  if(!w||!h)throw Error('Decode both images before creating the depth view');
  return {w,h};
}

// Inverse sampling avoids holes. Bilinear colour keeps subpixel motion smooth.
export function warp(src:Uint8ClampedArray,map:Float32Array,out:Uint8ClampedArray,w:number,h:number,dx:number,dy:number){
  for(let y=0,i=0;y<h;y++)for(let x=0;x<w;x++,i++){
    const u=Math.max(0,Math.min(w-1,x+dx*map[i]));
    const v=Math.max(0,Math.min(h-1,y+dy*map[i]));
    const l=u|0,t=v|0,fx=u-l,fy=v-t;
    const a=4*(t*w+l),b=l===w-1?a:a+4,row=t===h-1?0:w*4;
    for(let k=0;k<4;k++){
      const top=src[a+k]+fx*(src[b+k]-src[a+k]);
      const bottom=src[a+k+row]+fx*(src[b+k+row]-src[a+k+row]);
      out[4*i+k]=top+fy*(bottom-top);
    }
  }
}

export function depthView(canvas:HTMLCanvasElement,options:DepthOptions){
  const {image,depth,strength=.03,maxWidth=720,invert=false}=options;
  const source=size(image),mask=size(depth);
  if(Math.abs(source.w*mask.h/(source.h*mask.w)-1)>.01)throw Error('Depth and colour aspect ratios must match');
  if(!(maxWidth>=1&&maxWidth<=4096&&strength>=0&&strength<=.25))throw RangeError('Invalid depth settings');
  const scale=Math.min(1,maxWidth/source.w,4096/source.h,Math.sqrt(1000000/(source.w*source.h)));
  const w=Math.max(1,Math.floor(source.w*scale)),h=Math.max(1,Math.floor(source.h*scale));
  const scratch=document.createElement('canvas');
  scratch.width=w;scratch.height=h;
  const read=scratch.getContext('2d',{willReadFrequently:true});
  const ctx=canvas.getContext('2d');
  if(!read||!ctx)throw Error('Depth view needs Canvas 2D');
  read.drawImage(image,0,0,w,h);
  const original=read.getImageData(0,0,w,h);
  read.clearRect(0,0,w,h);
  read.drawImage(depth,0,0,w,h);
  const depthPixels=read.getImageData(0,0,w,h);
  const pixels=depthPixels.data;
  let gpu=options.renderer==='cpu'||w*h<65536?undefined:depthGPU(w,h,original,depthPixels);
  let map:Float32Array|undefined;
  canvas.width=w;canvas.height=h;
  const controller=options.controller??createController(canvas);
  let lastX=NaN,lastY=NaN;
  function paint({x,y}:View){
    const dx=x/.12*w*strength,dy=-y/.09*w*strength;
    if(lastX===dx&&lastY===dy)return;
    lastX=dx;lastY=dy;
    if(gpu){
      const sign=invert?-1:1;
      if(gpu.draw(ctx!,dx*sign,dy*sign))return;
      gpu.dispose();
      gpu=undefined;
    }
    if(dx===0&&dy===0){
      ctx!.putImageData(original,0,0);
      return;
    }
    // Allocate only on CPU fallback. Once unpacked, the depth snapshot
    // doubles as output storage and never needs to be uploaded again.
    if(!map){
      map=new Float32Array(w*h);
      for(let i=0;i<map.length;i++)map[i]=(pixels[4*i]/255-.5)*(invert?-2:2);
    }
    warp(original.data,map,pixels,w,h,dx,dy);
    ctx!.putImageData(depthPixels,0,0);
  }
  let disposed=false;
  const off=controller.subscribe(paint);
  return {controller,get renderer(){return gpu?'webgl2':'cpu'},start:controller.start,stop:controller.stop,recenter:controller.recenter,reacquire:controller.reacquire,
    get candidates(){return disposed?[]:controller.candidates},
    selectTarget:(x:number,y:number)=>!disposed&&controller.selectTarget(x,y),
    dispose(){disposed=true;off();gpu?.dispose();gpu=undefined;if(!options.controller)controller.dispose()}};
}
