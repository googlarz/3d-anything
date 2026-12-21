import type { Sample } from './motion.js';

const width = 160, height = 90;
const minScale = 0.65, maxScale = 1.55;
const points = 17 * 13;
type Match = { x: number; y: number; scale: number; score: number; angle?: number };

// Precompute the small, sparse sampling stencil for the integer search.
// The final score always uses all points with bilinear interpolation.
function stencil(scale: number, angle: number) {
  const c = scale*Math.cos(angle), s = scale*Math.sin(angle);
  const offsets = new Int16Array(9 * 7);
  let k = 0;
  for (let j = -12; j <= 12; j += 4) for (let i = -16; i <= 16; i += 4) {
    offsets[k++] = Math.round(j*c + i*s) * width + Math.round(i*c - j*s);
  }
  return offsets;
}

function peak(left: number, center: number, right: number) {
  const curvature = 2 * center - left - right;
  if (center > 0.99999 || left <= -1 || right <= -1 || curvature < 0.0001) return 0;
  return Math.max(-0.5, Math.min(0.5, (right - left) / (2 * curvature)));
}

function normalize(values: Float32Array) {
  let total = 0, power = 0;
  for (const v of values) total += v;
  const mean = total / values.length;
  for (let i = 0; i < values.length; i++) {
    values[i] -= mean;
    power += values[i] ** 2;
  }
  if (power < 36 * values.length) return false;
  const factor = 1 / Math.sqrt(power);
  for (let i = 0; i < values.length; i++) values[i] *= factor;
  return true;
}

// The original template stays fixed to avoid drifting onto the background.
// Tracks a textured region, not facial landmarks or identity.
export class Patch {
  private reference = new Float32Array(points);
  private sparse = new Float32Array(9 * 7);
  get quality(){return Math.max(0,Math.min(1,this.last.score))}
  private initialized = false;
  private distractors = new Uint8Array(width*height);
  private tileMean = new Float32Array(4);
  private tilePower = new Float32Array(4);
  private tileRefs = Array.from({length: 4}, () => new Float32Array(48));
  private tileOffsets = new Int16Array(48);
  private last: Match;

  constructor(centerX = 80, centerY = 45) {
    const x = Math.max(16, Math.min(142, Math.round(centerX)));
    const y = Math.max(12, Math.min(76, Math.round(centerY)));
    this.last = { x, y, scale: 1, score: 1 };
  }
  private pending?: Match;
  private dx=0;
  private dy=0;
  private lost = 0;
  private lostPreview?: Uint8Array;
  private lastSweep = -1;
  private quietFrame = false;

  // Sample a coarse thumbnail only while tracking is lost. A visible change
  // can trigger the next search early. It never counts as a face match.
  private searchDue(gray:Uint8Array,earlySearch:boolean){
    if(!this.lostPreview)this.lostPreview=new Uint8Array(width*height/16);
    let changed=0,i=0;
    for(let y=0;y<height-2;y+=4)for(let x=0;x<width;x+=4){
      const value=gray[y*width+x];
      if(Math.abs(this.lostPreview[i]-value)>14)changed++;
      this.lostPreview[i++]=value;
    }
    // Slow video may leave only two frames before expiry. Use the first
    // for a candidate, still requiring a second frame to confirm a jump.
    if(earlySearch && !this.lost)return true;
    const age=this.lost-this.lastSweep;
    const returned=this.quietFrame && changed>i*.035;
    this.quietFrame=changed<=i*.035;
    // Skip repeated full-image sweeps on unchanged occluders. A returning
    // target still triggers the immediate search below.
    const interval=this.quietFrame&&this.lastSweep>=0?12:3;
    // At 5 Hz the second miss is the last chance to get a candidate
    // confirmed within 700 ms. Keep the third-frame sweep on schedule if
    // this change was only the occluder moving.
    if(this.lost===1 && !this.pending && (earlySearch || changed>i*.25) && !this.quietFrame){
      if(!earlySearch)this.lastSweep=this.lost;
      return true;
    }
    if(age>=interval || (age>=1 && this.lost>=1 && returned && !this.pending)){
      this.lastSweep=this.lost;
      return true;
    }
    return false;
  }
  private offsets = new Map<number, Int16Array>();

