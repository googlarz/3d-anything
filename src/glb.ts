/** A small, offline static GLB 2.0 reader. No external URI is resolved. */
type Vec = [number,number,number];
type Matrix = number[];
interface Primitive {
  attributes: {POSITION:number; COLOR_0?:number};
  indices?: number;
  material?: number;
  mode?: number;
}
interface NodeSpec {
  matrix?:Matrix; translation?:Vec; rotation?:number[]; scale?:Vec;
  children?:number[]; mesh?:number; skin?:number;
}
interface Asset {
  asset:{version:string};
  scenes?:{nodes?:number[]}[];scene?:number;nodes?:NodeSpec[];
  buffers:{byteLength:number;uri?:string}[];
  bufferViews:{buffer:number;byteOffset?:number;byteLength:number;byteStride?:number}[];
  accessors:{bufferView:number;byteOffset?:number;componentType:number;count:number;type:string;normalized?:boolean;sparse?:unknown}[];
  materials?:{pbrMetallicRoughness?:{baseColorFactor?:number[];baseColorTexture?:unknown}}[];
  meshes:{primitives:Primitive[]}[];
  extensionsRequired?:string[];
  animations?:unknown[];
}
export const MAX_GLB_BYTES=32*1024*1024;
const MAX_VERTICES=750000;
const identity=[1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];
function check(value:unknown,reason:string):asserts value{
  if(!value)throw new Error(reason);
}
function natural(n:number){return Number.isSafeInteger(n)&&n>=0}
function pick<T>(items:T[]|undefined,index:number,kind:string):T{
  check(Array.isArray(items)&&natural(index)&&index<items.length&&items[index]!=null,'Missing GLB '+kind+'.');
  return items[index];
}
function vector(values:number[],size:number){
  check(Array.isArray(values)&&values.length===size&&values.every(Number.isFinite),'Invalid GLB transform or colour.');
  return values;
}
function mul(a:Matrix,b:Matrix){
  const out=Array<number>(16).fill(0);
  for(let col=0;col<4;col++)for(let row=0;row<4;row++)for(let k=0;k<4;k++)
    out[4*col+row]+=a[4*k+row]*b[4*col+k];
  return out;
}
function transform(node:NodeSpec):Matrix{
  if(node.matrix)return vector(node.matrix,16);
  const [x,y,z,w]=vector(node.rotation??[0,0,0,1],4);
  const [a,b,c]=vector(node.scale??[1,1,1],3);
  const [i,j,k]=vector(node.translation??[0,0,0],3);
  return [
    (1-2*(y*y+z*z))*a,2*(x*y+z*w)*a,2*(x*z-y*w)*a,0,
    2*(x*y-z*w)*b,(1-2*(x*x+z*z))*b,2*(y*z+x*w)*b,0,
    2*(x*z+y*w)*c,2*(y*z-x*w)*c,(1-2*(x*x+y*y))*c,0,
    i,j,k,1
  ];
}
interface Reader {count:number; read:(i:number,k?:number)=>number}
export interface Model {data:Float32Array; triangles:number; simplified:boolean}

