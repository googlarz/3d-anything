import {project, type Eye} from './core.js';
import {scene} from './scenes.js';

const MODEL = 5;
const MAX_PIXELS = 1_800_000;

function createPipeline(gl: WebGL2RenderingContext, lighting:string) {
  const program = gl.createProgram();
  if (!program) throw Error('Cannot create WebGL program');
  function attach(type: number, source: string) {
    const shader = gl.createShader(type);
    if (!shader) throw Error('Cannot create WebGL shader');
    try {
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        throw Error(gl.getShaderInfoLog(shader) || 'Shader compilation failed');
      }
      gl.attachShader(program!, shader);
    } finally {
      // Attached shaders remain alive until their program is deleted.
      gl.deleteShader(shader);
    }
  }
  try {
    attach(gl.VERTEX_SHADER, `#version 300 es
      layout(location=0) in vec3 position;
      layout(location=1) in vec3 color;
      uniform mat4 projection;
      uniform vec3 eye;
      uniform vec3 rotation;
      uniform float dive;
      out vec3 tint;
      ${lighting?'out vec3 localPos; out vec3 worldPos;':''}
      void main(){
        tint=color;
        vec3 p=position;
        if(rotation.z>0.){
          vec2 a=vec2(cos(rotation.x),sin(rotation.x));
          vec2 b=vec2(cos(rotation.y),sin(rotation.y));
          p.xz=mat2(a.x,-a.y,a.y,a.x)*p.xz;
          p.yz=mat2(b.x,b.y,-b.y,b.x)*p.yz;
          p*=rotation.z;
        }
        if(dive<0. && p.z>-.25){
          float phase=1.+dive/.54;
          float wing=smoothstep(.06,.24,abs(p.x));
          p.y+=sin(phase*3.141593)*(.048-.142*wing);
          p.z+=dive;
        }
        ${lighting?'localPos=position; worldPos=p;':''}
        gl_Position=projection*vec4(p-eye,1.);
      }`);
    attach(gl.FRAGMENT_SHADER, `#version 300 es
      precision highp float;
      in vec3 tint;
      out vec4 result;
      ${lighting}
      void main(){result=vec4(${lighting?'material(tint)':'tint'},1.);}`);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw Error(gl.getProgramInfoLog(program) || 'Shader link failed');
    }
  } catch (error) {
    gl.deleteProgram(program);
    throw error;
  }
  gl.useProgram(program);
  gl.enable(gl.DEPTH_TEST);
  gl.clearColor(.027,.043,.075,1);
  return {
    program,
    look: lighting?gl.getUniformLocation(program, 'look'):null,
    matrix: gl.getUniformLocation(program, 'projection'),
    dive: gl.getUniformLocation(program, 'dive'),
    eye: gl.getUniformLocation(program, 'eye'),
    rotation: gl.getUniformLocation(program, 'rotation'),
  };
}

// A single slow frame (scene creation, tab resume) should not blur the canvas.
// Reduce by one step after a slow second, recover after four smooth seconds.
export class Resolution {
  private last = NaN;
  private elapsed = 0;
  private frames = 0;
  private slow = 0;
  private smooth = 0;
  private factor = 1;

  sample(time: number, processingMs=0) {
    const dt = time - this.last;
    this.last = time;
    if (!(dt > 0 && dt < 150)) {
      this.slow = this.frames = this.elapsed = this.smooth = 0;
    } else {
      this.elapsed += dt;
      this.frames++;
      if(dt>=32)this.slow++;
      if (this.elapsed >= 1000) {
        const mean = this.elapsed / this.frames;
        const uneven=this.slow>=4 && this.slow/this.frames>=.15;
        this.smooth = !uneven && mean < 18 && processingMs<10 ? this.smooth + 1 : 0;
        if (uneven || mean > 21 || (mean>18 && processingMs>12)) this.factor = Math.max(.75, this.factor - .125);
        if (this.smooth >= 4) {
          this.factor = Math.min(1, this.factor + .125);
          this.smooth = 0;
        }
        this.slow = this.frames = this.elapsed = 0;
      }
    }
    return this.factor;
  }
}

type Mesh = {buffer: WebGLBuffer; count: number};

