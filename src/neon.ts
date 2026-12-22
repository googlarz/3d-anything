import {sculpt} from './sculpt.js';
// Neon Standoff. Authored in millimetres, lit in vertex colors, no textures.
type Point=[number,number,number];
type Color=number|Point;
const {sin,cos,PI}=Math;
const rgb=(c:Color):Point=>typeof c==='number'?[c>>16,c>>8&255,c&255]:c;
function tint(a:Color,b:Color,t:number):Point{
  const c=rgb(b);
  return rgb(a).map((v,i)=>v+(c[i]-v)*t) as Point;
}
// Only the two ground-based sets need an eye-height constraint. Match
// velocity at the join and retain at least 18 mm above the road surface.
export function galleryEye<T extends {y:number}>(index:number,eye:T):T{
  if((index!==2&&index!==4)||eye.y>=-.025)return eye;
  return {...eye,y:-.025-.032*Math.tanh((-.025-eye.y)/.032)};
}
// A single dive on entry. Zero is the final, stationary pose.
export function diveOffset(ms:number){
  const t=Math.max(0,Math.min(1,(ms-320)/850));
  return -.54*(1-t*t*(3-2*t));
}
export function standoff(){return gallery(5)}
export function gallery(index:number){
  const data:number[]=[];
  let seed=7623;
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  const black=0x070817,ink=0x111028,steel=0x47536a,blue=0x0ae7ff,ice=0xbaffff,
    red=0xff185e,pink=0xff60ae,plum=0x721545,violet=0x853eff;
  function v([x,y,z]:Point,c:Color){
    const [r,g,b]=rgb(c);data.push(x/1000,y/1000,z/1000,r/255,g/255,b/255);
  }
  function quad(a:Point,b:Point,c:Point,d:Point,l:Color,r=l,u=r,w=l){
    v(a,l);v(b,r);v(c,u);v(c,u);v(d,w);v(a,l);
  }
  function rect(x:number,y:number,z:number,w:number,h:number,c:Color,top=c){
    quad([x,y,z],[x+w,y,z],[x+w,y+h,z],[x,y+h,z],c,c,top,top);
  }
  function line(a:Point,b:Point,width:number,c:Color,end=c){
    const dx=b[0]-a[0],dy=b[1]-a[1],s=width/2/Math.hypot(dx,dy);
    const p=([x,y,z]:Point,k:number):Point=>[x+k*dy*s,y-k*dx*s,z];
    quad(p(a,-1),p(a,1),p(b,1),p(b,-1),c,c,end,end);
  }
  function ring(x:number,y:number,z:number,r:number,hole:number,c:Color,edge=c){
    const p=(t:number,d:number):Point=>[x+d*cos(t),y+d*sin(t),z];
    const steps=r<=13?24:64;
    for(let i=0;i<steps;i++){
      const a=i*tau/steps,b=(i+1)*tau/steps;
      quad(p(a,hole),p(b,hole),p(b,r),p(a,r),c,c,edge,edge);
    }
  }
  // Faceted cross-sections, either upright or pointing out of the screen.
  type Section=[number,number,number,number,number];
  function shell(rows:Section[],colors:Color[],forward=false,cut=.32){
    const loop=([x,y,z,w,h]:Section):Point[]=>{
      const k=1-cut;
      return [[-1,-k],[-1,k],[-k,1],[k,1],[1,k],[1,-k],[k,-1],[-k,-1]]
        .map(([a,b])=>forward?[x+a*w,y+b*h,z]:[x+a*w,y,z+b*h]);
    };
    // Bake a soft key and reflected neon into metal facets. Keep distant
    // debris dark and allow the timber posts to pick up lantern light.
    function shade(p:Point,base:Color){
      const [x,y,z]=p;
      if(index===0)return tint(base,black,.33);
      if(index===4)return tint(base,0xffb564,.42*Math.exp(-Math.abs(y-22)/26));
      const key=Math.exp(-Math.abs(y+z*.21-57)/32);
      const rim=Math.exp(-Math.abs(y-x*.28+35)/23);
      const shadow=tint(base,0x010516,.5*(1-key));
      return tint(tint(shadow,0xb7eaff,key*.34),0xff4076,rim*.23);
    }
    let last=loop(rows[0]);
    for(const row of rows.slice(1)){
      const next=loop(row);
      for(let j=0;j<8;j++){
        const i=(j+1)%8;
        const c=colors[j];
        quad(last[j],last[i],next[i],next[j],shade(last[j],c),shade(last[i],c),shade(next[i],c),shade(next[j],c));
      }
      last=next;
    }
    for(const [section,col] of [[rows[0],colors[6]],[rows[rows.length-1],colors[2]]] as const){
      const pts=loop(section);
      for(let j=1;j<7;j++){v(pts[0],shade(pts[0],col));v(pts[j],shade(pts[j],col));v(pts[j+1],shade(pts[j+1],col))}
    }
  }
  const armor=[0x0874a2,0x4583a6,0x161b2c,0x512039,0xb71954,plum,black,ink];
  const coat=[blue,0x09587d,0x182043,0x321331,red,plum,ink,black];
  // Base lighting is baked once. View-dependent highlights are computed on the GPU.
  const tau=2*PI, gold=0xffac37, sun=0xfffcca;
  function sparks(n:number,c:Color,depth=200){
    for(let i=0;i<n;i++){
      const x=rand()*990-495,y=rand()*500-250,z=depth-rand()*650;
      const r=.2+rand()**5*1.6;
      line([x-r,y,z],[x+r,y,z],r,c,0xffffff);
      if(r>1.5)line([x,y-2*r,z],[x,y+2*r,z],.45,c,sun);
    }
  }
  if(index===0){
    // Accretion disk split into a lensed far arc and a near tilted plane.
    rect(-2400,-1200,-1900,4800,2400,black,0x070817);
    ring(0,0,-900,630,0,0xa14523,black);
    for(let i=0;i<1800;i++){
      const x=rand()*2150-1075,y=rand()*1100-550,z=-890+rand()*350;
      const r=.55+rand()**8*2.7;
      line([x-r,y,z],[x+r,y,z],r,ice,sun);
      if(r>3)line([x,y-6,z],[x,y+6,z],.9,blue,sun);
    }
    ring(0,0,-335,146,0,black);
    for(let i=0;i<90;i++){
      const r=146+i*2.9;
      const c=tint(sun,0xff7629,Math.min(1,i/29));
      const lit=tint(c,black,Math.min(.98,.35*rand()+i/130));
      const p=(a:number,d:number):Point=>[d*cos(a),d*sin(a)*.12+d*cos(a)*.16,-335+d*sin(a)];
      for(let j=0;j<72;j++){
        const a=tau*j/72,b=tau*(j+1)/72;
        const col=tint(lit,sun,rand()*.09+.18*(1+cos(a))**2*Math.exp(-i/24));
        quad(p(a,r),p(b,r),p(b,r+3),p(a,r+3),col);
        if(i<42&&j<36){
          const q=(t:number,d:number):Point=>[d*cos(t),d*(1-i*.006)*sin(t)+d*cos(t)*.16,-340-i];
          quad(q(a,r),q(b,r),q(b,r+4),q(a,r+4),lit);
        }
      }
    }
    ring(0,0,-330,147,143,sun,gold);
    for(let i=0;i<135;i++){
      const x=(rand()-.5)*760,y=(rand()-.5)*330,z=rand()*310-100;
      if(Math.hypot(x,y)<100)continue;
      const r=rand()**4*14+1;
      shell([[x,y-r,z,r*.38,r*.5],[x-r*.2,y,z,r,r],[x,y+r*.65,z,r*.6,r*.4]],
        x<0?[ink,black,black,plum,gold,steel,ink,ink]:[gold,plum,black,black,ink,steel,ink,ink]);
    }
  }else if(index===1){
    // Duskmaw. The distant cavern stays fixed during the dive.
    rect(-2500,-1400,-1800,5000,2800,0x03010d,0x07152a);
    ring(0,40,-1600,856,0,0x176f96,0x05091b);
    ring(0,49,-1500,346,0,0xffffff,0x72dded);
    for(let i=0;i<330;i++){
      const x=rand()*1640-820,y=rand()*760-380,z=-1100+rand()*550;
      line([x,y,z],[x+2,y+rand()*9,z],rand()*2,plum,gold);
    }
    for(const s of [-1,1])for(let i=0;i<40;i++){
      const x=s*(240+rand()*580),z=-1300+rand()*800,y=rand()*320-220;
      shell([[x,-540,z,69,67],[x,y-47,z,49,35],[x-s*12,y,z,1,1]],
        [steel,ink,black,black,ink,plum,ink,black]);
    }
    const hide=[0x28738b,0x5597b2,0x252031,0x491d37,0x891838,ink,black,ink];
    shell([[0,-91,-84,5,9],[0,-44,-41,32,31],[0,2,-25,54,34],[0,27,-16,28,21]],hide);
    for(let j=0;j<7;j++){
      const y=-25-j*8;
      shell([[0,y-7,1-j*6,7,3],[0,y,5-j*6,25-j*2,8]],hide);
    }
    for(const s of [-1,1]){
      // Radial wing bones and scalloped, tensioned membrane.
      const pivot:Point=[s*109,91,-33];
      const tips:Point[]=[[s*265,42,-134],[s*203,-21,-113],[s*141,-59,-95],[s*82,-64,-72],[s*25,-39,-38]];
      const blend=(a:Point,b:Point,t:number):Point=>a.map((v,i)=>v+(b[i]-v)*t) as Point;
      for(let j=0;j<4;j++){
        function membrane(t:number,u:number):Point{
          const edge=blend(tips[j],tips[j+1],t);
          edge[1]+=sin(PI*t)*25;
          const p=blend(pivot,edge,u);
          p[2]+=sin(PI*t)*sin(PI*u)*26;
          return p;
        }
        const light=(t:number,u:number)=>tint(0x190f29,0xff3d42,sin(PI*t)**.6*(.15+.67*sin(u*PI)));
        for(let k=0;k<14;k++)for(let m=0;m<10;m++){
          const a=k/14,b=(k+1)/14,c=m/10,d=(m+1)/10;
          quad(membrane(a,c),membrane(b,c),membrane(b,d),membrane(a,d),light(a,c),light(b,c),light(b,d),light(a,d));
        }
        line(pivot,tips[j],5,steel,black);
        line(pivot,tips[j],1.3,ice,red);
      }
      line([s*27,1,-29],pivot,16,ink,steel);
      line([s*29,10,-27],[s*109,98,-31],2,blue,ice);
      line([s*109,98,-31],tips[0],3,ice,blue);
      // Reaching forelimbs and three hooked talons on each side.
      shell([[s*40,-3,-14,19,21],[s*84,-19,20,16,21],[s*82,-22,64,23,17]],hide,true);
      for(let j=-1;j<=1;j++){
        const x=s*(79+j*17),y=-22-j*7;
        shell([[x,y,60,8,9],[x+s*4,y-8,86,8,7],[x-s*3,y-17,106,4,4],[x-s*10,y-21,116,.3,.3]],
          [steel,ice,0xffd5aa,gold,plum,ink,black,steel],true);
      }
      shell([[s*22,23,0,17,12],[s*46,64,-19,11,7],[s*51,91,-35,1,1]],hide);
    }
    // Rounded skull and cheekbones. The light follows the ellipsoid normal.
    function muscle(x:number,y:number,z:number,w:number,h:number,d:number){
      function surface(i:number,j:number):[Point,Color]{
        const a=i*tau/28,b=(j/14-.5)*PI;
        const u=cos(a)*cos(b),v=sin(b),t=sin(a)*cos(b);
        const key=Math.max(0,v*.76-u*.46+t*.39);
        const c=tint(0x100b1b,0x645268,key);
        return [[x+w*u,y+h*v,z+d*t],tint(c,u>0?0xc44239:0x43899a,Math.abs(u)**4*.74)];
      }
      for(let j=0;j<14;j++)for(let i=0;i<28;i++){
        const [a,b,c,d]=[surface(i,j),surface(i+1,j),surface(i+1,j+1),surface(i,j+1)];
        quad(a[0],b[0],c[0],d[0],a[1],b[1],c[1],d[1]);
      }
    }
    muscle(0,7,10,46,46,46);
    for(const s of [-1,1]){
      muscle(s*27,-3,34,13,22,17);
      muscle(s*77,-17,40,26,19,23);
      for(let j=0;j<6;j++){
        const x=s*(23+j*2);
        line([x,7-j*2,56-j],[x+s*14,4-j*4,32-j],1.7,plum,steel);
        line([s*(8+j*4),18+j*2,55-j],[s*(14+j*3),38+j,36-j],1.4,ink,steel);
      }
    }
    ring(0,-10,61,26,17,0x8c1e39,ink);
    ring(0,-10,62,23,0,0x010108,0x570b26);
    for(const s of [-1,1]){
      quad([s*5,10,64],[s*35,25,48],[s*29,11,55],[s*12,6,65],gold,red,gold,sun);
      line([s*11,9,66],[s*27,17,57],4,sun,gold);
      line([s*17,10,65],[s*18,16,63],1.8,black,ink);
      line([s*6,15,66],[s*38,31,44],5,ink,steel);
      for(let i=0;i<5;i++){
        const x=s*(2+i*4),y=8-i*1.6;
        for(const sign of [-1,1]){
          v([x-2,-10+sign*(y+10),66],gold);
          v([x+2,-10+sign*(y+10),66],sun);
          v([x*.83,-10+sign*(y+3-(i===3?6:0)),74],ice);
        }
      }
    }
  }else if(index===2){
    // Midnight express: vanishing road, layered skyline and wedge-shaped coupe.
    rect(-2000,-1100,-1700,4000,2200,red,0x170338);
    ring(0,84,-1350,324,0,red,sun);
    for(let i=0;i<13;i++)rect(-330,175-i*26,-1340,660,3+i*.95,0xb52374);
    for(const s of [-1,1])for(let i=0;i<70;i++){
      const x=s*(162+rand()*780),h=rand()*395,z=-1120+i*13;
      rect(x,-100,z,45,h,ink,0x3e165e);
      rect(x,-100,z+1,2,h,pink,blue);
      for(let j=0;j<h-10;j+=10)if(rand()<.6)rect(x+5,j-100,z+1,rand()*34,2,rand()<.5?pink:violet);
    }
    quad([-1300,-76,1500],[1300,-76,1500],[1300,-76,-1250],[-1300,-76,-1250],0x01030a,0x01030a,0x372343,0x372343);
    for(let i=-16;i<=16;i++){
      line([i*62,-75,292],[i*62+.01,-75,-1240],1.1,0x2386ae,plum);
      line([-1200,-75,i*60-580],[1200,-75,i*60-580], .6,plum);
    }
    shell([[0,-46,-140,90,27],[0,-39,45,103,23],[0,-44,93,97,15]],coat,true,.29);
    shell([[0,-24,-163,68,6],[0,9,-90,64,5],[0,10,-46,61,4],[0,-20,32,87,3]],armor,true);
    for(const s of [-1,1]){
      quad([0,10,-41],[s*59,10,-41],[s*84,-17,34],[0,-17,34],0xf758bb,plum,black,ink);
      quad([0,-16,34],[s*86,-16,34],[s*95,-29,94],[0,-29,94],violet,red,0x621186,ink);
      line([s*59,12,-40],[s*87,-16,35],3,pink);
      line([s*87,-16,35],[s*95,-29,96],2,ice);
      // Tread and curved rubber sidewalls, with metal wheel hubs.
      for(const z of [-96,54]){
        const hub=s*86;
        const wheel=(a:number,w:number,r:number):Point=>[hub+s*w,-52+r*cos(a),z+r*sin(a)];
        for(let j=0;j<32;j++){
          const a=j*tau/32,b=(j+1)*tau/32;
          quad(wheel(a,-12,24),wheel(b,-12,24),wheel(b,12,24),wheel(a,12,24),j%2?0x121222:black);
          quad(wheel(a,12,24),wheel(b,12,24),wheel(b,12,0),wheel(a,12,0),black,black,steel,steel);
        }
      }
      for(let i=0;i<6;i++)rect(s*(42+i*8)-3,-42,95,6,9,blue,0xffffff);
      line([s*94,-47,96],[s*23,-47,96],2,ice,blue);
      line([s*86,-21,20],[s*110,-11,27],4,pink);
      rect(s*110-9,-14,29,18,7,black,pink);
      line([s*60,14,-43],[0,14,-43],2,ice,pink);
      line([s*80,-26,95],[s*24,-26,95],1.6,pink,violet);
      for(let i=0;i<6;i++){
        const x=s*(42+i*8);
        rect(x-3,-38,96,6,3,ice,0xffffff);
        for(let j=0;j<26;j++){
          const z=91+j*7+rand()*3,w=rand()*6;
          const c=tint(ice,ink,Math.min(1,.32+j/33+rand()*.28));
          quad([x-w,-74,z],[x+w,-74,z],[x+w,-74,z+4],[x-w,-74,z+4],c);
        }
      }
      for(let i=0;i<20;i++){
        const x=s*(130+rand()*220),z=rand()*290;
        const y=rand()*140-75;
        line([x,y,z],[x+110*s,y+4,z+145],rand()*2.2,red,ice);
      }
    }
    for(let i=0;i<6;i++){
      const y=-18-i*1.6,z=40+i*10;
      rect(-29+i*2,y+2,z,58-i*4,1.1,pink,violet);
    }
    rect(-96,-60,96,192,3,pink,sun);rect(-32,-54,97,64,12,black);
    for(const s of [-1,1]){
      for(let i=0;i<12;i++){
        const x=s*(25+i*5.7);
        line([x,-57,98],[x+s*3,-50,98],2,black,steel);
      }
      line([s*7,-15,34],[s*48,9,-38],2,plum,pink);
      line([s*10,-15,34],[s*51,9,-38],.7,steel,ice);
    }
    for(let i=0;i<4;i++)rect(-28,-53+i*3,98,56,1,steel);
  }else if(index===3){
    rect(-1900,-1100,-1600,3800,2200,0x010514,0x074868);
    sparks(950,0x28cfe9);
    function jelly(x:number,y:number,z:number,r:number,c:number){
      for(let j=0;j<24;j++){
        const t=j*tau/24;
        const length=.045+.035*rand();
        const p=(i:number):Point=>[x+r*(.7*cos(t)+.12*sin(i*.28+t)+i*.009+.06*sin(i*.57)),y-i*r*length,z+r*.61*sin(t)];
        for(let i=0;i<47;i++)line(p(i),p(i+1),r*(j%3?.009:.03),tint(j%3?blue:c,ink,i/47));
      }
      for(let j=0;j<72;j++){
        const a=j*tau/72,b=(j+1)*tau/72;
        const p=(t:number,u:number):Point=>[x+r*cos(t)*cos(u),y+r*(.87*sin(u)+.045*cos(12*t)*cos(u)),z+r*sin(t)*cos(u)];
        for(let k=0;k<14;k++){
          const u=k*PI/28,w=(k+1)*PI/28;
          const col=(i:number)=>{
            const shade=tint(c,0x071044,.76*(sin(i*PI/14)**2)*(.85+.15*cos(12*a)));
            const glint=Math.exp(-((i-8)**2)/7-((a-4.1)**2)*12);
            return tint(shade,ice,Math.max(glint,.92*Math.exp(-i*.8)));
          };
          quad(p(a,u),p(b,u),p(b,w),p(a,w),col(k),col(k),col(k+1),col(k+1));
        }
      }
    }
    jelly(-245,62,-380,63,blue);jelly(252,103,-550,54,pink);
    jelly(-34,16,55,78,pink);jelly(95,-23,174,36,blue);
  }else if(index===4){
    rect(-2400,-1100,-1800,4800,2200,0xf55063,0x260b58);
    ring(0,127,-1550,297,0,0xffab8b,sun);
    for(let j=0;j<3;j++)for(let i=-34;i<34;i++){
      const x=i*52,z=-1420+j*139;
      const h=(x:number)=>Math.abs(x)*.25+sin(x*.012+j)*47-j*40;
      quad([x,-420,z],[x+52,-420,z],[x+52,h(x+52),z],[x,h(x),z],ink,ink,plum,plum);
    }

    quad([-1300,-85,1500],[1300,-85,1500],[650,-85,-1150],[-650,-85,-1150],black,black,plum,plum);
    // Wet timber with broken reflections under each lantern.
    for(let j=0;j<70;j++){
      const z=320-j*21,c=tint(0x100d22,0x563044,rand()*.48);
      quad([-164,-84,z],[164,-84,z],[164,-84,z-20],[-164,-84,z-20],c,c,ink,ink);
      for(const s of [-1,1])for(let i=0;i<9;i++){
        const x=s*(90+rand()*44),w=rand()*24,d=z-rand()*19;
        const l=tint(c,0xff8054,rand()*.66);
        quad([x-w,-83,d],[x+w,-83,d],[x+w,-83,d-1],[x-w,-83,d-1],c,l,l,c);
      }
    }
    for(let i=0;i<7;i++){
      const z=83-i*187;
      for(const s of [-1,1]){
        const x=s*145;
        shell([[x,-88,z,13,13],[x,93,z,9,9]], [plum,red,0xe53023,plum,black,black,black,ink]);
        rect(x-15,-85,z+14,30,31,black,ink);
        line([0,92,z],[s*197,108,z],16,black);
        line([0,84,z+2],[s*192,100,z+2],4,gold,red);
        const l=s*111;
        rect(l-1,33,z,2,34,black);
        ring(l,22,z+1,12,0,sun,0xe6421d);
        for(let k=-8;k<=8;k+=4){
          const w=Math.sqrt(144-k*k);
          rect(l-w,22+k,z+2,2*w,.52,0xb05529);
        }
        for(const y of [10,33])rect(l-7,y,z+2,14,3,black);
      }
      rect(-176,57,z+11,352,11,plum,red);
      rect(-13,50,z+12,26,35,gold);rect(-11,52,z+13,22,31,black);
      for(let j=0;j<3;j++)rect(-6,61+j*6,z+14,12,2,gold);
    }
    for(const s of [-1,1])for(let i=0;i<320;i++){
      const x=s*(185+rand()*210),y=125-rand()*65+(245-Math.abs(x))*.31,z=rand()*190-65;
      const r=rand()*8+2;
      const c=rand()<.4?0xff9fa9:0xbe324f;
      quad([x-r,y,z],[x,y-r*.6,z+3],[x+r,y+r*.7,z],[x,y+r,z],plum,c,c,pink);
    }
    for(let i=0;i<730;i++){
      const x=rand()*830-415,y=rand()*380-190,z=rand()*940-700;
      line([x,y,z],[x+rand()*7+.5,y+rand()*6-3,z],1+rand()*3,pink,sun);
    }
  }else if(index===6){
    // Vermilion dusk behind a mountain pass.
    const lacquer=0x740f21,scarlet=0xe52c22,brass=0xe49e42,shadow=0x070b16;
    const silk=[0x30485a,0x598294,0x1d2634,0x461e2b,0x881b22,shadow,ink,black];
    const plates=[0x194358,0x447084,0x151825,0x331627,0x9e2522,ink,black,black];
    rect(-2400,-1350,-1900,4800,2700,0xffcb88,0x103554);
    ring(210,108,-1560,395,0,0xff3021,0xff9a53);
    for(let j=0;j<4;j++){
      const h=(x:number)=>-88-j*22+Math.abs(x)*.24+66*sin(x*.009+j*2)+18*sin(x*.043+j);
      const z=-1450+j*222;
      for(let x=-1600;x<1600;x+=16){
        const c=tint(0x5c737d,0x102637,j/3);
        quad([x,-650,z],[x+16,-650,z],[x+16,h(x+16),z],[x,h(x),z],ink,ink,c,c);
      }
    }
    for(const s of [-1,1]){
      const x=s*346,z=s<0?-474:-640;
      rect(x-32,-560,z,64,681,shadow);
      for(let j=0;j<5;j++){
        const y=-52+j*46,w=81-j*7;
        for(const a of [-1,1]){
          quad([x,y+25,z+2],[x+a*w,y+9,z+2],[x+a*(w-13),y,z+3],[x,y-3,z+3],ink,shadow,shadow,black);
          line([x,y-3,z+4],[x+a*w,y+8,z+4],2,brass,shadow);
        }
        for(let k=-2;k<=2;k++)rect(x+k*10-3,y-17,z+1,6,9,scarlet,brass);
      }
      line([x,120,z],[x,182,z],3,shadow);
    }
    // Cuirass, layered shoulder guards and silk lacing.
    shell([[-27,-209,-87,102,62],[-30,-63,-69,104,61],[-33,0,-74,76,45],[-35,18,-77,28,30]],silk);
    for(const s of [-1,1]){
      for(let j=0;j<7;j++){
        const y=-22-16*j,x=-32+s*(91+j*3);
        const a:Point=[x-s*29,y+11,4+j],b:Point=[x+s*25,y,1+j];
        quad(a,b,[b[0]+s*4,y-15,4+j],[a[0],y-4,9+j],lacquer,scarlet,shadow,black);
        line(a,b,2.4,brass,0xffdc83);
        for(let k=-1;k<=1;k++)line([x+k*12,y,12+j],[x+k*12+s*2,y-9,13+j],2.2,black,brass);
      }
      for(let j=0;j<7;j++){
        const y=-31-j*15;
        line([-34,y,14],[-34+s*60,y+14,11],11,ink,lacquer);
        line([-34,y+6,15],[-34+s*60,y+20,12],1.2,brass,scarlet);
      }
    }
    // Kabuto helmet, crescent crest and a ridged menpo mask.
    shell([[-34,2,-40,24,21],[-34,24,-43,37,35],[-34,63,-46,45,43],[-34,85,-50,35,34],[-34,96,-50,12,15]],plates);
    for(const s of [-1,1]){
      for(let j=0;j<5;j++){
        const x=-34+s*(46+j*3),y=51-j*14;
        line([x-s*10,y+6,-7],[x+s*13,y-2,-30],13,lacquer,black);
        line([x-s*10,y+11,-6],[x+s*13,y+3,-29],2,brass,scarlet);
      }
      const arc=(t:number,d:number):Point=>[-34+s*(69*sin(t*1.38)-d*t*(1-t)*19),67+53*t*t+18*d*(1-t),12-25*t*t];
      for(let j=0;j<22;j++){
        const a=j/22,b=(j+1)/22;
        quad(arc(a,0),arc(b,0),arc(b,1),arc(a,1),0x8c4a18,0x8c4a18,sun,sun);
      }
      quad([-34,72,17],[-34+s*63,62,-8],[-34+s*43,55,-5],[-34,56,19],ink,brass,shadow,black);
      line([-34,57,20],[-34+s*53,58,0],2.3,brass,sun);
      quad([-34,54,12],[-34+s*38,54,0],[-34+s*32,29,1],[-34,26,17],shadow,black,ink,shadow);
      line([-34+s*7,42,19],[-34+s*29,48,8],3.4,0xffba39,red);
      quad([-34,38,22],[-34+s*35,40,9],[-34+s*23,10,7],[-34,-3,14],scarlet,lacquer,shadow,ink);
      line([-34+s*5,25,24],[-34+s*26,30,16],3,black,brass);
      for(let j=0;j<4;j++)line([-34+s*(3+4*j),15+j,21],[-34+s*(3+4*j),11+j,22],2,brass,sun);
      line([-34+s*18,16,20],[-34+s*20,24,21],2.6,brass,sun);
    }
    ring(-34,69,21,10,0,brass,shadow);ring(-34,69,22,6,0,sun,brass);
    for(let i=0;i<5;i++){
      const y=-86+i*12;
      for(const s of [-1,1]){
        line([-34+s*9,y,23],[-34+s*18,y+6,23],2,brass,lacquer);
        line([-34+s*9,y+6,23],[-34+s*18,y,23],2,brass,lacquer);
      }
    }
    // Two hands grip the wrapped hilt, with a circular guard beyond the fingers.
    shell([[-114,-95,-27,34,32],[-87,-99,12,28,25],[-15,-72,50,24,19]],silk,true);
    shell([[69,-81,-36,31,34],[59,-84,26,28,27],[21,-51,76,21,19]],plates,true);
    line([-41,-93,27],[25,-41,101],14,black,lacquer);
    for(let j=0;j<2;j++)for(let k=0;k<4;k++){
      const x=-23+j*31+k*4,y=-78+j*24+k*3,z=48+j*30+k*4;
      shell([[x,y,z,9,8],[x-3,y+1,z+9,8,7],[x-4,y,z+13,6,5]],plates,true);
      line([x-9,y+3,z+14],[x+1,y-2,z+14],1.4,brass,shadow);
    }
    ring(24,-40,110,24,0,shadow,0x613418);
    ring(24,-40,111,24,21,0x986127,sun);
    ring(24,-40,112,13,9,brass,shadow);
    // A hollow-ground blade with distinct spine, bevel and foreshortened tip.
    const edge=(t:number,w:number):Point=>{
      const r=t>.79?(1-t)/.21:1;
      return [24+34*t+w*8*r,-40+52*t+6*t*t-w*3*r,113+111*t+(1-Math.abs(w))*4*r];
    };
    for(let i=0;i<32;i++){
      const a=i/32,b=(i+1)/32;
      quad(edge(a,-1),edge(b,-1),edge(b,0),edge(a,0),0x385578,0x385578,ice,ice);
      quad(edge(a,0),edge(b,0),edge(b,1),edge(a,1),steel,steel,shadow,shadow);
      line(edge(a,-1),edge(b,-1),1.2,ice,sun);
    }
    for(let i=0;i<560;i++){
      const x=rand()*850-425,y=rand()*420-210,z=rand()*700-520;
      if(Math.abs(x)<103&&z>0)continue;
      line([x,y,z],[x+rand()*7+.2,y+rand()*5,z],rand()*2.2+.3,scarlet,rand()>.5?brass:sun);
    }
  }else{
    // Distant skyline and luminous eclipse.
    rect(-1700,-1050,-1580,3400,2100,0x04031c,0x351454);
    ring(-112,100,-1250,790,0,0xe72184,0x26124c);
    ring(-112,100,-1248,358,0,0xff427b,0xffb06d);
    for(let i=0;i<13;i++)rect(-500,72-i*26,-1247,780,3+i*1.6,0x8c1c66);
    for(let layer=0;layer<3;layer++){
      const z=-980+layer*235;
      for(let x=-990;x<990;){
        const w=35+rand()*86,top=-110+rand()*215+Math.abs(x)*.63-layer*55;
        const t=layer/3,base=tint(0x592065,black,t);
        rect(x,-610,z,w,top+610,0x090d28,base);
        rect(x,top,z,2,rand()*85,base);
        rect(x+w*.23,top,z,w*.5,rand()*23,base);
        for(let y=top-9;y>-320;y-=12)for(let k=4;k<w-6;k+=10)
          if(rand()<.34)rect(x+k,y,z+1,6,rand()*4+1,rand()<.16?pink:tint(base,blue,rand()*.45));
        if(rand()<.52)rect(x+3,top-125,z+2,2,125,rand()<.5?red:blue);
        x+=w+4;
      }
    }
    for(const s of [-1,1]){
      for(let j=0;j<5;j++){
        const x=s*(244+j*51),z=-288+j*54;
        rect(x-23,-360,z,46,690,black,0x1e1235);
        rect(x-19*s,-350,z+1,1.8,700,s<0?blue:red);
        for(let k=0;k<30;k++)rect(x-15,k*17-230,z+2,31,3,rand()<.2?pink:0x432057);
      }
      for(let j=0;j<4;j++)for(let i=0;i<26;i++){
        const p=(t:number):Point=>[s*(92+t*315),245-j*12-126*sin(t*PI)+j*10*t,-380+j*32];
        line(p(i/26),p((i+1)/26),1+j*.35,black);
      }
    }
    // Vertical sign, hand-drawn strokes for the word NIGHT.
    rect(166,-96,-155,44,214,ink);
    for(const x of [166,208])rect(x,-96,-154,2,214,red);
    const letters=[[[0,0,0,6],[0,6,4,0],[4,0,4,6]],[[0,6,4,6],[2,6,2,0],[0,0,4,0]],[[4,6,0,6],[0,6,0,0],[0,0,4,0],[4,0,4,3],[4,3,2,3]],[[0,0,0,6],[0,3,4,3],[4,0,4,6]],[[0,6,4,6],[2,6,2,0]]];
    letters.forEach((letter,i)=>letter.forEach(([a,b,c,d])=>{
      line([178+a*5,80-i*41+b*5,-153],[178+c*5,80-i*41+d*5,-153],4,red);
      line([178+a*5,80-i*41+b*5,-152],[178+c*5,80-i*41+d*5,-152],1.7,0xffdfec);
    }));
    for(let i=0;i<580;i++){
      const x=rand()*920-460,y=rand()*520-260,z=-450+rand()*325;
      line([x,y,z],[x+2,y+rand()*13+4,z],.18+rand()*.48,0x472767,rand()<.65?0x58a5d6:pink);
    }
    // Armored coat, shoulders, raised collar and neck.
    shell([[-27,-230,-53,93,64],[-28,-68,-53,109,57],[-30,-20,-62,91,48],[-35,3,-58,43,33]],coat);
    shell([[-119,-193,-46,35,38],[-117,-66,-44,39,42],[-105,-25,-49,36,37],[-95,-12,-50,20,20]],armor);
    shell([[-36,-41,-30,29,25],[-37,45,-35,26,22]],armor);
    for(const s of [-1,1]){
      const x=-36+s*57;
      quad([x-s*12,-110,16],[x+s*28,-31,0],[x+s*14,28,-37],[-36+s*21,-12,11],ink,steel,plum,black);
      line([x+s*14,28,-36],[-36+s*21,-12,12],4,s<0?blue:red,ice);
      line([x+s*28,-31,2],[x-s*12,-110,18],2,s<0?blue:pink);
      for(let i=0;i<4;i++)line([x+s*6,-15-i*7,14],[x+s*17,-9-i*7,13],3,s<0?blue:red);
    }
    for(let i=0;i<8;i++)rect(-49,-54-i*11,9,21,6,steel,ink);
    line([-61,-164,16],[-61,-35,16],2,blue);
    // Helmet with an opaque wraparound illuminated visor.
    shell([[-36,5,-27,22,25],[-36,22,-29,36,35],[-36,58,-35,41,40],[-36,82,-38,37,35],[-36,96,-40,24,24],[-36,100,-41,10,14]],armor,false,.53);
    for(const s of [-1,1]){
      const x=-36+s*40;
      shell([[x,29,-32,7,18],[x,46,-32,10,22],[x,63,-34,8,19]],armor);
      rect(x-3,36,-8,6,18,s<0?blue:red);
      line([x,56,-31],[x+s*6,s<0?104:87,-43],3,steel);
      line([x,56,-30],[x+s*6,s<0?104:87,-42],1,s<0?ice:pink);
      // Curved optical shield and recessed illuminated band.
      const lens=(t:number,y:number,d=0):Point=>[-36+s*40*t,y+8*t,18-22*t*t+d];
      for(let j=0;j<28;j++){
        const a=j/28,b=(j+1)/28;
        const band=(l:number,h:number,d:number,c:Color,e:Color)=>
          quad(lens(a,l,d),lens(b,l,d),lens(b,h,d),lens(a,h,d),c,c,e,e);
        band(35,65,0,0x15122f,black);
        band(43,56,1,0x004079,blue);
        band(53,55,2,blue,ice);
        band(62,64,1,s<0?blue:pink,steel);
        band(36,37,1,steel,blue);
        if(j%2===0)band(45,50,2,0x004478,0x08a6cc);
      }
      quad([-36,40,19],[x-s*6,39,2],[x-s*13,14,0],[-36,1,16],steel,ink,0x14162b,black);
      for(let i=0;i<4;i++)line([-36+s*5,15+i*4,20],[-36+s*19,20+i*4,14],2.2,i===0?red:black);
      line([-36,3,18],[x-s*13,14,3],2,s<0?blue:red);
      line([-36+s*7,74,7],[-36+s*19,90,-10],3,steel);
    }
    rect(-39,70,10,6,12,red);
    // Foreshortened arm, gauntlet and curled armored fingers.
    shell([[58,-44,-71,40,38],[76,-55,-10,38,34],[66,-49,29,32,32],[50,-37,70,25,24]],armor,true);
    shell([[69,-49,22,34,33],[62,-45,39,33,31],[51,-39,64,28,28]],coat,true);
    shell([[56,-41,54,30,29],[54,-40,59,30,29]], [blue,ice,blue,blue,blue,blue,blue,ice],true);
    shell([[45,-36,65,23,26],[41,-36,89,23,24],[38,-37,97,18,22]],armor,true);
    shell([[33,-66,78,13,16],[39,-17,73,14,18]],armor);
    for(let i=0;i<4;i++){
      const y=-22-9*i;
      shell([[42,y,84,20,5],[38,y,103-i,17,4.2],[36,y,107-i,14,3.8]],armor,true);
      line([28,y,108-i],[39,y,108-i],1.5,i===0?ice:0x5987ba);
    }
    // Oversized chamfered sidearm. The bore, sights and slide are separate depths.
    shell([[48,-9,45,17,20],[39,-7,96,17,20],[22,-3,156,15,19]],armor,true,.19);
    shell([[47,1,44,18,12],[39,3,96,18,12],[22,7,156,16,12]],coat,true,.19);
    for(const s of [-1,1]){
      line([48+s*18,5,45],[22+s*16,10,157],2,s<0?blue:red);
      for(let i=0;i<5;i++){
        const z=71+i*6,x=44-i*1.3+s*18.6;
        line([x,-4,z],[x-2,11,z+3],2.3,steel);
      }
    }
    shell([[22,-3,156,16,22],[21,-3,160,14,20]],armor,true,.22);
    rect(17,17,158,8,5,black);rect(19,19,159,4,2,red);
    ring(21,3,161,12,0,black);
    ring(21,3,162,11,8.5,0x101324,0x6683a3);
    ring(21,3,163,9,8,red,pink);
    ring(21,3,164,7.9,0,0x01010a,0x160b21);
    ring(21,-15,161,5,0,black);ring(21,-15,162,3,0,ice,blue);
    for(const x of [11,30])rect(x,-20,161,1.4,8,red);
    for(const s of [-1,1]){
      for(let j=0;j<12;j++){
        const y=-38-j*6;
        line([-36+s*47,y,27],[-36+s*51,y+3,28],1.2,0x688fa8,ink);
      }
    }
    // Brushed metal barrel bevel, specular grooves and recessed fasteners.
    for(let j=0;j<64;j++){
      const a=j*tau/64,b=(j+1)*tau/64;
      const p=(t:number,r:number):Point=>[21+r*cos(t),3+r*sin(t),166];
      const c=tint(ink,ice,(.5+.5*cos(a*3))**5);
      quad(p(a,9.3),p(b,9.3),p(b,11.8),p(a,11.8),c,c,steel,black);
    }
    for(const x of [11,31])for(const y of [-17,14]){
      ring(x,y,167,1.3,0,steel,black);
      rect(x-.8,y,168,1.6,.33,ice);
    }
    // Swept blade crests, temple optics, luminous cheek plates and segmented pauldrons.
    for(const s of [-1,1]){
      const c=s<0?blue:red,x=-36+s*38;
      shell([[x,63,-7,8,7],[x+s*14,81,-14,7,5],[x+s*26,114,-30,.2,.2]],
        [c,ice,c,plum,ink,black,black,ink]);
      line([x,63,2],[x+s*14,81,-8],2,ice,c);
      line([x+s*14,81,-8],[x+s*26,114,-28],1.6,c,sun);
      ring(x,44,3,9,0,ink,black);ring(x,44,4,7,5,c,steel);ring(x,44,5,3,0,ice,c);
      for(let i=0;i<6;i++){
        const a=-36+s*(5+i*5);
        line([a,51+i,18-i*2.35],[a+s*2,47+i,18-i*2.35],1,ice);
      }
      quad([-36+s*22,31,16],[x,37,5],[x-s*12,12,10],[-36+s*10,6,20],ink,c,steel,black);
      line([x,37,6],[x-s*12,12,11],1.4,ice,c);
      for(let i=0;i<5;i++){
        const y=-52-i*16;
        quad([-36+s*14,y,23],[-36+s*45,y+16,27],[-36+s*42,y+3,28],[-36+s*14,y-11,24],black,steel,ink,ink);
        line([-36+s*14,y,24],[-36+s*45,y+16,28],1,c,ink);
      }
      for(let i=0;i<7;i++){
        const y=-29-i*12;
        line([-129,y,7],[-102,y+11,8],7,ink,steel);
        line([-129,y+3,8],[-102,y+14,9],1,blue,steel);
      }
      for(let i=0;i<4;i++)rect(21+s*12-1,-9+i*6,164,2,3,c,ice);
    }
    for(let i=0;i<3;i++)ring(21,3,165+i,8-i*.8,7.6-i*.8,plum,red);
    for(let i=0;i<100;i++){
      const x=(rand()>.5?1:-1)*(104+rand()*245),y=rand()*280-140,z=rand()*330-100;
      line([x,y,z],[x+rand()*6,y+rand()*12,z],rand()*1.5,plum,rand()>.5?gold:ice);
    }
  }
  sculpt(index,data);
  return new Float32Array(data);
}