export function readGLB(bytes:ArrayBuffer):Model{
  check(bytes.byteLength<=MAX_GLB_BYTES,'Choose a GLB up to 32 MiB.');
  const raw=new DataView(bytes);
  const u32=(i:number)=>raw.getUint32(i,true);
  check(raw.byteLength>=28&&u32(0)===0x46546c67&&u32(4)===2&&u32(8)===raw.byteLength,'Expected a complete GLB 2.0 file.');
  const length=u32(12),next=20+length;
  check(u32(16)===0x4e4f534a&&length%4===0&&next+8<=raw.byteLength,'Missing GLB JSON or binary chunk.');
  check(u32(next+4)===0x004e4942&&next+8+u32(next)<=raw.byteLength,'Missing embedded GLB binary data.');
  let doc:Asset;
  try{doc=JSON.parse(new TextDecoder().decode(new Uint8Array(bytes,20,length)))}
  catch{throw Error('Unreadable GLB metadata.')}
  check(doc?.asset?.version==='2.0','Expected glTF 2.0.');
  check(!doc.extensionsRequired?.length,'Re-export without required extensions or mesh compression.');
  const buffer=pick(doc.buffers,0,'buffer');
  check(!buffer.uri&&natural(buffer.byteLength)&&buffer.byteLength<=u32(next),'The GLB needs an embedded buffer.');
  const bin=new DataView(bytes,next+8,buffer.byteLength);
  function accessor(idx:number,role:'indices'|'position'|'color'):Reader{
    const a=pick(doc.accessors,idx,'accessor');
    check(!a.sparse,'Expand sparse accessors before importing.');
    const view=pick(doc.bufferViews,a.bufferView,'buffer view');
    const type=a.componentType;
    if(role==='indices')check(a.type==='SCALAR'&&[5121,5123,5125].includes(type)&&!a.normalized,'Unsupported index format.');
    if(role==='position')check(a.type==='VEC3'&&type===5126,'Positions must be floating point VEC3.');
    if(role==='color')check(['VEC3','VEC4'].includes(a.type)&&(type===5126||([5121,5123].includes(type)&&a.normalized)),'Unsupported vertex colours.');
    const size=type===5121?1:type===5123?2:4;
    const columns=a.type==='VEC3'?3:a.type==='VEC4'?4:1;
    const start=view.byteOffset??0,offset=a.byteOffset??0,stride=view.byteStride??size*columns;
    check(view.buffer===0&&[start,offset,stride,a.count,view.byteLength].every(natural)&&a.count>0&&
      stride>=columns*size&&start+view.byteLength<=bin.byteLength&&
      offset+(a.count-1)*stride+size*columns<=view.byteLength,'GLB data range is invalid.');
    const divisor=a.normalized?(size===1?255:65535):1;
    return {count:a.count,read(i,k=0){
      const o=start+offset+i*stride+k*size;
      return type===5126?bin.getFloat32(o,true):type===5125?bin.getUint32(o,true):
        (size===1?bin.getUint8(o):bin.getUint16(o,true))/divisor;
    }};
  }
  let count=0,simplified=!!doc.animations?.length;
  const jobs:{p:Reader;indices?:Reader;colors?:Reader;n:number;m:Matrix;factor:number[]}[]=[];
  function append(mesh:number,m:Matrix){
    const {primitives}=pick(doc.meshes,mesh,'mesh');
    check(Array.isArray(primitives)&&primitives.length>0,'Missing mesh primitives.');
    for(const primitive of primitives){
      check((primitive.mode??4)===4,'Only triangle meshes are supported.');
      const p=accessor(primitive.attributes?.POSITION,'position');
      const indices=primitive.indices===undefined?undefined:accessor(primitive.indices,'indices');
      const colors=primitive.attributes.COLOR_0===undefined?undefined:accessor(primitive.attributes.COLOR_0,'color');
      const n=indices?.count??p.count;
      count+=n;
      check(n%3===0&&(!colors||colors.count===p.count),'Invalid triangle or colour count.');
      check(count<=MAX_VERTICES,'Simplify the mesh to at most 250,000 triangles.');
      const mat=primitive.material===undefined?undefined:pick(doc.materials,primitive.material,'material').pbrMetallicRoughness;
      if(mat?.baseColorTexture)simplified=true;
      const factor=vector(mat?.baseColorFactor??(colors?[1,1,1,1]:[.53,.81,.9,1]),4);
      jobs.push({p,indices,colors,n,m,factor});
    }
  }
  const touched=new Set<number>();
  function visit(id:number,parent:Matrix,level:number){
    check(level<96&&!touched.has(id),'Invalid or overly deep GLB scene graph.');
    touched.add(id);
    const node=pick(doc.nodes,id,'node');
    const m=mul(parent,transform(node));
    if(node.skin!==undefined)simplified=true;
    if(node.mesh!==undefined)append(node.mesh,m);
    for(const child of node.children??[])visit(child,m,level+1);
  }
  if(doc.scenes?.length){
    for(const i of pick(doc.scenes,doc.scene??0,'scene').nodes??[])visit(i,identity,0);
  }else if(doc.nodes?.length){
    const children=new Set(doc.nodes.flatMap(n=>n.children??[]));
    doc.nodes.forEach((_,i)=>{if(!children.has(i))visit(i,identity,0)});
  }else doc.meshes?.forEach((_,i)=>append(i,identity));
  check(count>0,'No triangles in this scene.');
  const data=new Float32Array(count*6);
  const xyz=new Float64Array(count*3);
  const min=[Infinity,Infinity,Infinity], max=[-Infinity,-Infinity,-Infinity];
  let out=0;
  for(const {p,indices,colors,n,m,factor} of jobs){
    for(let i=0;i<n;i++){
      const index=indices?indices.read(i):i;
      check(index<p.count,'Triangle references an unknown vertex.');
      const x=p.read(index),y=p.read(index,1),z=p.read(index,2);
      for(let k=0;k<3;k++){
        const v=m[k]*x+m[k+4]*y+m[k+8]*z+m[k+12];
        const color=factor[k]*(colors?colors.read(index,k):1);
        check(Number.isFinite(v)&&Math.abs(v)<1e30&&Number.isFinite(color),'Invalid mesh coordinate or colour.');
        xyz[out/2+k]=v;
        min[k]=Math.min(min[k],v);max[k]=Math.max(max[k],v);
        data[out+3+k]=Math.max(0,Math.min(1,color));
      }
      out+=6;
    }
  }
  const center=min.map((v,k)=>(v+max[k])/2);
  const extent=Math.max(...max.map((v,k)=>v-min[k]));
  check(extent>1e-12,'Model has zero size.');
  const scale=.205/extent;
  for(let i=0;i<data.length;i+=18){
    for(let j=0;j<18;j+=6)for(let k=0;k<3;k++)
      data[i+j+k]=(xyz[(i+j)/2+k]-center[k])*scale;
    // Bake studio lighting into each triangle. Two-sided geometry can be
    // mirrored by a node transform, so face the normal toward the viewer.
    const a=data[i+6]-data[i],b=data[i+7]-data[i+1],c=data[i+8]-data[i+2];
    const d=data[i+12]-data[i],e=data[i+13]-data[i+1],f=data[i+14]-data[i+2];
    const x=b*f-c*e,y=c*d-a*f,z=a*e-b*d;
    const len=Math.hypot(x,y,z)||1;
    const sign=z<0?-1:1;
    const key=Math.max(0,(-.47*x+.71*y+.52*z)*sign/len);
    const rim=Math.max(0,(.94*x+.28*y-.16*z)*sign/len);
    for(let j=0;j<18;j+=6)for(let k=0;k<3;k++){
      const light=data[i+j+3+k]*(.13+.84*key)+rim*[.28,.1,.04][k];
      data[i+j+3+k]=Math.min(1,Math.sqrt(light));
    }
  }
  return {data,triangles:count/3,simplified};
}
