import { CASCADE } from './cascade.js';

/** Face centre in frame coordinates, side length as a fraction of frame width. */
export type Face = { x: number; y: number; size: number };

const WINDOW = 20;
// Bound pyramid cost and integral image storage on larger frames.
const LIMIT = 216;
const STRIDE = LIMIT + 1;
const TREE = 32; // four control/leaf entries, two nodes of 14 entries

// Decode once per worker. Convert all rectangle corners to offsets in a
// fixed-stride integral image so that scaling requires no changes to the model.
function unpack() {
  const raw = Uint8Array.from(atob(CASCADE), c => c.charCodeAt(0));
  const view = new DataView(raw.buffer);
  let cursor = 0;
  const byte = () => raw[cursor++];
  function float() {
    const value = view.getFloat32(cursor, true);
    cursor += 4;
    return value;
  }
  const stages = byte();
  const ends = new Uint32Array(stages);
  const thresholds = new Float32Array(stages);
  const trees = new Float32Array(1047 * TREE);
  let i = 0;
  for (let stage = 0; stage < stages; stage++) {
    const count = byte();
    thresholds[stage] = float();
    for (let n = 0; n < count; n++) {
      trees[i++] = byte();
      for (let leaf = 0; leaf < 3; leaf++) trees[i++] = float();
      for (let node = 0; node < 2; node++) {
        trees[i++] = float();
        for (let r = 0; r < 3; r++) {
          const packed = byte() | byte() << 8 | byte() << 16;
          const start = (packed & 31) + STRIDE * ((packed >> 5) & 31);
          const dx = (packed >> 10) & 31, dy = STRIDE * ((packed >> 15) & 31);
          trees[i++] = start;
          trees[i++] = start + dx;
          trees[i++] = start + dy;
          trees[i++] = start + dx + dy;
          if (r === 1) trees[i++] = packed >> 20;
        }
      }
    }
    ends[stage] = i;
  }
  if (cursor !== raw.length || i !== trees.length) throw Error('Invalid cascade data');
  return { ends, thresholds, trees };
}

let model: ReturnType<typeof unpack> | undefined;

function feature(a: Int32Array, p: number, t: Float32Array, i: number) {
  // Features are either -A + weight * B or -A + 2 * B + 2 * C.
  const base = a[p + (t[i+1] | 0)] - a[p + (t[i+2] | 0)] - a[p + (t[i+3] | 0)] + a[p + (t[i+4] | 0)];
  const inner = a[p + (t[i+5] | 0)] - a[p + (t[i+6] | 0)] - a[p + (t[i+7] | 0)] + a[p + (t[i+8] | 0)];
  const other = t[i+13] ? a[p + (t[i+10] | 0)] - a[p + (t[i+11] | 0)] - a[p + (t[i+12] | 0)] + a[p + (t[i+13] | 0)] : 0;
  return inner * t[i+9] + 2 * other - base;
}

function passes(a: Int32Array, p: number, norm: number, cascade: ReturnType<typeof unpack>) {
  const { ends, thresholds, trees: t } = cascade;
  let i = 0;
  for (let stage = 0; stage < ends.length; stage++) {
    let score = 0;
    for (; i < ends[stage]; i += TREE) {
      const left = feature(a, p, t, i+4) < t[i+4] * norm;
      if (left === (t[i] === 1)) {
        score += t[feature(a, p, t, i+18) < t[i+18] * norm ? i+2 : i+3];
      } else score += t[i+1];
    }
    if (score < thresholds[stage]) return false;
  }
  return true;
}

type Cluster = Face & { votes: number };

// Merge nearby hits across scales. Keep measurements in pixels until the last step.
function vote(groups: Cluster[], x: number, y: number, size: number) {
  for (const g of groups) {
    if (size > 1.55 * g.size || Math.abs(g.x-x) > .25 * g.size || Math.abs(g.y-y) > .25 * g.size) continue;
    const k = 1 / ++g.votes;
    g.x += (x - g.x) * k;
    g.y += (y - g.y) * k;
    g.size += (size - g.size) * k;
    return;
  }
  groups.push({ x, y, size, votes: 1 });
}

/** Reusable CPU-only frontal face detector for small, unmirrored grayscale frames. */
export class Faces {
  private sums = new Int32Array(STRIDE * STRIDE);
  // Squared intensities of a white 216 x 216 frame fit unsigned 32-bit sums.
  private squares = new Uint32Array(STRIDE * STRIDE);
  private column = new Uint16Array(LIMIT);
  private fraction = new Float32Array(LIMIT);

  private integral(gray: Uint8Array, width: number, height: number, w: number, h: number, left:number, top:number, right:number, bottom:number) {
    const { sums, squares, column, fraction } = this;
    const sx = width / w, sy = height / h;
    for (let x = left; x < right; x++) {
      const px = (x + .5) * sx - .5;
      column[x] = Math.min(px, width - 2);
      fraction[x] = px - column[x];
    }
    // Build only the union of candidate windows. Reset both boundaries
    // because previous pyramid levels share these buffers.
    const base=top*STRIDE;
    sums.fill(0,base+left,base+right+1);
    squares.fill(0,base+left,base+right+1);
    for (let y = top; y < bottom; y++) {
      const py = (y + .5) * sy - .5;
      const iy = Math.min(py | 0, height - 2);
      const fy = py - iy;
      let sum = 0, square = 0, p = (y + 1) * STRIDE + left;
      sums[p]=squares[p]=0;
      for (let x = left; x < right; x++) {
        const i = iy * width + column[x], j = i + width, fx = fraction[x];
        const u = gray[i] + fx * (gray[i+1] - gray[i]);
        const v = gray[j] + fx * (gray[j+1] - gray[j]);
        const value = (u + fy * (v - u) + .5) | 0;
        sum += value;
        square += value * value;
        p++;
        sums[p] = sums[p - STRIDE] + sum;
        squares[p] = squares[p - STRIDE] + square;
      }
    }
  }

