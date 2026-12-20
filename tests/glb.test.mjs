import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {MAX_GLB_BYTES, readGLB} from '../dist/glb.js';

// Independent single-triangle fixture, including padding before the index accessor.
function fixture(edit = () => {}, type = null) {
  const bin = new ArrayBuffer(52);
  new Float32Array(bin,0,9).set([0,0,0, 2,0,0, 0,1,0]);
  const primitive = {attributes:{POSITION:0}};
  const doc = {
    asset:{version:'2.0'}, buffers:[{byteLength:52}],
    bufferViews:[{buffer:0,byteLength:36}],
    accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3',min:[0,0,0],max:[2,1,0]}],
    meshes:[{primitives:[primitive]}], nodes:[{mesh:0}], scenes:[{nodes:[0]}],
  };
  if (type !== null) {
    const Format = {5121:Uint8Array,5123:Uint16Array,5125:Uint32Array}[type];
    new Format(bin,40,3).set([2,0,1]);
    primitive.indices = 1;
    doc.bufferViews.push({buffer:0,byteOffset:36,byteLength:16});
    doc.accessors.push({bufferView:1,byteOffset:4,componentType:type,count:3,type:'SCALAR'});
  }
  edit(doc, primitive, new DataView(bin));
  const json = new TextEncoder().encode(JSON.stringify(doc));
  const length = Math.ceil(json.length/4)*4;
  const bytes = new ArrayBuffer(28+length+bin.byteLength);
  new Uint32Array(bytes,0,5).set([0x46546c67,2,bytes.byteLength,length,0x4e4f534a]);
  new Uint8Array(bytes,20,length).fill(32).set(json);
  new Uint32Array(bytes,20+length,2).set([bin.byteLength,0x004e4942]);
  new Uint8Array(bytes,28+length).set(new Uint8Array(bin));
  return bytes;
}

function near(value, expected) {
  assert.ok(Math.abs(value-expected)<1e-6, `${value} != ${expected}`);
}
function positions(model, expected) {
  assert.equal(model.data.length, expected.length*6);
  expected.forEach((v,i) => v.forEach((x,j) => near(model.data[i*6+j],x)));
}
const a = [-.1025,-.05125,0], b = [.1025,-.05125,0], c = [-.1025,.05125,0];

test('non-indexed triangles retain winding, normalise uniformly and apply material channels', () => {
  const model = readGLB(fixture((doc,p) => {
    p.material=0;
    doc.materials=[{pbrMetallicRoughness:{baseColorFactor:[1,0,0,1]}}];
  }));
  assert.equal(model.triangles,1);
  assert.equal(model.simplified,false);
  positions(model,[a,b,c]);
  assert.ok(model.data[3]>0);
  assert.equal(model.data[4],0);
  assert.equal(model.data[5],0);
});

for (const type of [5121,5123,5125]) {
  test('index component '+type+' respects view and accessor offsets', () => {
    positions(readGLB(fixture(undefined,type)),[c,a,b]);
  });
}

test('scene selection, parent matrix and child TRS compose in GLTF column-major order', () => {
  const model = readGLB(fixture(doc => {
    doc.scene=1;
    doc.scenes.push({nodes:[1]});
    doc.nodes.push(
      {matrix:[2,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,3,1],children:[2]},
      {mesh:0,translation:[5,0,0],rotation:[0,0,Math.SQRT1_2,Math.SQRT1_2],scale:[1,3,1]},
    );
  }));
  const r=.1025;
  positions(model,[[r,-r/3,0],[r,r/3,0],[-r,-r/3,0]]);
});

test('two instances share a mesh but preserve relative translation and reflection', () => {
  const model = readGLB(fixture(doc => {
    doc.nodes.push({mesh:0,translation:[4,0,0],scale:[-1,1,1]});
    doc.scenes[0].nodes.push(1);
  }));
  const r=.1025;
  positions(model,[[-r,-r/4,0],[0,-r/4,0],[-r,r/4,0],[r,-r/4,0],[0,-r/4,0],[r,r/4,0]]);
});

