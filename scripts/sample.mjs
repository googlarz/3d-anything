// Regenerate with "node scripts/sample.mjs". No 3D libraries or downloaded assets.
import {mkdirSync, writeFileSync} from 'node:fs';

const rings = 144, sides = 12;
const {sin, cos, PI, hypot} = Math;
const cross = ([x,y,z], [a,b,c]) => [y*c-z*b, z*a-x*c, x*b-y*a];
const unit = v => v.map(x => x / hypot(...v));
const palette = [
  [15,225,199], [39,160,252], [111,69,241], [241,62,132],
  [255,134,41], [255,221,99], [15,225,199],
];
const vertices = Buffer.alloc(rings * sides * 16);
const indices = Buffer.alloc(rings * sides * 12);
const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
const at = (i,j) => (i % rings) * sides + (j % sides);
for (let i=0; i<rings; i++) {
  // A trefoil with a closed, smoothly twisting frame. Its tangent is never vertical.
  const t = 2*PI*i/rings;
  const center = [sin(t)+2*sin(2*t), 2*cos(2*t)-cos(t), -sin(3*t)];
  const tangent = unit([cos(t)+4*cos(2*t), sin(t)-4*sin(2*t), -3*cos(3*t)]);
  const u = unit(cross(tangent,[0,0,1])), v = cross(tangent,u);
  const phase = i/rings * (palette.length-1);
  const k = Math.floor(phase), f = phase-k;
  for (let j=0; j<sides; j++) {
    const id = at(i,j), angle = 2*PI*j/sides + t;
    for (let axis=0; axis<3; axis++) {
      const p = Math.fround((center[axis]+.52*(u[axis]*cos(angle)+v[axis]*sin(angle)))*.03);
      vertices.writeFloatLE(p, 16*id+4*axis);
      min[axis] = Math.min(min[axis], p);
      max[axis] = Math.max(max[axis], p);
      const color = (1-f)*palette[k][axis]+f*palette[k+1][axis];
      vertices[16*id+12+axis] = Math.round(255*(color/255)**2.2);
    }
    vertices[16*id+15] = 255;
    const a=at(i,j), b=at(i,j+1), c=at(i+1,j), d=at(i+1,j+1);
    [a,b,c,c,b,d].forEach((value,n) => indices.writeUInt16LE(value, 12*id+2*n));
  }
}

const bin = Buffer.concat([vertices, indices]);
const json = JSON.stringify({
  asset: {version:'2.0', generator:'3D Anything / scripts/sample.mjs'},
  scene:0, scenes:[{nodes:[0]}], nodes:[{mesh:0, name:'Aurora'}],
  meshes:[{primitives:[{attributes:{POSITION:0,COLOR_0:1}, indices:2}]}],
  buffers:[{byteLength:bin.length}],
  bufferViews:[
    {buffer:0, byteLength:vertices.length, byteStride:16, target:34962},
    {buffer:0, byteOffset:vertices.length, byteLength:indices.length, target:34963},
  ],
  accessors:[
    {bufferView:0, componentType:5126, count:rings*sides, type:'VEC3', min, max},
    {bufferView:0, byteOffset:12, componentType:5121, normalized:true, count:rings*sides, type:'VEC4'},
    {bufferView:1, componentType:5123, count:indices.length/2, type:'SCALAR'},
  ],
});
const metadata = Buffer.from(json.padEnd(Math.ceil(json.length/4)*4));
const word = n => {const b=Buffer.alloc(4); b.writeUInt32LE(n); return b;};
const glb = Buffer.concat([
  Buffer.from('glTF'), word(2), word(28+metadata.length+bin.length),
  word(metadata.length), Buffer.from('JSON'), metadata,
  word(bin.length), Buffer.from('BIN\0'), bin,
]);
mkdirSync(new URL('../examples/', import.meta.url), {recursive:true});
writeFileSync(new URL('../examples/Aurora.glb', import.meta.url), glb);
