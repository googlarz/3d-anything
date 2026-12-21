import {TrackingController} from './tracking.js';
import { startBrowser } from './browser.js';
import { DisplayMotion, Motion } from './motion.js';
import { init } from './render.js';

export interface ThreeDAnythingElement extends HTMLElement {
  scene: number;
  /** Override the built-in scene with interleaved XYZ/RGB triangles. Pass null to clear. */
  setModel(data: Float32Array | null): void;
  readonly cameraActive: boolean;
  startCamera(): Promise<void>;
  stopCamera(): void;
  recenter(): void;
  reacquire(): void;
  selectTarget(x:number,y:number):boolean;
  readonly tracking: Pick<TrackingController,'candidates'|'status'|'trackingMode'|'lastSeenMs'|'confidence'|'processingP95Ms'|'captureToCallbackP95Ms'|'onTrackingChange'>;
}

declare global {
  interface HTMLElementTagNameMap {
    'three-d-anything': ThreeDAnythingElement;
  }
}

const home = () => ({ x: 0, y: 0, z: 0.6 });
const help = 'Drag or use arrow keys to explore.';
type Draw = ReturnType<typeof init> & { dispose?(): void };
type Capture = {
  tracking: TrackingController;
  onAspect(ratio:number):void;
  video: HTMLVideoElement;
  local: true;
  faceLock:boolean;
  automatic:boolean;
  onFallback():void;
  notify(message: string): void;
  reset?(): void;
  choose?(x:number,y:number):void;
};

