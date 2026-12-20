'use client';
import {useLayoutEffect,useRef} from 'react';
import {useFrame,useThree} from '@react-three/fiber';
import type {PerspectiveCamera} from 'three';
import {createController,type Controller,type View} from './dom.js';
import {applyThreeCamera} from './core.js';

export interface HeadTrackingProps {
  width:number;
  height?:number;
  controller?:Controller;
  onReady?:(controller:Controller|null)=>void;
}
export function HeadTracking({width,height,controller,onReady}:HeadTrackingProps){
  const camera=useThree(s=>s.camera) as PerspectiveCamera;
  const surface=useThree(s=>s.gl.domElement);
  const invalidate=useThree(s=>s.invalidate);
  const pose=useRef<View>({x:0,y:0,z:.6});
  const ready=useRef(onReady);
  useLayoutEffect(()=>{ready.current=onReady},[onReady]);
  useLayoutEffect(()=>{
    if(!camera.isPerspectiveCamera)throw Error('HeadTracking requires a perspective camera');
    const p=camera.position.clone(),q=camera.quaternion.clone();
    const projection=camera.projectionMatrix.clone(),inverse=camera.projectionMatrixInverse.clone();
    const source=controller??createController(surface);
    const off=source.subscribe(eye=>{pose.current=eye;invalidate()});
    ready.current?.(source);
    return ()=>{
      off();if(!controller)source.dispose();
      camera.position.copy(p);camera.quaternion.copy(q);
      camera.projectionMatrix.copy(projection);camera.projectionMatrixInverse.copy(inverse);
      camera.updateMatrixWorld(true);ready.current?.(null);invalidate();
    };
  },[camera,surface,controller,invalidate]);
  useFrame(({size})=>{
    if(size.width>0&&size.height>0)
      applyThreeCamera(camera,pose.current,width,height??width*size.height/size.width);
  });
  return null;
}
