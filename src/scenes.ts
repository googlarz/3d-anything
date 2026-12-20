// Geometry is authored in millimetres and baked to an interleaved GPU buffer in metres.
type V = [number, number, number];
type Color = number | V;
const { sin, cos, exp, PI, pow, hypot, max, min } = Math;
const tau = PI * 2;
const rgb = (c: Color): V => typeof c === 'number' ? [c >> 16, (c >> 8) & 255, c & 255] : c;
const add = (a: V, b: V, t = 1): V => [a[0]+t*b[0], a[1]+t*b[1], a[2]+t*b[2]];
const dot = (a: V,b: V) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross = (a: V,b: V): V => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const unit = (v: V): V => v.map(x=>x/hypot(...v)) as V;
const mix = (a: Color,b: Color,t: number): V => add(rgb(a),add(rgb(b),rgb(a),-1),min(1,max(0,t)));

export function scene(index: number): Float32Array {
  const data: number[] = [];
  let seed = 673;
  const rand = () => (seed = Math.imul(seed,1664525)+1013904223 >>> 0) / 4294967296;
  function vertex(p: V, col: Color) {
    const [r,g,b] = rgb(col);
    data.push(p[0]/1000,p[1]/1000,p[2]/1000,min(255,max(0,r))/255,min(255,max(0,g))/255,min(255,max(0,b))/255);
  }
  function quad(a: V,b: V,c: V,d: V, ca: Color,cb = ca,cc = ca,cd = ca) {
    vertex(a,ca); vertex(b,cb); vertex(c,cc);
    vertex(c,cc); vertex(d,cd); vertex(a,ca);
  }
  function rect(x: number,y: number,z: number,w: number,h: number,bottom: Color,top = bottom) {
    quad([x,y,z],[x+w,y,z],[x+w,y+h,z],[x,y+h,z],bottom,bottom,top,top);
  }
  function disk(x: number,y: number,z: number,r: number,c: Color,edge = c) {
    const p = (t: number): V => [x+r*cos(t),y+r*sin(t),z];
    for (let i=0;i<96;i++) {
      vertex([x,y,z],c); vertex(p(i*tau/96),edge); vertex(p((i+1)*tau/96),edge);
    }
  }

  if (index === 0) {
    // Chamfered ribs lining a tunnel. Each bay has its own baked light falloff.
    rect(-1400,-700,-1640,2800,1400,0x042534,0x0d334b);
    const profile: V[] = [[-218,-148,0],[218,-148,0],[257,-109,0],[257,109,0],
      [218,148,0],[-218,148,0],[-257,109,0],[-257,-109,0]];
    const stops = [0,2,4,8,18,40,65,66,95,96,120,143,153,158,160];
    for(let i=0;i<profile.length;i++) {
      const a=profile[i], b=profile[(i+1)%8];
      const count = i%2 ? 2 : i%4===0 ? 10 : 5;
      const panel = (u: number,z: number,inset=0): V => {
        const [x,y] = mix(a,b,u);
        return [x*(1-inset/257),y*(1-inset/148),z];
      };
      for(let j=0;j<10;j++) {
        const base=10-j*160;
        for(let k=0;k<count;k++) {
          const u=k/count, v=(k+.987)/count;
          const tint=rand()*6;
          function light(t: number,f: number): V {
            const glow=exp(-min(t,160-t)/13);
            const [x,y,z]=panel(f,base-t);
            const warmth=exp(-pow(x/107,2)-pow((z+190)/186,2)) * (y<0?1:.19);
            const lit: V = [5+tint+glow*4+warmth*115,14+tint+glow*66+warmth*32,28+tint+glow*68+warmth*6];
            return mix(lit,0x135569,j*.058);
          }
          for(let l=0;l<stops.length-1;l++) {
            const s=stops[l],t=stops[l+1];
            const q: [V,V,V,V]=[panel(u,base-s),panel(v,base-s),panel(v,base-t),panel(u,base-t)];
            if (s===65 || s===95) quad(...q,0x05121d);
            else quad(...q,light(s,u),light(s,v),light(t,v),light(t,u));
          }
          quad(panel(v,base),panel((k+1)/count,base),panel((k+1)/count,base-160),panel(v,base-160),0x22606e);
          if(i%2===1 || k===0 || k===count-1) {
            for(let m=0;m<3;m++) {
              const z=base-77-4*m;
              quad(panel(u+.25/count,z,1),panel(u+.75/count,z,1),panel(u+.75/count,z-2,1),panel(u+.25/count,z-2,1),m===0?0xffab5b:0x47858c);
            }
          }
        }
        // Raised metal bevels with a narrow illuminated strip.
        const z=base-24;
        for(const [front,back,col] of [[0,3,0x1e4557],[3,6,0x07111f],[6,7,0x1599ae],[7,10,0x89fff9],[10,12,0x08b5ca],[12,16,0x163948]]) {
          quad(panel(0,z-front,7),panel(1,z-front,7),panel(1,z-back,7),panel(0,z-back,7),mix(col,0x297589,j*.051));
        }
        quad(panel(0,z),panel(1,z),panel(1,z,7),panel(0,z,7),0x326074,0x326074,0x0b2539,0x0b2539);
        if(i%2===1) quad(panel(.44,base-1,2),panel(.56,base-1,2),panel(.56,base-159,2),panel(.44,base-159,2),0x46f6f6);
      }
    }
    // A furnace-bright sphere, with grazing reflection and faint atmospheric bands.
    function orb(u: number,v: number): [V,V] {
      const n: V=[sin(v)*cos(u),cos(v),sin(v)*sin(u)];
      const p=add([0,2,-174],n,61);
      const l=dot(n,[-.54,.71,.45]);
      const rim=pow(1-max(0,dot(n,unit(add([0,0,600],p,-1)))),4);
      const band=sin(59*n[1]+6*sin(3*n[0]+n[1])+3*n[2]);
      let c=mix(0x9a160c,0xff560c,l+.67);
      c=mix(c,0xffdb61,pow(max(0,l),1.8));
      c=add(c,[6,9,3],band*.64);
      c=add(c,[153,117,43],rim);
      return [p,c];
    }
    for(let i=0;i<100;i++) for(let j=0;j<64;j++) {
      const u=i*tau/100,v=j*PI/64;
      const [a,A]=orb(u,v),[b,B]=orb(u+tau/100,v),[c,C]=orb(u+tau/100,v+PI/64),[d,D]=orb(u,v+PI/64);
      quad(a,b,c,d,A,B,C,D);
    }
    for(let k=0;k<2;k++) {
      const ring=(t:number,r:number):V=>[r*cos(t),r*(.22*cos(t)+.24*sin(t)), -174+r*.95*sin(t)];
      const r=94+10*k;
      for(let i=0;i<240;i++) {
        if(k && i%4) continue;
        const s=i*tau/240,t=s+tau/240;
        quad(ring(s,r),ring(t,r),ring(t,r+3.0),ring(s,r+3.0),k?0xf9a348:0xffe6a1);
      }
    }
  } else if(index===1) {
    // Layered harbour at dusk.
    rect(-4000,-2200,-3100,8000,2000,0x271f53,0xff9581);
    rect(-4000,-200,-3100,8000,550,0xffb06e,0xe55085);
    rect(-4000,350,-3100,8000,1850,0xe55085,0x19143d);
    disk(200,165,-2200,320,0xfff0a3,0xffba70);
    disk(200,165,-2190,221,0xfffcdb,0xffe690);
    for(let i=0;i<55;i++) rect(rand()*2200-1100,rand()*705-215,-2000+i,30+rand()*270,1+rand()*7,0xffa185);
    for(let layer=0;layer<5;layer++) {
      const z=[-1750,-1150,-730,-435,-165][layer];
      const tint=[0xdb627c,0xb34676,0x77396d,0x432952,0x1a1938][layer];
      const fog=[0xfe9b7a,0xd85a87,0x973b74,0x592c63,0x221f43][layer];
      const scale=(600-z)/600;
      for(let u=-610;u<600;) {
        const w=12+rand()*38, x=u*scale;
        const inGap=Math.abs(u-40)<layer*24;
        const y=(rand()*(inGap?37:80+layer*16)-55-layer*6)*scale;
        const W=w*scale, depth=W*.48;
        const face=mix(tint,0x150f2d,rand()*.28);
        u+=w+2+rand()*13;
        if(layer>=3 && inGap) continue;
        rect(x,-600,z,W,600+y,fog,face);
        for(const side of [x,x+W]) {
          quad([side,y,z],[side,-600,z],[side,-600,z-depth],[side,y,z-depth],mix(face,0xff916c,.31));
        }
        quad([x,y,z],[x+W,y,z],[x+W,y,z-depth],[x,y,z-depth],mix(face,0xff916c,.56));
        rect(x,y,z,W,.98*scale,0xff9967);
        if(rand()<.4) {
          rect(x+W*.25,y,z,W*.5,scale*7,face);
          rect(x+W*.5,y,z,scale,scale*24,face);
          rect(x+W*.5,y+scale*24,z,scale,scale*2,0xffca7d);
        }
        if(layer>0) for(let j=3;j<w-2;j+=4.5) {
          for(let k=5;k<y/scale+150;k+=6) if(rand()<.34) {
            rect(x+j*scale,y-k*scale,z+.5,1.9*scale,2.4*scale,rand()<.15?0xffda84:mix(face,0xf39786,.35));
          }
        }
      }
    }
    // Canal and broken sunset reflections.
    quad([-1300,-131,130],[1300,-131,130],[1300,-131,-760],[-1300,-131,-760],0x121e41,0x121e41,0xf8827c,0xf8827c);
    for(let i=0;i<350;i++) {
      const z=-750*rand(),x=40*(600-z)/600+(rand()-.5)*410;
      const w=rand()*45+4;
      quad([x,-130,z],[x+w,-130,z],[x+w,-130,z-3],[x,-130,z-3],Math.abs(x-75)<48?0xffb96a:0x873a6a);
    }
    rect(-650,-350,24,1300,229,0x110e22);
    rect(-650,-121,24,1300,2,0xee7965);
    for(const x of [-221,211]) rect(x,-125,22,10,500,0x15122c);
  } else if (index === 2) {
    // A faceted trefoil in a softly lit exhibition space.
    rect(-2000,-1100,-900,4000,2200,0x372c56,0x080e21);
    disk(0,0,-895,635,0x745a80,0x19162d);
    disk(0,0,-890,305,0x7d628e,0xffc28e);
    disk(0,0,-889,299,0x645181,0x28213e);
    quad([-800,-133,100],[800,-133,100],[800,-133,-875],[-800,-133,-875],0x141225,0x141225,0x705179,0x705179);
    for(let i=0;i<96;i++) {
      const p=(j:number,y:number):V=>[105*cos(j*tau/96),y,105*sin(j*tau/96)-36];
      quad(p(i,-134),p(i+1,-134),p(i+1,-109),p(i,-109),0x101327);
      quad(p(i,-111),p(i+1,-111),p(i+1,-109),p(i,-109),0xffbd82);
      quad(p(i,-109),p(i+1,-109),[0,-109,-36],[0,-109,-36],0x34304a,0x34304a,0x08091a,0x08091a);
    }
    const path=(t:number):V=>[33*(sin(t)+2*sin(2*t)),16+30*(cos(t)-2*cos(2*t)),75*sin(3*t)-26];
    function tube(t:number,a:number):V {
      const dir=unit(add(path(t+.001),path(t-.001),-1));
      const b=unit(cross(dir,[0,0,1])),n=cross(b,dir);
      return add(add(path(t),b,19*cos(a)),n,19*sin(a));
    }
    for(let i=0;i<90;i++) for(let j=0;j<10;j++) {
      const s=i*tau/90,t=(i+1)*tau/90,u=j*tau/10,v=(j+1)*tau/10;
      const a=tube(s,u),b=tube(t,u),c=tube(t,v),d=tube(s,v);
      const normal=unit(cross(add(b,a,-1),add(d,a,-1)));
      const key=dot(normal,[-.55,.65,.52]), br=dot(normal,[.78,.42,.46]);
      let col=mix(0x0a112d,0x20cfcf,key*.83+.20);
      col=mix(col,0xffa668,br*.95);
      col=add(col,[132,124,118],pow(max(0,key),5)+pow(max(0,br),5)+pow(max(0,normal[2]),14)*.45);
      quad(a,b,c,d,col);
    }
  } else if (index === 3) {
    // The projected scale at the reference eye is convenient for placing distant silhouettes.
    const scale = (z: number) => 1-z/600;
    const tide = -149;
    const moon = 58;
    const sky = -4200;
    const S = scale(sky);
    rect(-6200,-3800,sky,12400,3530,0x293d63,0xf99492);
    rect(-6200,-270,sky,12400,380,0xf99492,0x9176a6);
    rect(-6200,110,sky,12400,920,0x9176a6,0x183669);
    rect(-6200,1030,sky,12400,2800,0x183669,0x020d27);
    disk(moon*S,55*S,sky+3,75*S,0xffd0b1,0x4f568c);
    disk(moon*S,55*S,sky+5,44*S,0xffead5,0xc389a0);
    disk(moon*S,55*S,sky+7,31*S,0xfffce0,0xffe6bd);
    for(let i=0;i<420;i++) {
      const x=860*rand()-430,y=220*rand()+12,r=.16+.62*rand();
      if(hypot(x-moon,y-55)>44) {
        const c=mix(0x496191,0xffebce,rand());
        rect(x*S,y*S,sky+12,r*S,r*S,c);
        if(r>.73) rect((x+.36)*S,(y-.98)*S,sky+12,.13*S,2.7*S,c);
      }
    }
    for(let i=0;i<22;i++) {
      const x=rand()*700-330, y=8+rand()*53;
      for(let j=0;j<4;j++) {
        const h=12+8*rand(),w=130+rand()*230;
        const u=(x+j*12)*S, v=y*S+j*9;
        quad([u-w,v,sky+80],[u+w,v,sky+80],[u+.27*w,v+h,sky+80],[u-.44*w,v+.3*h,sky+80],0xe9a3a4);
      }
    }

    // Snow, long crevasses, and a shaded face on the far volcanic peak.
    const mountain = -2660, M=scale(mountain);
    const summit=(x:number,y:number,d=0):V=>[(x-41)*M,y*M,mountain+d];
    for(const dir of [-1,1]) {
      const flank=dir===1 ? 0x7577ab : 0x333e7a;
      const crag=dir===1 ? 0xe7d8da : 0x98aed5;
      for(let i=0;i<18;i++) {
        const f=i/18,g=f+1/18;
        const h=(t:number)=>65-120*pow(t,.72);
        const point=(t:number)=>summit(dir*(8+181*t),h(t)+1.2*sin(91*t));
        const a=point(f),b=point(g);
        quad(a,b,summit(dir*(8+181*g),-65),summit(dir*(8+181*f),-65),flank,flank,0xb87e9e,0xb87e9e);
        const t=rand();
        const level=max(-58,h(g)-16-35*t);
        const end=summit(dir*(13+260*g),level,2);
        vertex(add(a,[0,0,2]),flank); vertex(add(b,[0,0,2]),flank);
        vertex(end,dir===1?0x4e548e:0x5d619c);
        if(i<4) {
          vertex(add(a,[0,0,4]),crag); vertex(add(b,[0,0,4]),crag);
          vertex(summit(dir*(120*g-4),level+8,4),mix(crag,flank,.5));
        }
      }
    }
    rect(-49*M,-62*M,mountain,16*M,127*M,0x506295,0x435388);
    const snow=[-7,-3,-5,4,0,9,16,11,30], edge=[34,48,30,44,24,46,19,45,33];
    for(let j=0;j<8;j++){
      const c=j<4 ? 0x98b1d5 : 0xf6d9cd;
      quad(summit(-8+2*j,65,6),summit(-6+2*j,65,6),summit(snow[j+1],edge[j+1],6),summit(snow[j],edge[j],6),c,c,mix(c,0x40517f,.35),c);
    }

    // Lake, ripples, and ribbons of moonlight at different distances.
    const water=[[-2910,0xaa779e],[-1420,0x6b6697],[-608,0x345384],[-180,0x143053],[140,0x0c1832]];
    for(let i=1;i<water.length;i++){
      const [a,c]=water[i-1],[b,d]=water[i];
      quad([-3200,tide,a],[3200,tide,a],[3200,tide,b],[-3200,tide,b],c,c,d,d);
    }
    for(let i=0;i<910;i++) {
      const reflected=i<400;
      const z=80-2880*rand(), s=scale(z),w=s*(.6+rand()*15);
      const x=s*(reflected ? moon+42*(rand()-rand()) : 840*rand()-420);
      const col=reflected ? mix(0xa36893,0xffebba,rand()) : mix(0x162b56,0x6a739c,rand());
      const y=tide+rand()+.2;
      quad([x-w,y,z],[x+w,y,z],[x+w*.1,y,z-8*s],[x-w*.4,y,z-8*s],col);
    }
    function pine(x:number,y:number,z:number,r:number,c:Color) {
      rect(x-.02*r,y,z,.04*r,r,c);
      for(let i=0;i<3;i++) {
        const w=r*(.26-.055*i),v=y+i*r*.22;
        vertex([x-w,v,z],c); vertex([x+w,v,z],c); vertex([x,v+.59*r,z],c);
      }
    }
    // Hill silhouettes enter the water at their own true world depth.
    for(let i=0;i<4;i++) {
      const z=[-2040,-1390,-850,-438][i],s=scale(z);
      const c=[0x685c93,0x404678,0x213763,0x112544][i];
      const low=[0xc8849f,0x776a94,0x37527c,0x14203e][i];
      const ridge=(x:number) => tide + s * (i===0?18:0) + s*(
        (i===0?0:-11)+min(110,Math.abs(x-12+33*sin(8*i))*(.19+.23*i))-i*24+
        11*sin(x*.053+3*i)+3.6*sin(x*.15)+2.4*sin(12*x));
      for(let j=-220;j<220;j++) {
        const x=2*j*s,a=ridge(j*2),b=ridge(j*2+2);
        if(max(a,b)<tide)continue;
        quad([x,tide,z],[x+s*2,tide,z],[x+s*2,max(tide,b),z],[x,max(tide,a),z],low,low,c,c);
        if(i>=1 && a>tide+8*s) pine(x,a-3*s,z+1,s*(3+rand()*7),c);
      }
    }

    function beam(x:number,y:number,z:number,w:number,h:number,d:number,c:Color,side:Color,top:Color) {
      rect(x,y,z,w,h,c);
      for(const u of [x,x+w]) quad([u,y,z],[u,y+h,z],[u,y+h,z-d],[u,y,z-d],side);
      for(const v of [y,y+h]) quad([x,v,z],[x+w,v,z],[x+w,v,z-d],[x,v,z-d],v===y ? side : top);
    }
    // A small vermilion torii standing in the lake.
    const gateZ=-587;
    for(const p of [-64,64]) {
      beam(16+p,tide-5,gateZ,11,150,15,0x89243a,0x3e1932,0xf46145);
      beam(14+p,tide-3,gateZ+3,15,29,21,0x161b34,0x151433,0x45223b);
      rect(16+p,-123,gateZ+5,11,123,0x9c2c39,0xec4d36);
    }
    beam(-67,-26,gateZ+8,177,7,30,0xbf3e37,0x4d2135,0xff8653);
    beam(15,-21,gateZ+11,13,22,17,0x4e2431,0x4d2135,0xda7248);
    for(const dir of [-1,1]){
      const p=(u:number,v:number):V=>[21+u*dir,v,gateZ+18];
      quad(p(0,-2),p(97,2),p(102,10),p(0,6),0xdc4537);
      quad(p(0,6),p(105,10),p(114,20),p(0,12),0x241d35);
    }
    // Reflected posts break up toward the viewer.
    for(const side of [-1,1]) for(let i=0;i<34;i++) {
      const x=21+side*64+(rand()-.5)*i*.8;
      const z=gateZ+8*i, y=tide+1.6, w=3+rand()*8;
      quad([x-w,y,z],[x+w,y,z],[x+w,y,z+6],[x-w,y,z+6],mix(0x3e1932,0x243459,i/35));
    }
    // Near and far framing gives the shutters a pronounced opposing parallax.
    for(const dir of [-1,1]) {
      beam(dir*267-14,-300,-88,28,600,22,0x3a1629,0x8c3d34,0xa84b3b);
      beam(dir*177-10,-300,135,20,600,47,0x180f22,0x522037,0x882735);
      rect(dir*169-1,-300,136,2,600,0x9a4933);
      for(let i=0;i<7;i++) rect(dir*(194+6*i),-300,125,2.5,600,0x160e20);
    }
    beam(-700,125,57,1400,65,80,0x200f23,0x4a2032,0x662038);
    beam(-700,-210,65,1400,100,100,0x281429,0x612035,0x463049);
    beam(-700,-115,75,1400,6,117,0x46152c,0x712b35,0x7b4039);
    for(let j=0;j<4;j++) {
      const v=-42+j*29;
      quad([-600,-108,v],[600,-108,v],[600,-108,v+1],[-600,-108,v+1],0x301427);
    }
    function lantern(x:number,y:number,z:number,r:number) {
      const cap=0x291327;
      rect(x-.8,y+1.23*r,z,1.6,210,cap);
      for(const side of [-1,1]){
        rect(x-.54*r,y+side*1.25*r-.09*r,z,.1*r+r,.18*r,cap);
        rect(x-.53*r,y+side*1.25*r,z+1,1.06*r,.043*r,0xd38747);
      }
      rect(x-.7,y-2.1*r,z,1.4,.75*r,0xb73630);
      for(let i=0;i<5;i++) rect(x+(i-2)*1.5-.55,y-2.42*r,z,1.1,.42*r,0xe64630);
      const pt=(t:number,a:number):V=>[x+r*cos(a)*sin(t),y+r*1.42*cos(t),z+r*sin(a)*sin(t)];
      const paper=(t:number,a:number):V=>mix(0xd21a22,0xffe481,pow(sin(t),3)*(.65+.35*sin(a)));
      for(let j=0;j<16;j++)for(let k=0;k<16;k++){
        const a=j*tau/16,b=(j+1)*tau/16,u=.53+k*.13,v=u+.116,w=u+.13;
        quad(pt(u,a),pt(u,b),pt(v,b),pt(v,a),paper(u,a),paper(u,b),paper(v,b),paper(v,a));
        quad(pt(v,a),pt(v,b),pt(w,b),pt(w,a),mix(0x752127,paper(w,a),.43));
      }
    }
    lantern(-141,60,72,21);
    lantern(174,100,-45,14);
    // Blossom sprays beside the eaves and petals drifting out into the lake.
    function bloom(x:number,y:number,z:number,r:number) {
      const c=mix(0xb64370,0xffd2ce,rand());
      for(let k=0;k<5;k++) {
        const a=k*tau/5;
        const petal=(t:number,d:number):V=>[x+cos(t)*r*d,y+sin(t)*r*d,z];
        quad([x,y,z],petal(a-.5,.72),petal(a,1),petal(a+.5,.72),0x982354,c,c,c);
      }
    }
    for(const [x,y,z,d] of [[291,126,-119,-1],[-241,170,-148,1]]){
      for(let k=0;k<5;k++) {
        const h=7+k*12,w=157-k*16;
        quad([x,y,z],[x+d*w,y-h,z],[x+d*w,y-h+.8,z],[x,y+7,z],0x2d1f36);
        for(let i=0;i<32;i++) {
          const t=rand();
          bloom(x+t*w*d+rand()*11,y-h*t+22*rand()-11,z+rand()*24+1,2+rand()*6);
        }
      }
    }
    for(let i=0;i<80;i++) {
      const z=110-rand()*500,x=(rand()-.5)*610,y=rand()*280-140;
      const r=rand()*2.2+.65;
      quad([x-r,y,z],[x,y-r*.6,z+.2],[x+r,y+r*.6,z],[x,y+r*.8,z],0xffb3bc);
    }
  } else if (index === 4) {
    // Brass armillary sphere in a colonnaded observatory.
    rect(-4100,-2300,-3200,8200,2340,0x263552,0x529eaa);
    rect(-4100,40,-3200,8200,2300,0x529eaa,0x153451);
    disk(0,0,-3170,1020,0x56b5bc,0x3c788f);
    disk(0,0,-3150,820,0x60b5bd,0x43788c);
    const floor=-173;
    quad([-990,floor,220],[990,floor,220],[990,floor,-2320],[-990,floor,-2320],
      0x070b21,0x070b21,0x5ba4a7,0x5ba4a7);

    for(const dir of [-1,1]) {
      for(const x of [136,145,194]){
        const a=x*dir, b=a+3*dir, y=floor+1;
        quad([a,y,-2200],[b,y,-2200],[b,y,140],[a,y,140],0x508994,0x508994,0x8e6954,0x8e6954);
      }
    }
    for(let i=0;i<18;i++){
      const z=100-i*135,y=floor+.8;
      quad([-280,y,z],[280,y,z],[280,y,z-4],[-280,y,z-4],mix(0x263552,0x457786,i/18));
    }

    // Receding arcades, their inner edges lit by the oculus.
    for(let i=0;i<9;i++){
      const z=99-167*i-i*i*21;
      const fog=1-exp((z-98)/1470);
      const tint=(c:Color) => mix(c,0x387087,fog);
      const r=215+i*7,h=46+i*10;
      for(const dir of [-1,1]){
        const x=dir*r;
        const body=tint(0x101a2d),flute=tint(0x1d3c4c),rim=tint(0x996543);
        quad([x,floor,z],[x,h,z],[x,h,z-73],[x,floor,z-73],body,flute,tint(0x66bbc3),tint(0x2d687a));
        for(const [a,b,c] of [[0,3,0xffd18a],[3,9,0x30253a],[9,14,0x63412d],[14,34,0x0b1626],
          [34,37,0x445667],[37,58,0x080f20],[58,61,0x926142],[61,64,0x1e1c29]]) {
          rect(dir*(r+a),floor,z,dir*(b-a),h-floor,tint(c),tint(c));
        }
        for(const y of [h-14,h-8,h,floor+31,floor+46]) {
          rect(x-dir*6,y,z+6,76*dir,3,rim);
          quad([x-dir*6,y,z+6],[x-dir*6,y+3,z+6],[x-dir*6,y+3,z-73],[x-dir*6,y,z-73],rim);
        }
        const outer=dir*(r+103);
        rect(outer,floor,z-100,dir*680,880,tint(0x091326),tint(0x253447));
        for(let j=0;j<7;j++) rect(outer+dir*(15+j*32),floor,z-98,dir*3,780,tint(0x21384c),tint(0x9e7954));
        rect(dir*(r+18),h-119,z+1,dir*9,67,tint(0x295469),tint(0x89e2df));
        rect(dir*(r+20),h-116,z+2,dir*5,60,tint(0x6daaa9),tint(0xedffff));
      }
      for(let j=0;j<44;j++) {
        const a=j*PI/44,b=a+PI/44;
        const pt=(t:number,d:number,dz=0):V=>[(r+d)*cos(t),h+(r+d)*sin(t),z+dz];
        const c=tint(j%2?0x141d2e:0x101a2a);
        quad(pt(a,0),pt(b,0),pt(b,0,-73),pt(a,0,-73),tint(0x204255),tint(0x204255),tint(0x74dedb),tint(0x74dedb));
        quad(pt(a,0),pt(b,0),pt(b,4),pt(a,4),tint(0xf1ba71));
        quad(pt(a,4),pt(b,4),pt(b,170),pt(a,170),c);
        quad(pt(a,32,1),pt(b,32,1),pt(b,34,1),pt(a,34,1),tint(0x9a6f52));
      }
    }

    const center:V=[0,0,-63];
    function metal(n:V,blue=false):V {
      const t=dot(n,[-.53,.61,.58]);
      const rim=dot(n,[.72,-.44,.52]);
      const light=.19+.42*t+.43*pow(sin(n[0]*6+n[1]*4+n[2]),4)+.48*pow(rim,5);
      const shade=blue?mix(0x06102a,0x64eddf,light):mix(0x39182a,0xffba57,light);
      return add(shade,[148,162,165],pow(max(t,rim,0),11)+pow(max(0,light),4)*.43);
    }
    function lathe(y:number,end:number,r:number,r2:number,illuminated=false) {
      for(let i=0;i<64;i++){
        const a=i*tau/64,b=a+tau/64;
        const p=(u:number,v:number,R:number):V=>[R*cos(u),v,center[2]+R*sin(u)];
        const c=(u:number):Color=>illuminated ? 0x93fff2 : metal(unit([cos(u),(r-r2)/(end-y),sin(u)]));
        quad(p(a,y,r),p(b,y,r),p(b,end,r2),p(a,end,r2),c(a),c(b),c(b),c(a));
      }
    }
    for(const dir of [-1,1]) {
      for(const [a,b,r,s] of [[124,129,9,13],[129,134,13,13],[134,135,13,7],[135,143,7,7],[143,144,7,13],
        [144,148,13,13],[148,149,13,10],[149,151,10,10],[151,155,10,23],[155,158,23,24],[158,159,24,7],[159,266,7,7]]) {
        lathe(dir*a,dir*b,r,s,a===149);
      }
    }
    lathe(-169,-158,96,23);
    lathe(-171,-169,96,96,true);
    lathe(-176,-171,124,96);

    // Each gimbal is swept along a separate tilted great circle. Bevels, inset
    // tracks and tick marks are geometry, visible even as the ring turns edge-on.
    function gimbal(radius:number,normal:V,blue:boolean,thin=false){
      const axis=unit(normal);
      const u=unit(cross([0,1,0],axis)),v=cross(axis,u);
      const radial=(t:number):V=>add(add([0,0,0],u,cos(t)),v,sin(t));
      const profile: [number,number][] = thin
        ? [[-2,-2],[2,-2],[2,2],[-2,2]]
        : [[-6,-3],[-4,-6],[4,-6],[6,-3],[6,3],[4,6],[-4,6],[-6,3]];
      const N=120;
      for(let j=0;j<N;j++) {
        const a=j*tau/N,b=(j+1)*tau/N;
        const point=(t:number,x:number,y:number) => add(add(center,radial(t),radius+x),axis,y);
        for(let i=0;i<profile.length;i++) {
          const [x,y]=profile[i],[w,h]=profile[(i+1)%profile.length];
          const shade=(t:number) => {
            const n=unit(add(add([0,0,0],radial(t),h-y),axis,x-w));
            const bevel=metal(n,blue);
            return i===5 ? mix(bevel,blue ? 0x5ed3da:0xf9bd69,.76) : bevel;
          };
          quad(point(a,x,y),point(b,x,y),point(b,w,h),point(a,w,h),shade(a),shade(b),shade(b),shade(a));
        }
        if(!thin) {
          const long=j%5===0;
          const c=long?0x171526:0x502832;
          const t=a+(long?.02:.011);
          quad(point(a,3,6.1),point(t,3,6.1),point(t,long?-3:0,6.1),point(a,long?-3:0,6.1),c);
          for(const d of [-1,1]) {
            const x=d*6.1;
            quad(point(a,x,-1),point(b,x,-1),point(b,x,1),point(a,x,1),blue?0xb7fff6:0xffe6a8);
          }
        }
      }
    }
    gimbal(120,[-.26,0,1],false);
    gimbal(100,[.42,-.9,.37],false);
    gimbal(80,[.77,.52,.52],true);
    gimbal(61,[-.86,.27,.68],false,true);

    // Suspended crystal with split, luminous facets.
    const tip:V=add(center,[0,49,0]), foot:V=add(center,[0,-49,0]);
    const cut=(a:number,y:number,r:number):V=>add(center,[r*cos(a),y,r*sin(a)]);
    for(let i=0;i<12;i++){
      const a=i*tau/12,b=a+tau/12;
      for(const d of [-1,1]){
        const p=cut(a,d*7,33), q=cut(b,d*7,33), r=cut((a+b)/2,d*25,22);
        const c=[0x087acc,0x45f5ff,0xd3ffff,0x29b4d7][i%4];
        vertex(p,0xb6ffff);vertex(r,c);vertex(q,0x78edff);
        vertex(p,c);vertex(r,0x3eddff);vertex(d===1?tip:foot,0xe6ffff);
        vertex(q,0x0071ab);vertex(r,c);vertex(d===1?tip:foot,0xffffff);
      }
      quad(cut(a,-7,33),cut(b,-7,33),cut(b,7,33),cut(a,7,33),0x6bcdfa,0x91f7ff,0xf1ffff,0xb4ffff);
    }
    for(let i=0;i<360;i++) {
      const z=140-rand()*1010,x=(rand()-.5)*1140,y=rand()*555-170;
      const r=rand()*1.25+.3;
      quad([x-r,y,z],[x,y+r,z],[x+r,y,z],[x,y-r,z],rand()<.4?0xffcd76:0x9afffa);
    }
  }
  return new Float32Array(data);
}