export function init(canvas: HTMLCanvasElement, opening?:()=>Float32Array, scenery=scene, lighting='') {
  const OPENING = MODEL + 1;
  // Keep the five SDK scene IDs and the imported model slot stable.
  const RONIN=OPENING+1;
  const maxIndex=opening ? (scenery===scene?OPENING:RONIN) : MODEL;
  let lastWideFrame=false;
  const context = canvas.getContext('webgl2', {antialias:true, alpha:false});
  if (!context) throw Error('WebGL 2 unavailable. Enable graphics acceleration to explore.');
  const gl = context;
  let pipeline = createPipeline(gl,lighting);
  const meshes = new Map<number, Mesh>();
  let yaw=0,pitch=0,zoom=1;
  let model: Float32Array | null = null;
  let active: Mesh | undefined;
  let disposed = false, lost = false;
  let resolution = new Resolution(), scale = 1;

  function meshFor(index: number) {
    if (!Number.isInteger(index) || index < 0 || index > maxIndex) return;
    const cached = meshes.get(index);
    if (cached) return cached;
    const data = index === OPENING ? opening?.() : index === MODEL ? model : scenery(index===RONIN?6:index);
    if (!data) return;
    const buffer = gl.createBuffer();
    if (!buffer) return; // A loss event can be queued between frames.
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    const mesh = {buffer, count: data.length / 6};
    meshes.set(index, mesh);
    return mesh;
  }

  let viewportWidth=0, viewportHeight=0;
  let lastX=NaN,lastY=NaN,lastZ=NaN,lastWidth=0,lastHeight=0;
  function onLost(event: Event) {
    event.preventDefault();
    viewportWidth=lastWidth=0;
    lost = true;
    active = undefined;
    meshes.clear(); // All handles are invalid. Rebuild only scenes used after recovery.
  }
  function onRestored() {
    if (disposed || !lost) return;
    pipeline = createPipeline(gl,lighting);
    lastDive=0;
    resolution = new Resolution();
    lost = false;
  }
  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', onRestored);

  let lastDive=0,painted=-1,lastYaw=0,lastPitch=0,lastZoom=1;
  function draw(index: number, p: Eye, time = performance.now(),processingMs=0,skipUnchanged=false,dive=0) {
    if (disposed || lost) return;
    const cw = canvas.clientWidth, ch = canvas.clientHeight;
    if (!cw || !ch) return;
    scale = resolution.sample(time,processingMs) * Math.min(1.5, globalThis.devicePixelRatio || 1,
      Math.sqrt(MAX_PIXELS / (cw * ch)));
    const w = Math.max(1, Math.floor(cw * scale)), h = Math.max(1, Math.floor(ch * scale));
    // Camera capture can continue while the perspective is held or still.
    // Always sample resolution and size before deciding to reuse the frame.
    const wideFrame=index>=OPENING || (scenery!==scene && index<MODEL);
    const samePose=wideFrame===lastWideFrame&&p.x===lastX&&p.y===lastY&&p.z===lastZ&&cw===lastWidth&&ch===lastHeight;
    if(skipUnchanged && active && painted===index && dive===lastDive && samePose &&
       w===viewportWidth && h===viewportHeight && canvas.width===w && canvas.height===h &&
       (index!==MODEL || (yaw===lastYaw && pitch===lastPitch && zoom===lastZoom)))return;
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    if(w!==viewportWidth||h!==viewportHeight){
      gl.viewport(0,0,w,h);
      viewportWidth=w;viewportHeight=h;
    }
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const mesh = meshFor(index);
    if (!mesh){painted=-1;return}
    if (mesh !== active) {
      gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buffer);
      for (const i of [0,1]) {
        gl.enableVertexAttribArray(i);
        gl.vertexAttribPointer(i,3,gl.FLOAT,false,24,i*12);
      }
      active = mesh;
    }
    // Keep projection stable across resolution steps and integer rounding.
    if(!samePose){
      lastWideFrame=wideFrame;
      const width = wideFrame ? Math.min(.81,Math.max(.52,.26*cw/ch),.32*cw/ch) : Math.min(.52, .32*cw/ch);
      gl.uniformMatrix4fv(pipeline.matrix, false, project(p,width,width*ch/cw,.01,20));
      gl.uniform3f(pipeline.eye,p.x,p.y,p.z);
      lastX=p.x;lastY=p.y;lastZ=p.z;lastWidth=cw;lastHeight=ch;
    }
    gl.uniform3f(pipeline.rotation,yaw,pitch,index===MODEL?zoom:0);
    if(dive!==lastDive){
      gl.uniform1f(pipeline.dive,dive);
      lastDive=dive;
    }
    if(pipeline.look!==null)gl.uniform1i(pipeline.look,index===MODEL?0:index>=OPENING?index:index+1);
    gl.drawArrays(gl.TRIANGLES,0,mesh.count);
    painted=index;lastYaw=yaw;lastPitch=pitch;lastZoom=zoom;
  }

  // Keep the source for context restoration. The caller must not mutate it.
  function setModel(data: Float32Array | null) {
    if (disposed) return;
    if (data===model)return;
    if (data && (!data.length || data.length % 18)) throw RangeError('Expected interleaved XYZ RGB triangles');
    const previous = meshes.get(MODEL);
    if (previous) {
      gl.deleteBuffer(previous.buffer);
      meshes.delete(MODEL);
      if (active === previous) active = undefined;
    }
    model = data;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    canvas.removeEventListener('webglcontextlost', onLost);
    canvas.removeEventListener('webglcontextrestored', onRestored);
    if (!lost) {
      for (const mesh of meshes.values()) gl.deleteBuffer(mesh.buffer);
      gl.useProgram(null);
      gl.deleteProgram(pipeline.program);
    }
    active = undefined;
    meshes.clear();
    model = null;
  }

  function orient(x:number,y:number,scale:number){
    if(![x,y,scale].every(Number.isFinite))throw Error('Invalid model pose');
    yaw=x; pitch=y; zoom=Math.min(1.45,Math.max(.25,scale));
  }
  return Object.assign(draw, {dispose, setModel, orient, quality: () => scale});
}