  private capture(gray: Uint8Array) {
    let n = 0, k = 0;
    for (let j = -12; j <= 12; j += 2) for (let i = -16; i <= 16; i += 2) {
      const v = gray[(this.last.y + j) * width + this.last.x + i];
      this.reference[n++] = v;
      if (j % 4 === 0 && i % 4 === 0) this.sparse[k++] = v;
    }
    if (!normalize(this.reference) || !normalize(this.sparse)) return false;
    // Leave out the central row and column, so an uncovered eye cannot
    // contribute to both sides of the occlusion check.
    for (let tile = 0; tile < 4; tile++) {
      let sum = 0, sq = 0;
      const start = (tile & 1) * 9 + (tile >> 1) * 7 * 17;
      for (let j = 0; j < 6; j++) for (let i = 0; i < 8; i++) {
        const v = this.reference[start + j*17 + i];
        sum += v; sq += v*v;
      }
      this.tileMean[tile] = sum / 48;
      this.tilePower[tile] = sq - sum * sum / 48;
      const norm = Math.sqrt(this.tilePower[tile]);
      if (norm > 0) for (let j = 0; j < 6; j++) for (let i = 0; i < 8; i++) {
        this.tileRefs[tile][j*8+i] = (this.reference[start + j*17 + i] - sum/48) / norm;
      }
    }
    // A poster or another similar patch already present at acquisition
    // must not steal a distant re-lock. Store locations, never the frame.
    for (const scale of [1, 0.8, 1.25]) this.search(gray, this.last, width, 1, scale);
    return true;
  }

  private search(gray: Uint8Array, center: Match, radius: number, step: number, scale: number, angle = 0) {
    const size = Math.round(scale*100) / 100;
    const key = Math.round(size*100) + Math.round(angle*100)*1000;
    let offsets = this.offsets.get(key);
    if (!offsets) {
      offsets = stencil(size, angle);
      this.offsets.set(key, offsets);
    }
    const ref = this.sparse;
    const c = size*Math.cos(angle), s = size*Math.abs(Math.sin(angle));
    const rx = Math.round(16*c + 12*s), ry = Math.round(12*c + 16*s);
    const x0 = Math.max(rx, Math.round(center.x) - radius);
    const y0 = Math.max(ry, Math.round(center.y) - radius);
    const x1 = Math.min(width - 1 - rx, Math.round(center.x) + radius);
    const y1 = Math.min(height - 1 - ry, Math.round(center.y) + radius);
    let best = -1, bx = center.x, by = center.y;
    for (let y = y0; y <= y1; y += step) for (let x = x0; x <= x1; x += step) {
      let sum = 0, sq = 0, dot = 0;
      const idx = y * width + x;
      for (let k = 0; k < ref.length; k++) {
        const v = gray[idx + offsets[k]];
        sum += v;
        sq += v * v;
        dot += v * ref[k];
      }
      const power = sq - sum * sum / ref.length;
      if (power < 9 * ref.length) continue;
      const score = dot / Math.sqrt(power);
      if (!this.initialized && score >= 0.84 && Math.hypot(x-center.x, y-center.y) > 18) {
        for (let j = y-4; j <= y+4; j++) this.distractors.fill(1, j*width+x-4, j*width+x+5);
      }
      if (score > best && (radius !== width || !this.distractors[idx])) {
        best = score; bx = x; by = y;
      }
    }
    return { x: bx, y: by, scale, score: best };
  }