/** Safe to import on the server. Call in the browser to upgrade <three-d-anything>. */
export function defineThreeDAnything(): void {
  if (typeof customElements === 'undefined' || customElements.get('three-d-anything')) return;

  class Viewer extends HTMLElement implements ThreeDAnythingElement {
    static observedAttributes = ['scene'];
    private canvas = this.ownerDocument.createElement('canvas');
    private toggle = this.ownerDocument.createElement('button');
    private find = this.ownerDocument.createElement('button');
    private status = this.ownerDocument.createElement('span');
    private preview = this.ownerDocument.createElement('div');
    private lifetime?: AbortController;
    private resize?: ResizeObserver;
    private draw?: Draw;
    private frame?: number;
    private model: Float32Array | null = null;
    private pointer = home();
    private drag?: { id: number; x: number; y: number };
    private tracker = new TrackingController();
    get tracking(){return this.tracker}
    private motion = new Motion(9/16,true);
    private display = new DisplayMotion();
    private capture?: Capture;
    private session?: AbortController;
    private starting?: Promise<void>;

    constructor() {
      super();
      const root = this.attachShadow({ mode: 'open' });
      const style = this.ownerDocument.createElement('style');
      style.textContent = `
        :host { display:block; min-height:220px; height:400px; }
        :host([hidden]), [hidden] { display:none; }
        section { position:relative; height:100%; min-height:inherit; background:#090e1b; color:#edf5ff;
          display:grid; grid-template-rows:minmax(0,1fr) auto; font:14px/1.45 system-ui,sans-serif; }
        canvas { width:100%; height:100%; touch-action:none; cursor:grab; }
        canvas:active { cursor:grabbing; }
        footer { display:flex; flex-wrap:wrap; align-items:center; gap:8px; padding:10px; }
        span { flex:1 1 11rem; }
        button { border:0; border-radius:6px; background:#243045; color:inherit; cursor:pointer;
          font:inherit; padding:9px 13px; }
        button:first-child { background:#a1f2de; color:#091522; }
        button:disabled { opacity:.5; cursor:default; }
        :focus-visible { outline:2px solid #ffc78e; outline-offset:-3px; }
        div { position:absolute; top:10px; right:10px; width:min(30%,160px); pointer-events:none; }
        div[role=button] { pointer-events:auto; cursor:crosshair; }
        video { width:100%; display:block; transform:scaleX(-1); border-radius:6px; }
        div::after { content:''; position:absolute; width:20%; height:28%; left:var(--x,50%); top:var(--y,50%); transform:translate(-50%,-50%); border:1px dashed #a1f2de; }
        div[data-live=true]::after { border-style:solid; }
      `;
      const section = this.ownerDocument.createElement('section');
      const footer = this.ownerDocument.createElement('footer');
      const reset = this.ownerDocument.createElement('button');
      this.canvas.tabIndex = 0;
      this.canvas.setAttribute('aria-label', '3D viewport. Drag or use arrow keys to move. Home recenters.');
      this.status.setAttribute('role', 'status');
      this.preview.hidden = true;
      this.toggle.type = reset.type = 'button';
      this.toggle.textContent = 'Start camera';
      reset.textContent = 'Recenter';
      reset.title = 'Recenter without changing the viewer';
      reset.onclick = () => this.recenter();
      this.find.hidden=true;
      this.find.type='button';
      this.find.textContent='Find again';
      this.find.onclick=()=>this.reacquire();
      this.preview.setAttribute('aria-label','Pick a face. Press 1 to 8 from left to right, or Enter for the center.');
      this.preview.addEventListener('click',e=>{
        if(!this.capture?.choose)return;
        const r=this.preview.getBoundingClientRect();
        if(!r.width||!r.height)return;
        const x=1-(e.clientX-r.left)/r.width,y=(e.clientY-r.top)/r.height;
        if(x>=0&&x<=1&&y>=0&&y<=1)this.selectTarget(x,y);
      });
      this.preview.addEventListener('keydown',e=>{
        if(!this.capture?.choose||e.repeat||e.altKey||e.ctrlKey||e.metaKey)return;
        if(e.key==='Enter'||e.key===' ')this.selectTarget(.5,.5);
        else if(/^[1-8]$/.test(e.key)){
          const box=this.tracker.candidates.sort((a,b)=>b.x-a.x)[Number(e.key)-1];
          if(box)this.selectTarget(box.x,box.y);
          else this.status.textContent='No recent face at this position.';
        }else return;
        e.preventDefault();
      });
      this.tracker.onTrackingChange(({status,trackingMode})=>{
        const face=trackingMode==='face';
        this.preview.tabIndex=face?0:-1;
        this.preview.setAttribute('role',face?'button':'presentation');
        this.preview.setAttribute('data-live',String(status==='tracking'));
        if(status==='searching'||status==='idle'){
          this.preview.style.removeProperty('--x');
          this.preview.style.removeProperty('--y');
        }
        if(!this.session||trackingMode==='off')return;
        const messages={
          idle:help, searching:'Looking for a viewer', confirming:'Confirming viewer',
          tracking:this.motion.ready?'Camera on · local motion':'Hold still to calibrate',
          uncertain:'Holding position', recovering:'Recovering the viewer',
          ambiguous:'Choose your face in the preview or press Find again.',
          lost:face?'Viewer lost. Pick your face or press Find again.':'Target lost. Press Find again.'
        };
        this.status.textContent=messages[status];
      });
      this.toggle.onclick = () => {
        if (this.session) this.stopCamera();
        else void this.startCamera().catch(() => { /* displayed in the status region */ });
      };
      footer.append(this.toggle, reset, this.find, this.status);
      section.append(this.canvas, this.preview, footer);
      root.append(style, section);
    }

    get scene() {
      const value = Number(this.getAttribute('scene'));
      return Number.isInteger(value) && value >= 0 && value <= 4 ? value : 0;
    }
    set scene(value: number) { this.setAttribute('scene', String(value)); }
    attributeChangedCallback() { this.invalidate(); }

    setModel(data: Float32Array | null) {
      if (data !== null && (!(data instanceof Float32Array) || !data.length || data.length % 18)) {
        throw new RangeError('Expected interleaved XYZ RGB triangles');
      }
      this.draw?.setModel(data);
      this.model = data;
      this.invalidate();
    }

    connectedCallback() {
      if (this.lifetime) return;
      this.lifetime = new AbortController();
      const { signal } = this.lifetime;
      const canvas = this.canvas;
      const doc = this.ownerDocument;
      const pause = () => {
        this.stopCamera();
        this.cancelFrame();
      };
      doc.addEventListener('visibilitychange', () => doc.hidden ? pause() : this.invalidate(), { signal });
      doc.defaultView?.addEventListener('pagehide', pause, { signal });
      doc.defaultView?.addEventListener('pageshow', () => this.invalidate(), { signal });
      canvas.addEventListener('webglcontextlost', e => {
        e.preventDefault();
        pause();
        this.release();
        this.status.textContent = 'Graphics paused. Waiting for WebGL to recover.';
      }, { signal });
      canvas.addEventListener('webglcontextrestored', () => this.initialize(), { signal });
      canvas.addEventListener('pointerdown', e => {
        if (this.session || e.button !== 0 || this.drag) return;
        canvas.setPointerCapture(e.pointerId);
        this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
      }, { signal });
      canvas.addEventListener('pointermove', e => {
        const d = this.drag;
        if (!d || d.id !== e.pointerId) return;
        const rect = canvas.getBoundingClientRect();
        this.move((e.clientX - d.x) * .34 / Math.max(1, rect.width),
          (d.y - e.clientY) * .2 / Math.max(1, rect.height));
        d.x = e.clientX;
        d.y = e.clientY;
      }, { signal });
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
        canvas.addEventListener(type, e => {
          if (e.pointerId === this.drag?.id) this.drag = undefined;
        }, { signal });
      }
      canvas.addEventListener('keydown', e => {
        if (this.session || e.altKey || e.ctrlKey || e.metaKey) return;
        switch (e.key) {
          case 'ArrowLeft': this.move(-.02, 0); break;
          case 'ArrowRight': this.move(.02, 0); break;
          case 'ArrowUp': this.move(0, .02); break;
          case 'ArrowDown': this.move(0, -.02); break;
          case 'Home': this.recenter(); break;
          default: return;
        }
        e.preventDefault();
      }, { signal });
      this.resize = new ResizeObserver(() => this.invalidate());
      this.resize.observe(canvas);
      this.initialize();
    }

    disconnectedCallback() {
      this.lifetime?.abort();
      this.lifetime = undefined;
      this.resize?.disconnect();
      this.resize = undefined;
      this.stopCamera();
      this.cancelFrame();
      this.release();
    }

    private initialize() {
      try {
        this.draw = init(this.canvas);
        if (this.model) this.draw.setModel(this.model);
        this.toggle.disabled = false;
        this.status.textContent = help;
        this.invalidate();
      } catch (error) {
        this.toggle.disabled = true;
        this.status.textContent = String(error);
      }
    }

    private release() {
      this.draw?.dispose?.();
      this.draw = undefined;
      this.toggle.disabled = true;
    }

    private move(dx: number, dy: number) {
      this.pointer.x = Math.min(.17, Math.max(-.17, this.pointer.x + dx));
      this.pointer.y = Math.min(.1, Math.max(-.1, this.pointer.y + dy));
      this.invalidate();
    }

    private cancelFrame() {
      if (this.frame !== undefined) cancelAnimationFrame(this.frame);
      this.frame = undefined;
    }

    // Static scenes sleep between input events. Camera motion needs display-rate smoothing.
    private invalidate() {
      if (this.frame !== undefined || !this.draw || this.ownerDocument.hidden) return;
      this.frame = requestAnimationFrame(time => {
        this.frame = undefined;
        const pose = this.session ? this.display.step(this.motion.read(time), time, 1.15) : this.pointer;
        this.draw?.(this.model ? 5 : this.scene, pose, time, 0, !!this.session);
        if (this.session) this.invalidate();
      });
    }

    get cameraActive() { return !!this.capture?.video.srcObject; }

    startCamera(): Promise<void> {
      if (this.starting) return this.starting;
      if (!this.draw || !this.lifetime || this.ownerDocument.hidden) {
        return Promise.reject(Error('Camera requires a connected, visible viewer with WebGL 2.'));
      }
      const session = this.session = new AbortController();
      this.recenter();
      this.toggle.textContent = 'Stop camera';
      // A late permission response for an old session must never detach a new stream.
      const video = this.ownerDocument.createElement('video');
      video.setAttribute('aria-hidden', 'true');
      this.preview.replaceChildren(video);
      this.find.hidden=false;
      this.preview.hidden = false;
      const capture: Capture = this.capture = {
        video, tracking:this.tracker,
        onAspect:ratio=>{this.motion=new Motion(ratio,true)},
        local: true, faceLock:true,automatic:true,onFallback:()=>this.motion.reset(),
        notify: message => {
          if (!session.signal.aborted) this.status.textContent = message;
        },
      };
      const fail = (error: Error) => {
        if (session.signal.aborted) return;
        this.stopCamera();
        this.status.textContent = error.message + ' ' + help;
      };
      this.starting = startBrowser((sample,time) => {
        if (session.signal.aborted) return;
        if(sample && capture.faceLock){
          this.preview.style.setProperty('--x',(1-sample.x)*100+'%');
          this.preview.style.setProperty('--y',sample.y*100+'%');
        }
        // Keep depth fixed, as changes to patch scale can also indicate head rotation.
        this.motion.push(sample && { ...sample, span: .115 }, time, performance.now());
        if (sample && this.tracker.status==='tracking' && this.motion.ready && this.status.textContent !== 'Camera on · local motion') {
          this.status.textContent = 'Camera on · local motion';
        }
      }, fail, session.signal, undefined, capture).then(() => {
        if (session.signal.aborted) throw new DOMException('Camera start cancelled', 'AbortError');
      }, error => {
        fail(error);
        throw error;
      });
      return this.starting;
    }

    stopCamera() {
      const previous = this.session;
      this.session = this.starting = this.capture = undefined;
      this.find.hidden=true;
      this.preview.replaceChildren();
      this.preview.hidden = true;
      this.toggle.textContent = 'Start camera';
      if (this.draw) this.status.textContent = help;
      this.recenter();
      previous?.abort();
    }

    selectTarget(x:number,y:number){
      if(!Number.isFinite(x)||!Number.isFinite(y)||x<0||x>1||y<0||y>1)
        throw RangeError('Expected normalized video coordinates');
      if(!this.capture?.choose||this.tracker.trackingMode!=='face')return false;
      this.recenter();
      this.capture.choose(x,y);
      return true;
    }

    reacquire(){
      this.recenter();
      this.tracker.reacquire();
    }

    recenter() {
      this.drag = undefined;
      this.pointer = home();
      this.motion.reset();
      if(this.session&&this.tracker.status==='tracking')this.status.textContent='Hold still to calibrate';
      this.display = new DisplayMotion();
      this.invalidate();
    }
  }

  customElements.define('three-d-anything', Viewer);
}
