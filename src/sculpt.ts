import {
  BoxGeometry, BufferGeometry, CatmullRomCurve3, Color, Group, IcosahedronGeometry,
  Mesh, MeshBasicMaterial, Scene, SphereGeometry, TorusGeometry, TubeGeometry, Vector3
} from 'three';

type XYZ=[number,number,number];
const steel=0x516478,carbon=0x13182b,cyan=0x66faff,amber=0xffac47,rose=0xff2856;
const {sin,cos,PI}=Math;

// Build in the gallery's millimetre space. Flatten the Three.js hierarchy once
// so all the detail shares the original draw call and off-axis projection.
export function sculpt(index:number,out:number[]){
  const set=new Scene();
  const materials=new Map<number,MeshBasicMaterial>();
  function add(shape:BufferGeometry,color:number,at:XYZ,parent:Group|Scene=set){
    let mat=materials.get(color);
    if(!mat){mat=new MeshBasicMaterial({color});materials.set(color,mat)}
    const mesh=new Mesh(shape,mat);
    mesh.position.set(...at);
    parent.add(mesh);
    return mesh;
  }
  function box(at:XYZ,size:XYZ,color:number,parent:Group|Scene=set){
    return add(new BoxGeometry(...size),color,at,parent);
  }
  function cable(points:XYZ[],r:number,color:number,segments=12){
    const path=new CatmullRomCurve3(points.map(p=>new Vector3(...p)));
    add(new TubeGeometry(path,segments,r,5),color,[0,0,0]);
  }
  function rim(at:XYZ,r:number,width:number,color:number){
    return add(new TorusGeometry(r,width,5,24),color,at);
  }
  if(index===0){
    // A close orbital survey craft silhouetted against the disc.
    const craft=new Group();
    craft.position.set(-112,-47,123);craft.rotation.set(.19,-.32,-.34);set.add(craft);
    box([0,0,0],[22,14,15],steel,craft);
    for(const s of [-1,1]){
      box([0,s*12,0],[6,12,5],carbon,craft);
      for(let j=0;j<3;j++){
        const y=s*(19+j*11);
        box([0,y,0],[23,10,1.5],0x143469,craft);
        for(let i=-2;i<=2;i++)box([i*5,y,1],[.32,10,.4],steel,craft);
        box([0,y+5,1],[23,.5,.5],amber,craft);
      }
    }
    add(new SphereGeometry(9,12,8),0xd59d54,[0,0,5],craft);
    add(new TorusGeometry(7,1,5,16),cyan,[0,0,11],craft);
    for(let i=0;i<32;i++){
      const a=i*2.4,r=135+54*sin(i*8);
      const rock=add(new IcosahedronGeometry(2+(i%6)**1.4),0x6a483d,[r*cos(a),r*sin(a),75+85*cos(i)]);
      rock.rotation.set(i,2*i,4*i);
    }
  }else if(index===1){
    for(const s of [-1,1]){
      // Swept curling horns, wing tendons and three knuckle joints.
      cable([[s*27,28,21],[s*55,47,10],[s*69,75,-3],[s*59,100,-18]],4.6,0xc0a284);
      cable([[s*34,1,2],[s*72,45,-8],[s*109,91,-25],[s*180,81,-62],[s*256,46,-113]],3.4,0x552239,18);
      for(let j=-1;j<=1;j++){
        add(new SphereGeometry(9,10,6),0x613141,[s*(79+j*17),-22-j*7,62]);
        cable([[s*(79+j*17),-22-j*7,64],[s*(83+j*17),-30-j*7,86],[s*(69+j*17),-43-j*7,116]],2.2,0xffd49f,7);
      }
    }
  }else if(index===2){
    for(const s of [-1,1]){
      // A recessed lower intake and a continuous split light signature.
      box([s*62,-54,98],[53,10,3],carbon);
      for(let j=0;j<9;j++)box([s*(41+5*j),-54,100],[1.6,7,2],steel).rotation.z=-s*.32;
      cable([[s*23,-44,101],[s*84,-44,101],[s*94,-40,98],[s*100,-35,71]],1.15,cyan);
      cable([[s*4,-28,96],[s*57,-26,79],[s*77,-18,37],[s*61,10,-41]],1.2,0xcd3879);
      for(let j=0;j<4;j++)box([s*56,-21-j*1.6,57+j*6],[22,1.3,3],carbon).rotation.y=s*.21;
      for(let j=0;j<6;j++){
        const z=150-j*165,x=s*218;
        box([x,-2,z],[3,149,3],steel);
        cable([[x,69,z],[x,83,z],[s*205,91,z],[s*179,92,z]],1.8,steel,6);
        box([s*178,90,z],[21,3,7],amber);
      }
    }
  }else if(index===3){
    for(const [x,y,z,r] of [[-34,16,55,78],[95,-23,174,36]]){
      for(let i=0;i<8;i++){
        const a=i*PI/4;
        const path:XYZ[]=Array.from({length:14},(_,k)=>{
          const t=k*.21;
          return [x+r*(.35*cos(a+t*3)+.12*sin(t*4)+.14*t),y-t*r,z+r*.35*sin(a+t*3)];
        });
        cable(path,r*.018,i%2?0xa35cff:0x42c8ee,16);
      }
    }
    for(let i=0;i<17;i++){
      const b=add(new SphereGeometry(1.2+i%4,8,5),0x285e96,[168*sin(i*7),104*cos(i*4),10+i*8]);
      b.scale.y=.94;
    }
  }else if(index===4){
    for(let j=0;j<6;j++){
      const z=83-j*187;
      cable([[-145,59,z+5],[-78,42,z+9],[0,38,z+11],[78,42,z+9],[145,59,z+5]],1.45,0xba7741,16);
      for(const s of [-1,1]){
        for(let k=1;k<=3;k++){
          box([s*k*27,33+k*k*.55,z+11],[4,12,1],0xffedcb).rotation.z=s*.28;
        }
        const x=s*145;
        for(const y of [-54,49,80])box([x,y,z],[28,4,27],0x392239);
        box([x,-51,z],[28,1.2,27],amber);
        for(let k=0;k<4;k++)box([s*111,4-k*1.5,z],[3,3,3],0xe73c26);
      }
    }
  }else if(index===6){
    rim([24,-40,112],23,1.2,amber);
    for(const s of [-1,1]){
      cable([[-34+s*34,42,4],[-34+s*46,6,15],[-34+s*24,-22,27],[-34,-29,30]],2.5,rose);
      for(let j=0;j<5;j++){
        const a=j*PI/5;
        box([24+s*17*cos(a),-40+s*17*sin(a),113],[2,4,2],amber).rotation.z=a;
      }
    }
  }else{
    // Segmented collar, braided cooling lines and concentric visor hardware.
    for(const s of [-1,1]){
      const x=-36+s*38;
      rim([x,44,7],10,1.9,steel);
      rim([x,44,8],6.9,.72,s<0?cyan:rose);
      for(let i=0;i<8;i++){
        const a=i*PI/4;
        box([x+9*cos(a),44+9*sin(a),9],[1.4,2.4,1.2],carbon).rotation.z=a;
      }
      for(let i=0;i<4;i++){
        const d=43+i*4;
        cable([[x,36,1],[-36+s*d,19,3],[-36+s*(d+8),-17,16],[-36+s*d,-51,31],[-36+s*(d-13),-116,28]],1.75,i%2?steel:carbon,17);
      }
      cable([[x,36,4],[-36+s*46,19,6],[-36+s*54,-17,19],[-36+s*46,-51,34],[-36+s*33,-116,31]],.72,s<0?cyan:rose,18);
      for(let j=0;j<6;j++){
        const panel=box([-36+s*(32+j),-55-j*12,25],[34,8,6],j%2?0x253045:carbon);
        panel.rotation.z=s*.38;
      }
    }
    rim([21,3,167],11.8,1.1,steel);
    rim([21,3,167],9,.55,rose);
    rim([21,-15,163],4.6,.85,steel);
  }

  set.updateMatrixWorld(true);
  const position=new Vector3(),normal=new Vector3(),shade=new Color();
  const key=new Vector3(-.6,.7,.42).normalize();
  set.traverse(obj=>{
    if(!(obj instanceof Mesh))return;
    const g:BufferGeometry=obj.geometry;
    const p=g.getAttribute('position'),n=g.getAttribute('normal');
    const base:Color=obj.material.color;
    const lit=base.r>.9||base.g>.9;
    for(let i=0;i<(g.index?.count??p.count);i++){
      const k=g.index?g.index.getX(i):i;
      position.fromBufferAttribute(p,k).applyMatrix4(obj.matrixWorld);
      normal.fromBufferAttribute(n,k).transformDirection(obj.matrixWorld);
      const light=.14+1.12*Math.max(0,normal.dot(key));
      shade.copy(base).multiplyScalar(lit?1:light);
      if(!lit){
        const edge=(1-Math.abs(normal.z))**3;
        shade.b+=.31*edge;shade.r+=.21*edge*Math.max(0,normal.x);
      }
      shade.convertLinearToSRGB();
      out.push(position.x*.001,position.y*.001,position.z*.001,
        Math.min(1,shade.r),Math.min(1,shade.g),Math.min(1,shade.b));
    }
    g.dispose();
  });
  for(const mat of materials.values())mat.dispose();
}
