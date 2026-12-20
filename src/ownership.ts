import {applyThreeCamera,type ThreeCamera,type Eye} from './core.js';

type Matrix={elements:ArrayLike<number>;fromArray(values:number[]):void};
type Camera=ThreeCamera & {
  position: {x:number;y:number;z:number};
  quaternion: {x:number;y:number;z:number;w:number;set(x:number,y:number,z:number,w:number):void};
  projectionMatrix: Matrix;
  projectionMatrixInverse: Matrix;
};

// Remember the latest host projection, including resizes between tracked frames.
// Only restore values we still own. Never round host matrices to Float32.
export function cameraOwner(camera:Camera){
  const {position:p,quaternion:q,projectionMatrix:m,projectionMatrixInverse:i}=camera;
  const last=new Float64Array(16);
  let pose:number[]|undefined, projection:number[]=[],inverse:number[]=[];
  let x=0,y=0,z=0;
  function ownsProjection(){
    if(!pose||m.elements.length!==16)return false;
    for(let n=0;n<16;n++)if(last[n]!==m.elements[n])return false;
    return true;
  }
  function ownsPose(){
    return pose&&p.x===x&&p.y===y&&p.z===z&&q.x===0&&q.y===0&&q.z===0&&q.w===1;
  }
  return {
    apply(eye:Eye,width:number,height:number){
      if(!ownsProjection()){
        projection=Array.from(m.elements);
        inverse=Array.from(i.elements);
      }
      if(!ownsPose())pose=[p.x,p.y,p.z,q.x,q.y,q.z,q.w];
      applyThreeCamera(camera,eye,width,height);
      last.set(m.elements);
      x=eye.x;y=eye.y;z=eye.z;
    },
    restore(){
      if(!pose)return;
      if(ownsPose()){
        p.set(pose[0],pose[1],pose[2]);
        q.set(pose[3],pose[4],pose[5],pose[6]);
        camera.updateMatrixWorld(true);
      }
      if(ownsProjection()){
        m.fromArray(projection);
        i.fromArray(inverse);
      }
      pose=undefined;
    }
  };
}