test('external buffer is refused and external texture is skipped without a network request', t => {
  let calls=0;
  t.mock.method(globalThis,'fetch',()=>{calls++; throw Error('unexpected network request');});
  const uri='https://example.invalid/asset.bin';
  assert.throws(()=>readGLB(fixture(doc=>{doc.buffers[0].uri=uri;})),/embedded buffer/);
  const model=readGLB(fixture((doc,p)=>{
    doc.images=[{uri}];
    doc.textures=[{source:0}];
    p.material=0;
    doc.materials=[{pbrMetallicRoughness:{baseColorTexture:{index:0}}}];
  }));
  assert.equal(model.simplified,true);
  assert.equal(calls,0);
});

test('broken headers and chunk lengths produce descriptive errors', () => {
  const bytes=fixture();
  assert.throws(()=>readGLB(new ArrayBuffer(MAX_GLB_BYTES+1)),/32 MiB/);
  assert.throws(()=>readGLB(bytes.slice(0,12)),/GLB 2.0/);
  assert.throws(()=>readGLB(bytes.slice(0,-1)),/GLB 2.0/);
  const view=new DataView(bytes);
  const next=20+view.getUint32(12,true);
  view.setUint32(next,60,true);
  assert.throws(()=>readGLB(bytes),/binary data/);
  view.setUint32(next,52,true);
  view.setUint8(20,33);
  assert.throws(()=>readGLB(bytes),/metadata/);
  view.setUint32(12,0xffffffff,true);
  assert.throws(()=>readGLB(bytes),/JSON/);
});

test('unsupported data, malformed references and invalid geometry are rejected', () => {
  const cases=[
    [d=>d.extensionsRequired=['KHR_draco_mesh_compression'],/compression/],
    [d=>d.accessors[0].sparse={},/sparse/],
    [d=>d.accessors[0].type='VEC2',/VEC3/],
    [d=>d.bufferViews[0].byteStride=4,/range/],
    [d=>d.bufferViews[0].byteOffset=50,/range/],
    [d=>d.accessors[0].count=2,/triangle/],
    [d=>d.nodes[0].children=[0],/scene graph/],
    [d=>d.nodes[0].translation=[1,2],/transform/],
    [d=>d.nodes[0].scale=[0,0,0],/zero size/],
    [d=>d.scenes[0].nodes=[],/No triangles/],
    [(_,p)=>p.attributes.POSITION=7,/accessor/],
    [(_,p)=>p.mode=1,/triangle meshes/],
    [(_,p,v)=>v.setFloat32(0,NaN,true),/coordinate/],
  ];
  for (const [edit,reason] of cases) assert.throws(()=>readGLB(fixture(edit)),reason);
  assert.throws(()=>readGLB(fixture((_,p,v)=>v.setUint16(40,3,true),5123)),/unknown vertex/);
  assert.throws(()=>readGLB(fixture(d=>d.accessors[1].normalized=true,5123)),/index format/);
});

test('Aurora sample has finite colour, non-degenerate triangles and a closed oriented surface', () => {
  const bytes=readFileSync(new URL('../examples/Aurora.glb',import.meta.url));
  const {data,triangles,simplified}=readGLB(Uint8Array.from(bytes).buffer);
  assert.equal(simplified,false);
  assert.equal(triangles,3456);
  assert.equal(data.length,triangles*18);
  const edges=new Map(), points=new Set(), colors=new Set();
  for(let i=0;i<data.length;i+=18){
    const vertices=[i,i+6,i+12].map(j=>{
      const xyz=data.slice(j,j+3), rgb=data.slice(j+3,j+6);
      assert.ok(xyz.every(v=>Number.isFinite(v)&&Math.abs(v)<.103));
      assert.ok(rgb.every(v=>v>=0&&v<=1));
      colors.add(rgb.join(','));
      points.add(xyz.join(','));
      return xyz;
    });
    const [a,b,c]=vertices;
    const [x,y,z]=b.map((v,k)=>v-a[k]), [u,v,w]=c.map((n,k)=>n-a[k]);
    assert.ok(Math.hypot(y*w-z*v,z*u-x*w,x*v-y*u)>1e-10);
    for(let j=0;j<3;j++){
      const from=vertices[j].join(','), to=vertices[(j+1)%3].join(',');
      const key=from+'>'+to;
      assert.ok(!edges.has(key));
      edges.set(key,to+'>'+from);
    }
  }
  assert.equal(points.size,1728);
  assert.ok(colors.size>100);
  for(const reverse of edges.values()) assert.ok(edges.has(reverse));
});