  private score(gray: Uint8Array, x: number, y: number, s: number, invalid=-1) {
    if (s < minScale - 1e-9 || s > maxScale + 1e-9 || x < 16*s || y < 12*s ||
        x + 16*s >= width - 1 || y + 12*s >= height - 1) return invalid;
    let sum = 0, sq = 0, dot = 0, k = 0;
    // With no subpixel offset or zoom, bilinear sampling reduces to
    // one pixel. Preserve the reference order and normalization below.
    if(s===1 && Number.isInteger(x) && Number.isInteger(y)){
      for(let j=-12;j<=12;j+=2){
        const center=(y+j)*width+x;
        for(let i=-16;i<=16;i+=2){
          const v=gray[center+i];
          sum+=v;
          sq+=v*v;
          dot+=v*this.reference[k++];
        }
      }
    }else for (let j = -12; j <= 12; j += 2) {
      const py = y + j*s, row = Math.floor(py), fy = py - row;
      for (let i = -16; i <= 16; i += 2) {
        const px = x + i*s, col = Math.floor(px), fx = px - col;
        const a = row * width + col, b = a + width;
        const top = gray[a] + fx * (gray[a+1] - gray[a]);
        const bottom = gray[b] + fx * (gray[b+1] - gray[b]);
        const v = top + fy * (bottom - top);
        sum += v;
        sq += v*v;
        dot += v*this.reference[k++];
      }
    }
    const power = sq - sum * sum / points;
    return power < 9 * points ? invalid : dot / Math.sqrt(power);
  }

  // A strong match on one half of the patch can otherwise hide an occluder
  // over the other half. Allow a single tile to change (e.g. a blink).
  private visible(gray: Uint8Array, match: Match) {
    let bad = 0;
    for (let tile = 0; tile < 4; tile++) {
      if (this.tilePower[tile] < 0.02) continue;
      const x0 = (tile & 1) * 9, y0 = (tile >> 1) * 7;
      let sum = 0, sq = 0, dot = 0;
      for (let j = y0; j < y0+6; j++) {
        const row = Math.round(match.y + (2*j - 12) * match.scale) * width;
        for (let i = x0; i < x0+8; i++) {
          const v = gray[row + Math.round(match.x + (2*i - 16) * match.scale)];
          sum += v; sq += v*v;
          dot += v * this.reference[j*17 + i];
        }
      }
      const power = sq - sum * sum / 48;
      if (power < 48 * 4 || dot - sum * this.tileMean[tile] <
          0.3 * Math.sqrt(power * this.tilePower[tile])) bad++;
    }
    return bad < 2;
  }