// Demo-only material pass. All texture coordinates are object-space so the
// surface detail stays attached during the dive and off-axis projection.
export const lighting=`
uniform int look;
uniform float dive;
uniform vec3 eye;
in vec3 localPos;
in vec3 worldPos;

float hash(vec2 p){
  vec3 q=fract(p.xyx*vec3(.1031,.1030,.0973));
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
float noise(vec2 p){
  vec2 i=floor(p),u=fract(p);
  u=u*u*(3.-2.*u);
  return mix(mix(hash(i),hash(i+vec2(1,0)),u.x),
             mix(hash(i+vec2(0,1)),hash(i+1.),u.x),u.y);
}
float falloff(vec2 d){return 1./(1.+dot(d,d));}

vec3 material(vec3 c){
  if(look==0)return c;
  vec3 p=localPos;
  vec3 v=normalize(eye-worldPos);
  vec3 normal=cross(dFdx(worldPos),dFdy(worldPos));
  vec3 n=normal*inversesqrt(max(dot(normal,normal),1.e-25));
  vec3 r=reflect(-v,n);
  float edge=1.-clamp(dot(n,v),0.,1.);
  float grain=noise((p.xy+p.z*vec2(.6,.4))*710.)-.5;
  float bright=max(c.r,max(c.g,c.b));
  float fog=smoothstep(.04,1.35,-p.z);
  if(look==1){
    // Accretion streams and a hot, narrow photon ring.
    float radius=length(p.xy);
    if(p.z>-.40 && p.z<-.21 && radius>.138){
      float stream=noise(vec2(radius*315.,p.x*28.));
      c*=.81+.48*stream;
    }
    if(p.z<-.30){
      c+=vec3(1.,.51,.19)*.46*falloff(vec2((radius-.146)*190.,0.));
    }else if(p.z>-.14){
      c*=.66+.6*noise(p.xy*185.);
      c+=vec3(.48,.22,.07)*edge*edge;
    }
  }else if(look==2){
    if(p.z>-.25){
      // Warm light transmitted by the membranes, cooler rim on the hide.
      float veins=noise(p.xy*78.+noise(p.xy*147.)*.62);
      float skin=noise(p.xy*415.);
      c*=.68+.34*skin+.20*veins;
      if(abs(p.x)>.068 && p.z<0.){
        float vein=abs(fract(veins*2.+p.y*23.)-.5);
        c*=.81+.19*smoothstep(.0,.08,vein);
      }
      c+=vec3(.18,.36,.48)*edge*edge;
      c+=vec3(1.,.33,.025)*.52*falloff((abs(p.xy)-vec2(.018,.014))*vec2(144.,220.));
      c+=vec3(.13,.085,.065)*pow(max(0.,dot(r,vec3(-.32,.42,.847))),24.);
    }else c=mix(c,vec3(.11,.18,.27),fog*.29);
  }else if(look==3 || look==5){
    bool road=look==3;
    float floorY=road?-.076:-.085;
    if(abs(p.y-floorY)<.0026 && abs(n.y)>.6){
      // Intersect a perturbed reflection ray with the light source plane.
      float rough=noise(p.xz*vec2(86.,395.))-.5;
      float lampX=road?.062:.111;
      float lampY=road?-.037:.022;
      vec2 hit=p.xz+(lampY-p.y)*r.xz/max(.015,r.y);
      hit+=rough*vec2(.034,.12);
      float dz=road?hit.y-.095:mod(hit.y+.0105,.187)-.0935;
      float streak=falloff(vec2((abs(hit.x)-lampX)*(road?29.:55.),dz*9.));
      vec3 lamp=road?vec3(.22,.77,1.):vec3(1.,.39,.085);
      c*=.86+rough*.5;
      c+=lamp*streak*(.78+rough*.86);
      c+=vec3(.41,.19,.32)*edge*edge*.6;
      if(road)c*=.24+.76*smoothstep(.68,1.1,length(p.xz*vec2(8.,7.)));
    }else if(road && p.z>-.17 && abs(p.x)<.115 && p.y<.018){
      float strip=exp(-abs(r.y-.11+.28*r.x)*31.);
      if(p.y>-.017 && abs(p.x)<.083){
        float sky=clamp(.5+r.y*.7,0.,1.);
        c=mix(c,vec3(.19,.28,.46)*sky,.48);
        c+=vec3(.91,.34,.23)*.55*falloff((r.xy-vec2(.15,.55))*7.);
      }
      c+=vec3(.48,.76,1.)*(strip*.50+edge*edge*.33);
      c+=vec3(.37,.82,1.)*.48*falloff((abs(p.xy)-vec2(.062,.037))*vec2(42.,202.));
    }else if(!road){
      float wood=noise(p.xy*vec2(640.,27.)+p.z*40.);
      c*=.88+.23*wood;
      float dz=mod(p.z+.0105,.187)-.0935;
      c+=vec3(1.,.41,.10)*.46*falloff(vec2(abs(p.x)-.111,p.y-.022)*35.)/(1.+dz*dz*3400.);
    }
    c=mix(c,road?vec3(.28,.11,.32):vec3(.64,.33,.41),fog*.29);
  }else if(look==4){
    // Refracted shafts behind the bells and grazing highlights on the skin.
    float ray=noise(vec2((p.x-.24*p.y)*8.,.4));
    float light=smoothstep(-.46,.75,p.y);
    c+=vec3(.12,.43,.54)*ray*ray*light*fog;
    // Analytic normals avoid polygonal highlights on each rounded bell.
    vec4 bell=p.z<-.46?vec4(.252,.103,-.55,.054):
      p.z<-.25?vec4(-.245,.062,-.38,.063):
      p.x>.05?vec4(.095,-.023,.174,.036):vec4(-.034,.016,.055,.078);
    vec3 q=(p-bell.xyz)/bell.w;
    q.y/=.87;
    if(q.y>-.06 && abs(dot(q,q)-1.)<.14){
      n=normalize(q*vec3(1.,1.15,1.));
      edge=1.-abs(dot(n,v));
      r=reflect(-v,n);
      c*=.82+.18*noise(q.xy*18.);
      c+=vec3(.12,.22,.33)*pow(abs(cos(12.*atan(q.z,q.x+.00001))),12.);
      c+=vec3(.41,.84,1.)*edge*edge*.59;
      c+=vec3(.87,.98,1.)*.58*pow(max(0.,dot(r,vec3(-.55,.65,.52))),16.);
    }
  }else if(look==7){
    c=mix(c,vec3(.39,.46,.49),fog*.39);
    if(p.z>-.12){
      c*=.84+.19*grain;
      c+=vec3(.18,.39,.45)*edge*edge;
      float gold=exp(-19.*abs(r.x+.46*r.y-.5));
      c+=vec3(.55,.28,.09)*gold;
      if(p.z>.112){
        float flash=exp(-abs(p.z-.187-v.x*.15)*140.);
        c+=vec3(.64,.88,1.)*flash;
      }
    }
  }else{
    if(p.z>-.12){
      vec3 dome=(p-vec3(-.036,.058,-.035))/vec3(.041,.043,.040);
      if(p.y>.066 && p.z<.006 && abs(dot(dome,dome)-1.)<.30){
        vec3 shellNormal=normalize(dome);
        r=reflect(-v,shellNormal);
        edge=1.-abs(dot(shellNormal,v));
        c+=vec3(.34,.52,.67)*pow(max(0.,dot(r,vec3(-.6,.64,.48))),16.);
      }
      float brush=noise(vec2(p.x*59.,p.y*886.+p.z*327.));
      float strip=exp(-32.*abs(r.x+.19+.24*r.y));
      float rim=edge*edge;
      if(p.z>.152 && length(p.xy-vec2(.021,.003))<.007)c*=.17;
      if(p.z>.005 && abs(p.x+.036)<.038 && abs(p.y-.052)<.012){
        float glass=exp(-abs(r.x+.5*r.y-.15)*24.);
        c+=vec3(.44,.8,.93)*glass;
      }
      vec3 metal=mix(vec3(.11,.72,1.),vec3(1.,.09,.24),smoothstep(-.08,.04,p.x));
      c*=.86+.25*brush;
      c+=metal*(rim*.64+strip*.29);
      c+=vec3(.07,.67,1.)*.5*falloff((p.xy-vec2(-.036,.053))*vec2(26.,135.));
      c+=vec3(1.,.03,.12)*.27*falloff((p.xy-vec2(.021,.003))*82.);
    }else c=mix(c,vec3(.19,.12,.32),fog*.32);
  }
  // Evaluate the visible glow in the emitter's plane. This keeps it aligned
  // with the off-axis camera without a framebuffer blur or extra render pass.
  vec2 slope=v.xy/max(v.z,.01);
  if(look==7){
    vec2 blade=eye.xy+slope*(.224-eye.z)-vec2(.058,.018);
    c+=vec3(.56,.85,1.)*(falloff(blade*185.)+.56*falloff(blade*vec2(23.,810.)));
    vec2 eyes=eye.xy+slope*(.016-eye.z)-vec2(-.034,.045);
    c+=vec3(1.,.17,.02)*.57*falloff(vec2(abs(eyes.x)-.017,eyes.y)*vec2(92.,245.));
  }else if(look==6){
    vec2 visor=eye.xy+slope*(.018-eye.z)-vec2(-.036,.054);
    visor.y-=.20*abs(visor.x);
    float beam=falloff(visor*vec2(23.,520.));
    float aura=falloff(visor*vec2(26.,95.));
    c+=vec3(.11,.72,1.)*(.62*beam+.29*aura);
    vec2 light=eye.xy+slope*(-.15-eye.z)-vec2(.188,.014);
    c+=vec3(1.,.04,.24)*.28*falloff(light*vec2(33.,8.));
    if(p.z<-.4){
      vec2 sky=p.xy*3.;
      float clouds=noise(sky+noise(sky*2.7));
      c*=.77+.34*clouds;
    }
  }else if(look==1){
    vec2 disc=eye.xy+slope*(-.335-eye.z);
    float arc=length(disc)-.146;
    c+=vec3(1.,.53,.17)*(.32*falloff(vec2(arc*65.,0.))+.16*falloff(vec2((disc.y-.16*disc.x)*35.,disc.x*2.)));
  }else if(look==2){
    vec2 gaze=abs(eye.xy+slope*(.064+dive-eye.z))-vec2(.018,.014);
    c+=vec3(1.,.32,.04)*.55*falloff(gaze*vec2(100.,490.));
    if(p.z< -1.45){
      float cloud=noise(p.xy*vec2(3.,11.)+noise(14.*p.xy));
      c*=.68+.46*cloud;
    }
  }else if(look==3){
    vec2 headlights=eye.xy+slope*(.097-eye.z);
    headlights=vec2(abs(headlights.x)-.062,headlights.y+.037);
    c+=vec3(.32,.68,1.)*(.54*falloff(headlights*vec2(33.,102.))+.53*falloff(headlights*vec2(12.,590.)));
    vec2 street=eye.xy+slope*(.15-eye.z);
    c+=vec3(1.,.52,.11)*.75*falloff((vec2(abs(street.x),street.y)-vec2(.178,.09))*87.);
  }else if(look==4){
    vec2 halo=eye.xy+slope*(.055-eye.z)-vec2(-.034,.016);
    c+=vec3(.47,.12,.59)*.35*falloff(halo*vec2(12.,21.));
  }else if(look==5){
    vec2 lamps=eye.xy+slope*(.084-eye.z);
    lamps=vec2(abs(lamps.x)-.111,lamps.y-.022);
    c+=vec3(1.,.42,.09)*.59*falloff(lamps*55.);
    vec2 horizon=eye.xy+slope*(-1.55-eye.z)-vec2(0.,.127);
    c+=vec3(.87,.41,.13)*.38*falloff(horizon*2.8);
  }
  c*=1.+grain*.075;
  // Soft shoulder preserves coloured highlights around bright emitters.
  vec3 shoulder=max(c-.75,0.);
  c=min(c,.75)+shoulder/(1.+shoulder*3.);
  return mix(c,tint,smoothstep(.86,1.,bright)*.23);
}
`;
