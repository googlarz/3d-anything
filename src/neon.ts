// Neon Standoff. Authored in millimetres, lit in vertex colors, no textures.
type Point=[number,number,number];
type Color=number|Point;
const {sin,cos,PI}=Math;
const rgb=(c:Color):Point=>typeof c==='number'?[c>>16,c>>8&255,c&255]:c;
function tint(a:Color,b:Color,t:number):Point{
  const c=rgb(b);
  return rgb(a).map((v,i)=>v+(c[i]-v)*t) as Point;
}
export function standoff(){
  const data:number[]=[];
  let seed=7623;
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  const black=0x070817,ink=0x111028,steel=0x393859,blue=0x0ae7ff,ice=0xbaffff,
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
    for(let i=0;i<64;i++){
      const a=i*PI/32,b=(i+1)*PI/32;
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
    let last=loop(rows[0]);
    for(const row of rows.slice(1)){
      const next=loop(row);
      for(let j=0;j<8;j++){
        const i=(j+1)%8;
        quad(last[j],last[i],next[i],next[j],colors[j]);
      }
      last=next;
    }
    for(const [section,col] of [[rows[0],colors[6]],[rows[rows.length-1],colors[2]]] as const){
      const pts=loop(section);
      for(let j=1;j<7;j++){v(pts[0],col);v(pts[j],col);v(pts[j+1],col)}
    }
  }
  const armor=[0x0874a2,0x4583a6,0x22213d,0x632044,0xb71954,plum,black,ink];
  const coat=[blue,0x09587d,0x182043,0x321331,red,plum,ink,black];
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
    quad([-36,65,11],[x,72,-12],[x,44,-8],[-36,34,14],ink,black,black,0x15122f);
    quad([-36,56,15],[x,64,-6],[x,53,-5],[-36,43,17],0x12f4ff,blue,0x0052bd,0x036486);
    line([-36,54,18],[x,62,-4],3,ice,blue);
    line([-36,63,14],[x,71,-9],2,s<0?blue:pink);
    line([-36,37,18],[x,46,-3],1.6,0x448acd,blue);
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
  return new Float32Array(data);
}