  // Four immutable corner templates give independent votes when a full-patch
  // match is unreliable. Fit a similarity transform from at least three votes.
  // Never update the original pixels from a prediction or a partial match.
  private anchors(gray: Uint8Array, pose: Match, recovering = false): Match | undefined {
    const angle = pose.angle ?? 0;
    const c = pose.scale * Math.cos(angle), s = pose.scale * Math.sin(angle);
    const votes: { u: number; v: number; x: number; y: number; score: number }[] = [];
    const offsets = this.tileOffsets;
    for (let j = 0; j < 6; j++) for (let i = 0; i < 8; i++) {
      const u = 2*i - 7, v = 2*j - 5;
      offsets[j*8+i] = Math.round(c*u-s*v) + width*Math.round(s*u+c*v);
    }
    const margin = Math.ceil(9*pose.scale);
    for (let tile = 0; tile < 4; tile++) {
      if (this.tilePower[tile] < 0.008) continue;
      const u = (tile & 1) ? 9 : -9, v = tile > 1 ? 7 : -7;
      const px = pose.x + c*u - s*v, py = pose.y + s*u + c*v;
      const ref = this.tileRefs[tile];
      const score = (x: number, y: number) => {
        if (x < margin || x >= width-margin || y < margin || y >= height-margin) return -1;
        const idx = y*width+x;
        let sum = 0, sq = 0, dot = 0;
        for (let k = 0; k < 48; k++) {
          const value = gray[idx + offsets[k]];
          sum += value;
          sq += value*value;
          dot += value*ref[k];
        }
        const power = sq - sum*sum/48;
        return power < 48*9 ? -1 : dot/Math.sqrt(power);
      };
      let best = -1, x = 0, y = 0;
      for (let j = Math.round(py)-5; j <= Math.round(py)+5; j++) {
        for (let i = Math.round(px)-5; i <= Math.round(px)+5; i++) {
          const rank = score(i,j) - 0.003*((i-px)**2+(j-py)**2);
          if (rank > best) { best = rank; x = i; y = j; }
        }
      }
      const quality = score(x,y);
      if (quality < 0.66) continue;
      const dx = peak(score(x-1,y), quality, score(x+1,y));
      const dy = peak(score(x,y-1), quality, score(x,y+1));
      votes.push({ u, v, x: x+dx, y: y+dy, score: quality });
    }
    if (votes.length < (recovering ? 4 : 3)) return;
    let u0 = 0, v0 = 0, x0 = 0, y0 = 0, score = 0;
    for (const p of votes) {
      u0 += p.u; v0 += p.v; x0 += p.x; y0 += p.y; score += p.score;
    }
    const n = votes.length;
    u0 /= n; v0 /= n; x0 /= n; y0 /= n; score /= n;
    if (score < (recovering ? 0.83 : 0.76)) return;
    let dot = 0, cross = 0, power = 0;
    for (const p of votes) {
      const u = p.u-u0, v = p.v-v0;
      dot += u*(p.x-x0) + v*(p.y-y0);
      cross += u*(p.y-y0) - v*(p.x-x0);
      power += u*u + v*v;
    }
    const a = dot/power, b = cross/power;
    const scale = Math.hypot(a,b), roll = Math.atan2(b,a);
    if (Math.abs(roll) > 0.58 || Math.abs(roll-angle) > 0.16 ||
        scale < minScale || scale > maxScale || Math.abs(scale-pose.scale) > 0.105) return;
    const x = x0 - a*u0 + b*v0, y = y0 - b*u0 - a*v0;
    for (const p of votes) {
      if (Math.hypot(x+a*p.u-b*p.v-p.x, y+b*p.u+a*p.v-p.y) > 1.65) return;
    }
    // Local scale estimates are noisier than dense estimates. Limit depth
    // jitter during a blink without delaying lateral motion.
    return { x, y, scale: pose.scale + 0.45*(scale-pose.scale), angle: roll, score };
  }

  private refine(gray: Uint8Array, rough: Match): Match {
    let { x, y, scale } = rough;
    let score = this.score(gray, x, y, scale);
    if (score < 0.99999) {
      // Fit the correlation peak independently along each image axis.
      x += peak(this.score(gray, x-1, y, scale), score, this.score(gray, x+1, y, scale));
      score = this.score(gray, x, y, scale);
      y += peak(this.score(gray, x, y-1, scale), score, this.score(gray, x, y+1, scale));
      score = this.score(gray, x, y, scale);
      const step = 0.05;
      let lo = this.score(gray, x, y, scale-step), hi = this.score(gray, x, y, scale+step);
      if (lo > score && lo >= hi) {
        scale -= step;
        hi = score; score = lo; lo = this.score(gray, x, y, scale-step);
      } else if (hi > score) {
        scale += step;
        lo = score; score = hi; hi = this.score(gray, x, y, scale+step);
      }
      scale += step * peak(lo, score, hi);
      score = this.score(gray, x, y, scale);
    }
    return { x, y, scale, score };
  }

  // Verify a distant candidate against the immutable template. A tilted
  // return needs all four anchors and a second frame at the same location.
  private recover(gray: Uint8Array, rough: Match) {
    let best = rough;
    for (const scale of [1, 0.7, 0.85, 1.2, 1.45]) {
      const candidate = this.search(gray, this.last, width, 2, scale);
      if (candidate.score > best.score) best = candidate;
    }
    if (best.score < 0) return;
    if (best.score > 0.4) {
      const dense = this.refine(gray, this.search(gray, best, 2, 1, best.scale));
      if (dense.score >= 0.86 && this.visible(gray, dense)) return dense;
    }
    for (const angle of [-0.24, 0.24]) {
      for (const scale of [1, 0.8, 1.25]) {
        const candidate = this.search(gray, this.last, width, 2, scale, angle);
        if (candidate.score < 0.52) continue;
        const verified = this.anchors(gray, { ...candidate, angle }, true);
        if (verified) return verified;
      }
    }
  }