  detect(gray: Uint8Array, width: number, height: number, region?:Face): Face[] {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
        width > 65535 || height > 65535 || gray.length !== width * height) {
      throw new RangeError('Expected a packed grayscale frame with valid dimensions');
    }
    const cascade = model ??= unpack();
    const groups: Cluster[] = [];
    const { sums: a, squares: b } = this;
    const side = WINDOW - 2, down = side * STRIDE, area = side * side;
    const start = Math.max(1, width / LIMIT, height / LIMIT);
    for (let scale = start; ; scale *= 1.14) {
      const w = Math.round(width / scale), h = Math.round(height / scale);
      if (w < WINDOW || h < WINDOW) break;
      if(region && (WINDOW/w<region.size*.55 || WINDOW/w>region.size*1.7))continue;
      const step = scale < 3.5 * start ? 2 : 1;
      // Keep the full-frame grid alignment across region boundaries.
      const r=region?region.size*.85:1;
      const startAt=(n:number)=>Math.max(0,Math.ceil((n-10)/step)*step);
      const x0=region?startAt((region.x-r)*w):0,y0=region?startAt(region.y*h-r*w):0;
      const x1=region?Math.min(w-WINDOW,(region.x+r)*w-10):w-WINDOW;
      const y1=region?Math.min(h-WINDOW,region.y*h+r*w-10):h-WINDOW;
      if(x0>x1 || y0>y1)continue;
      this.integral(gray,width,height,w,h,x0,y0,Math.floor(x1)+WINDOW,Math.floor(y1)+WINDOW);
      for (let y = y0; y <= y1; y += step) {
        for (let x = x0; x <= x1; x += step) {
          const p = y * STRIDE + x, q = p + STRIDE + 1;
          // Normalize by the inner 18x18 patch, excluding the one-pixel border.
          const sum = a[q] - a[q+side] - a[q+down] + a[q+down+side];
          const square = b[q] - b[q+side] - b[q+down] + b[q+down+side];
          const variance = area * square - sum * sum;
          if (variance < 64 * area * area || !passes(a, p, Math.sqrt(variance), cascade)) continue;
          vote(groups, (x + 10) * width / w, (y + 10) * height / h, WINDOW * width / w);
        }
      }
    }
    groups.sort((a, b) => b.votes - a.votes);
    const selected: Face[] = [];
    for (const g of groups) {
      if (g.votes < 3) break;
      if (selected.some(f => Math.hypot(f.x - g.x, f.y - g.y) < .4 * Math.max(f.size, g.size))) continue;
      selected.push(g);
    }
    return selected.map(f => ({ x: f.x / width, y: f.y / height, size: f.size / width }));
  }
}

/** In a worker, retry at oblique angles only when a frontal scan misses.
 * Transform accepted centres back to the original, unmirrored frame.
 */
export class TiltAwareFaces {
  private detector=new Faces();
  private rotated=new Uint8Array(0);
  private direction=1;
  private wide=false;

  detect(gray:Uint8Array,w:number,h:number,region?:Face):Face[]{
    if(region){
      const local=this.detector.detect(gray,w,h,region);
      if(local.length===1 && Math.hypot(local[0].x-region.x,(local[0].y-region.y)*h/w)<region.size*.35)return local;
    }
    const primary=this.detector.detect(gray,w,h);
    if(primary.length||w<32||h<32)return primary;
    if(this.rotated.length!==gray.length)this.rotated=new Uint8Array(gray.length);
    for(const direction of [this.direction,-this.direction]){
      const angle=direction*(this.wide?Math.PI/4:Math.PI/8);
      const c=Math.cos(angle),s=Math.sin(angle);
      const cx=(w-1)/2,cy=(h-1)/2;
      for(let y=0;y<h;y++){
        let px=cx-c*cx-s*(y-cy),py=cy-s*cx+c*(y-cy);
        for(let x=0;x<w;x++,px+=c,py+=s){
          const idx=y*w+x;
          if(px<0||py<0||px>=w-1||py>=h-1){this.rotated[idx]=90;continue}
          const i=(py|0)*w+(px|0),fx=px%1,fy=py%1;
          const a=gray[i]+fx*(gray[i+1]-gray[i]);
          const b=gray[i+w]+fx*(gray[i+w+1]-gray[i+w]);
          this.rotated[idx]=Math.round(a+fy*(b-a));
        }
      }
      const hits=this.detector.detect(this.rotated,w,h);
      if(hits.length){
        this.direction=direction;
        return hits.map(({x,y,size})=>({
          x:.5+c*(x-.5)-s*(y-.5)*h/w,
          y:.5+s*(x-.5)*w/h+c*(y-.5),size
        })).filter(f=>f.x>0&&f.x<1&&f.y>0&&f.y<1);
      }
    }
    // Alternate tilt ranges after a miss without adding scans per frame.
    this.wide=!this.wide;
    return [];
  }
}