  private confirms(prev:Match,match:Match,nearbyOnly:boolean){
    const first=this.pending;
    if(!first || Math.abs(match.scale-first.scale)>.075)return false;
    const dx=match.x-first.x,dy=match.y-first.y,step=Math.hypot(dx,dy);
    if(step<=5)return true;
    // Allow normal follow speed during relocation only for two strong,
    // aligned matches. Crowds and reversals retain the tighter gate.
    if(nearbyOnly || step>8 || first.score<.94 || match.score<.94 ||
       first.angle!==undefined || match.angle!==undefined)return false;
    const x=first.x-prev.x,y=first.y-prev.y;
    return x*dx+y*dy>=.9*step*Math.hypot(x,y) && Math.hypot(x,y)>8;
  }

  read(gray: Uint8Array, earlySearch=false, nearbyOnly=false): Sample | null {
    if (gray.length !== width * height) return null;
    if (!this.initialized) {
      if (!this.capture(gray)) return null;
      this.initialized = true;
      return { x: this.last.x / width, y: this.last.y / height, span: 0.115, yaw: 0 };
    }
    // A remote search can jump to a similar face in a crowd. Stay local
    // and discard any pending relocation from before the crossing.
    if(nearbyOnly && this.pending && Math.hypot(this.pending.x-this.last.x,this.pending.y-this.last.y)>8)this.pending=undefined;
    const prev = this.last;
    let match = { ...prev, score: this.score(gray, prev.x, prev.y, prev.scale, -2) };
    // A contrast-reversed periodic pattern can score almost perfectly one
    // half-period away. Ignore exact inversion at the last known location.
    if(match.score<-.9999&&match.score>-2){
      this.pending=undefined;
      this.lost++;
      return null;
    }
    // Every search window needs variance >= 9. A full image spanning
    // fewer than six grey levels cannot meet that bound, even elsewhere.
    // Only check after local contrast fails, and exit on the first edge.
    if(match.score===-2){
      let lo=255,hi=0;
      for(let i=0;i<gray.length && hi-lo<6;i++){
        lo=Math.min(lo,gray[i]);hi=Math.max(hi,gray[i]);
      }
      if(hi-lo<6){
        this.pending=undefined;
        this.lost++;
        this.lastSweep=-1;
        this.quietFrame=true;
        this.lostPreview?.fill(lo);
        return null;
      }
    }
    if (match.score < 0.99999) {
      const rough = this.search(gray, prev, 8, 1, prev.scale);
      match = this.refine(gray, rough);
      // Even one missed frame can hide a change of viewer. In a crowd,
      // require all four anchors and a second consistent tilted match.
      const crowdReturn=nearbyOnly && this.lost>0;
      if (match.score < 0.90 && this.lost < 3) {
        // Predict the center of the four tile searches only. Each vote
        // still needs original texture and a consistent geometric fit.
        const moving=!nearbyOnly && !this.lost && Math.hypot(this.dx,this.dy)>2;
        const predicted=moving ? {...prev,x:prev.x+this.dx*.75,y:prev.y+this.dy*.75} : prev;
        const anchored=this.anchors(gray,predicted,crowdReturn) ??
          (moving ? this.anchors(gray,prev) : undefined);
        if (anchored) match = anchored;
        else if(!nearbyOnly && !this.lost && match.score<.86 && rough.score>.45){
          const shifted=this.anchors(gray,{...rough,angle:prev.angle},true);
          if(shifted)match=shifted;
        }
      }
      const threshold = crowdReturn || this.lost >= 2 ? 0.86 : 0.78;
      // A marginal local peak can mask a stronger tilted return. Require
      // all four tiles and the existing second-frame confirmation.
      if(!nearbyOnly && this.pending && match.score<.86){
        const verified=this.anchors(gray,this.pending,true);
        if(verified && this.confirms(prev,verified,false))match=verified;
      }
      if (match.angle === undefined && match.score < threshold && this.pending) {
        const pending = this.pending;
        match = pending.angle === undefined
          ? this.refine(gray, this.search(gray, pending, !nearbyOnly && pending.score>=.94 ? 8 : 5, 1, pending.scale))
          : this.anchors(gray, pending, true) ?? match;
      }
      // After a gap, test the last roll locally before paying for a full
      // image sweep. The original four tiles and a second frame must agree.
      if(this.lost>=3 && !this.pending && prev.angle!==undefined &&
         match.angle===undefined && match.score<threshold){
        const candidate=this.search(gray,prev,nearbyOnly?6:14,2,prev.scale,prev.angle);
        if(candidate.score>.48){
          const fit=this.anchors(gray,{...candidate,angle:prev.angle},true);
          if(fit)match=fit;
        }
      }
      // A returning viewer may have tilted while occluded. Stay inside
      // the crowd gate and verify all four corners before confirmation.
      if(crowdReturn && match.angle===undefined && match.score<threshold){
        for(const angle of [-.24,.24]){
          const candidate=this.search(gray,prev,6,2,prev.scale,angle);
          if(candidate.score<.52)continue;
          const verified=this.anchors(gray,{...candidate,angle},true);
          if(verified){match=verified;break}
        }
      }
      // For a sudden step, try one bounded pass before the periodic
      // global sweep. A large displacement still needs a second frame.
      if(!nearbyOnly && !earlySearch && !this.lost && match.angle===undefined && match.score<threshold){
        const candidate=this.search(gray,prev,20,2,prev.scale);
        if(candidate.score>.6){
          const dense=this.refine(gray,this.search(gray,candidate,2,1,prev.scale));
          if(dense.score>=.9 && this.visible(gray,dense))match=dense;
        }
      }
      // Full-frame searches are only needed after sustained loss.
      if (!nearbyOnly && match.angle === undefined &&
          (match.score < threshold || !this.visible(gray, match)) && this.searchDue(gray,earlySearch)) {
        match = this.recover(gray, rough) ?? match;
      }
    }
    const distance = Math.hypot(match.x-prev.x, match.y-prev.y);
    const large = distance > 8 || Math.abs(match.scale-prev.scale) > 0.10;
    if ((nearbyOnly && distance>8) || (large && this.distractors[Math.round(match.y)*width + Math.round(match.x)]) ||
        (match.angle === undefined && (match.score < (large || (nearbyOnly && this.lost>0) || this.lost >= 3 ? 0.86 : 0.78) ||
        (match.score < 0.95 && !this.visible(gray, match))))) {
      this.pending = undefined;
      this.lost++;
      return null;
    }
    if ((large || (this.lost >= (nearbyOnly ? 1 : 2) && match.angle !== undefined)) &&
        !this.confirms(prev,match,nearbyOnly)) {
      this.pending = match;
      this.lost++;
      return null;
    }
    const follow=!nearbyOnly && !this.lost && !large;
    this.dx=follow?match.x-prev.x:0;
    this.dy=follow?match.y-prev.y:0;
    this.pending = undefined;
    this.lost = 0;
    this.lastSweep = -1;
    this.quietFrame=false;
    this.lostPreview?.fill(0);
    this.last = match;
    return { x: match.x / width, y: match.y / height, span: 0.115 * match.scale, yaw: 0 };
  }
}

export function localReader(){
  const canvas=document.createElement('canvas');
  canvas.width=160;canvas.height=90;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  if(!ctx)throw Error('Camera preview requires Canvas 2D.');
  const gray=new Uint8Array(160*90);
  const patch=new Patch();
  return (video:HTMLVideoElement)=>{
    ctx.drawImage(video,0,0,160,90);
    const data=ctx.getImageData(0,0,160,90).data;
    for(let i=0;i<gray.length;i++)gray[i]=(data[4*i]+2*data[4*i+1]+data[4*i+2])/4;
    return patch.read(gray);
  };
}
